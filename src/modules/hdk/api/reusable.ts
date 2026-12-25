import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { filterFields } from '@/lib/list-search';
import { cleanQuery } from '@/lib/search';
import { enqueue, type StaffContext, writeAudit } from '@/modules/hdc/api';
import {
  blockByIdTx,
  blockFourEyesTx,
  blockNamesTx,
  type BlockRow,
  blocksTx,
  blockUsagesTx,
  blockLanguagesTx, blockVersionsTx,
  canPublishBlockTx,
  insertBlockTx,
  publishBlockTx,
  saveBlockDraftTx,
  updateBlockTx,
  type UsageRow,
  usageCountsTx,
} from '../core/reusable';
import { assertArticleLinksVisibleTx } from '../core/article-links';
import { cursorOrThrow, pageOf } from '../core/list-page';
import { blockClearedTx, blockReviewStepsTx } from '../core/reusable-reviews';
import { levelTx, spaceByCodeTx, spacesTx } from '../core/spaces';
import { collectImageFileIds, safeParseSolutionDoc, solutionDocSchema, type SolutionDoc } from '../doc-schema';
import { HdkError, mapDbError, parseOrThrow } from '../error';
import { KB_AUDIENCES, KB_LEVELS, type KbAudience, REUSABLE_LIST_LIMIT, REUSABLE_NAME_MAX, SPACE_CODE_PATTERN, STAFF_AUDIENCES, type VersionState } from '../pref';
import { collectReusableBlockIds } from '../reusable-node';

// Модуль hdk, слой api: повторно используемые блоки (веха K1, задача 6; KB-27, KB-66, K-T3; решение 0206). Точки
// входа только для сотрудника: клиент, посетитель и AI-сотрудник блоков не видят, текст блока доходит до читателя
// только подставленным в копию опубликованной статьи. Уровень в пространстве проверяют и код (ответ "нет прав"), и
// база (политики и триггеры миграции 0152): пишет автор (уровень 2) пространства-владельца, публикует и архивирует
// сотрудник с уровнем 4 в пространстве-владельце и в каждом пространстве, где блок использован. Публикация блока
// пересобирает копии всех статей с ним на этом языке той же транзакцией; задачи kb.index ставятся после фиксации.
// Каждое изменение пишет журнал аудита той же транзакцией.

export type { BlockRow, UsageRow } from '../core/reusable';

export type BlockSummary = BlockRow & { spaceCode: string; usages: number; languages: Record<Locale, { draft: boolean; published: boolean }> };
export type BlockVersion = { versionId: string; locale: Locale; number: number; state: VersionState; doc: SolutionDoc | null; modifiedOn: Date };
/** review: блок стоит в публичной статье и его текст проходит шаги правила пространства (решение 0225); steps 0: нет. */
export type BlockDetail = BlockSummary & { level: number; canPublish: boolean; versions: BlockVersion[]; usageList: UsageRow[]; review: { required: boolean; steps: number } };

/** Триггер состояния блока (23514) отвечает конфликтом: блок изменили или он уже не в этом состоянии (план HDK2, К15). */
function mapBlockDbError(error: unknown): never {
  mapDbError(error, { '23514': 'conflict' });
}

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const name = z.string().trim().min(1).max(REUSABLE_NAME_MAX);
const audience = z.enum(STAFF_AUDIENCES);
const locale = z.enum(LOCALES);
/** Документ блока: схема статьи, без другого блока внутри и без изображений (до медиатеки задачи 4 снимок принадлежит статье). */
const blockDoc = solutionDocSchema.refine((doc) => collectReusableBlockIds(doc).length === 0 && collectImageFileIds(doc).length === 0);
const idInput = z.strictObject({ blockId: z.uuid() });
const listInput = z.strictObject({
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  q: z.string().max(100).default(''),
  forAudience: z.enum(KB_AUDIENCES).optional(),
  after: z.string().max(100).optional(),
});
const createInput = z.strictObject({ spaceCode: z.string().regex(SPACE_CODE_PATTERN), name, audience, locale });
const metaInput = z.strictObject({ blockId: z.uuid(), name: name.optional(), audience: audience.optional() }).refine((data) => data.name !== undefined || data.audience !== undefined);
const draftInput = z.strictObject({ blockId: z.uuid(), locale, doc: blockDoc });
const publishInput = z.strictObject({ blockId: z.uuid(), locale });

/** Документ редактора уже проверен по solutionDocSchema. База заново ограничивает доступ к блокам. */
export async function documentBlockNames(ctx: StaffContext, doc: SolutionDoc): Promise<Record<string, string>> {
  requireStaff(ctx);
  const ids = collectReusableBlockIds(doc);
  if (!ids.length) return {};
  const rows = await withActor(ctx.actor, tx => blockNamesTx(tx, ids));
  return Object.fromEntries(rows.map(row => [row.blockId.toLowerCase(), row.name]));
}

type SearchNames = { spaceNames: ReadonlyMap<string, string>; audiences: ReadonlyMap<string, string> };

/** Видимые сотруднику блоки с языками и числом статей, где они использованы: первая страница. */
export async function listBlocks(ctx: StaffContext, input: unknown = {}, labels?: SearchNames): Promise<BlockSummary[]> {
  return (await blocksPage(ctx, input, labels)).rows;
}

/** Страница списка блоков после курсора after (план HDK3, Ж3); next: курсор следующей или null. */
export async function blocksPage(ctx: StaffContext, input: unknown = {}, labels?: SearchNames): Promise<{ rows: BlockSummary[]; next: string | null }> {
  requireStaff(ctx);
  const data = parseOrThrow(listInput, input);
  const after = cursorOrThrow(data.after, 'uuid');
  return withActor(ctx.actor, async (tx) => {
    const space = data.spaceCode ? await spaceByCodeTx(tx, data.spaceCode) : null;
    if (data.spaceCode && !space) return { rows: [], next: null };
    const spaces = await spacesTx(tx);
    const codes = new Map(spaces.map((row) => [row.spaceId, row.code]));
    const terms = [...new Set(cleanQuery(data.q).split(' ').filter(Boolean))].map(term => ({
      term,
      spaceIds: data.forAudience ? [] : filterFields(spaces, term, row => ({
        text: [labels?.spaceNames.get(row.code)], literal: [row.code],
      })).map(row => row.spaceId),
      audiences: data.forAudience ? [] : filterFields([...KB_AUDIENCES], term, code => ({
        text: [labels?.audiences.get(code)], literal: [code],
      })),
    }));
    const { rows, next } = pageOf(await blocksTx(tx, { spaceId: space?.spaceId, terms, forAudience: data.forAudience, ...(after ? { after } : {}), limit: REUSABLE_LIST_LIMIT + 1 }), REUSABLE_LIST_LIMIT, (row) => row.blockId);
    const counts = await usageCountsTx(
      tx,
      rows.map((row) => row.blockId),
    );
    // План HDK2, М19: языки всех блоков одним запросом и без документов.
    const languages = await blockLanguagesTx(
      tx,
      rows.map((row) => row.blockId),
    );
    return { next, rows: rows.map((row) => summary(row, codes, counts, languages.get(row.blockId) ?? [])) };
  });
}

function summary(row: BlockRow, codes: Map<string, string>, counts: Map<string, number>, versions: { locale: Locale; state: VersionState }[]): BlockSummary {
  const languages = Object.fromEntries(
    LOCALES.map((l) => [l, { draft: versions.some((v) => v.locale === l && v.state === 'draft'), published: versions.some((v) => v.locale === l && v.state === 'published') }]),
  ) as BlockSummary['languages'];
  return { ...row, spaceCode: codes.get(row.spaceId) ?? '', usages: counts.get(row.blockId) ?? 0, languages };
}

/** Блок с версиями, использованиями в видимых статьях и правами сотрудника; не виден: null. */
export async function blockDetail(ctx: StaffContext, input: unknown): Promise<BlockDetail | null> {
  requireStaff(ctx);
  const data = parseOrThrow(idInput, input);
  return withActor(ctx.actor, async (tx) => {
    const row = await blockByIdTx(tx, data.blockId);
    if (!row) return null;
    const versions = await blockVersionsTx(tx, row.blockId);
    const codes = new Map((await spacesTx(tx)).map((space) => [space.spaceId, space.code]));
    const base = summary(row, codes, await usageCountsTx(tx, [row.blockId]), versions);
    const steps = await blockReviewStepsTx(tx, row.blockId);
    return {
      ...base,
      level: await levelTx(tx, row.spaceId),
      canPublish: await canPublishBlockTx(tx, row.blockId),
      versions: versions.map((v) => {
        const doc = safeParseSolutionDoc(v.doc);
        return { versionId: v.versionId, locale: v.locale, number: v.number, state: v.state, doc: doc.success ? doc.data : null, modifiedOn: v.modifiedOn };
      }),
      usageList: await blockUsagesTx(tx, row.blockId),
      review: { required: steps > 0, steps },
    };
  });
}

/** Новый блок автором (уровень 2) пространства-владельца. */
export async function createBlock(ctx: StaffContext, input: unknown): Promise<{ blockId: string }> {
  requireStaff(ctx);
  const data = parseOrThrow(createInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const space = await spaceByCodeTx(tx, data.spaceCode);
      if (!space) throw new HdkError('not_found');
      if ((await levelTx(tx, space.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
      const blockId = await insertBlockTx(tx, { spaceId: space.spaceId, name: data.name, audience: data.audience, originalLocale: data.locale });
      await writeAudit(tx, { action: 'kb.reusable_saved', objectType: 'kb_reusable_block', objectId: blockId, diff: { created: true, space: space.code, name: data.name, audience: data.audience } });
      return { blockId };
    });
  } catch (error) {
    mapBlockDbError(error);
  }
}

/** Название и аудитория блока (автор). Сузить блок, который используется в статьях шире: конфликт (база). */
export async function saveBlockMeta(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(metaInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const row = await blockByIdTx(tx, data.blockId, { lock: true });
      if (!row) throw new HdkError('not_found');
      if ((await levelTx(tx, row.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
      const change: { name?: string; audience?: KbAudience } = { ...(data.name !== undefined ? { name: data.name } : {}), ...(data.audience !== undefined ? { audience: data.audience } : {}) };
      if (!(await updateBlockTx(tx, row.blockId, change))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.reusable_saved', objectType: 'kb_reusable_block', objectId: row.blockId, diff: { created: false, ...change, from: { name: row.name, audience: row.audience } } });
    });
  } catch (error) {
    mapBlockDbError(error);
  }
}

/** Черновик языка блока (автор). Читатели его не видят до публикации блока. */
export async function saveBlockDraft(ctx: StaffContext, input: unknown): Promise<{ versionId: string; number: number }> {
  requireStaff(ctx);
  const data = parseOrThrow(draftInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const row = await blockByIdTx(tx, data.blockId);
      if (!row) throw new HdkError('not_found');
      if (row.status !== 'active') throw new HdkError('conflict');
      if ((await levelTx(tx, row.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
      await assertArticleLinksVisibleTx(tx, data.doc);
      const saved = await saveBlockDraftTx(tx, row.blockId, data.locale, data.doc);
      await writeAudit(tx, { action: 'kb.reusable_saved', objectType: 'kb_reusable_block', objectId: row.blockId, diff: { draft: true, locale: data.locale, version: saved.number } });
      return saved;
    });
  } catch (error) {
    mapBlockDbError(error);
  }
}

/**
 * Публикация черновика языка блока: уровень 4 в пространстве-владельце и во всех пространствах статей с блоком; блок,
 * использованный в публичной статье, публикует не автор черновика (правило четырёх глаз, решение 0216) и только после
 * шагов правила пространств этих статей (api/reusable-reviews.ts, решение 0225).
 * Копии всех статей с блоком на этом языке пересобираются той же транзакцией, задачи индекса после фиксации.
 */
export async function publishBlock(ctx: StaffContext, input: unknown): Promise<{ versionNumber: number; copies: number }> {
  requireStaff(ctx);
  const data = parseOrThrow(publishInput, input);
  let result: { versionNumber: number; articleIds: string[] };
  try {
    result = await withActor(ctx.actor, async (tx) => {
      const row = await blockByIdTx(tx, data.blockId, { lock: true });
      if (!row) throw new HdkError('not_found');
      if (row.status !== 'active') throw new HdkError('conflict');
      if (!(await canPublishBlockTx(tx, row.blockId))) throw new HdkError('forbidden');
      // Блок публичной статьи публикует второй сотрудник, а не автор черновика (находка B1, решение 0216).
      if (!(await blockFourEyesTx(tx, row.blockId, data.locale))) throw new HdkError('forbidden');
      // И только после шагов правила пространств его публичных статей, как статью (W15, строка A2.1; решение 0225).
      if (!(await blockClearedTx(tx, row.blockId, data.locale))) throw new HdkError('forbidden');
      const published = await publishBlockTx(tx, row.blockId, data.locale);
      if (!published) throw new HdkError('not_found');
      await writeAudit(tx, {
        action: 'kb.reusable_published',
        objectType: 'kb_reusable_block',
        objectId: row.blockId,
        diff: { locale: data.locale, version: published.versionNumber, copies: published.articleIds.length },
      });
      return published;
    });
  } catch (error) {
    mapBlockDbError(error);
  }
  for (const articleId of new Set(result.articleIds)) await enqueue('kb.index', { articleId });
  return { versionNumber: result.versionNumber, copies: result.articleIds.length };
}

/** Архив блока (уровень публикации): только без использований в действующих статьях, иначе конфликт. */
export async function archiveBlock(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(idInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const row = await blockByIdTx(tx, data.blockId, { lock: true });
      if (!row) throw new HdkError('not_found');
      if (row.status === 'archived') return;
      if (!(await canPublishBlockTx(tx, row.blockId))) throw new HdkError('forbidden');
      // Уровень 4 во всех пространствах использования (проверка выше) открывает актору все статьи с блоком: счёт полный.
      if ((await usageCountsTx(tx, [row.blockId])).get(row.blockId)) throw new HdkError('conflict');
      if (!(await updateBlockTx(tx, row.blockId, { status: 'archived' }))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.reusable_archived', objectType: 'kb_reusable_block', objectId: row.blockId, diff: { name: row.name } });
    });
  } catch (error) {
    mapBlockDbError(error);
  }
}
