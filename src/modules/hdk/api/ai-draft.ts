import 'server-only';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, enqueue, rateKey, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { checkDraftTickets, type DraftRefusal } from '@/modules/hda/api/kb-draft';
import { createDraftTx } from '../core/articles';
import { articleByNumberTx } from '../core/editor';
import { insertSourceTx } from '../core/from-ticket';
import { requireLevel } from '../core/levels';
import { releaseDraftSourceTx } from '../core/release-source';
import { spaceByCodeTx } from '../core/spaces';
import { insertNoteTx } from '../core/staff-notes';
import { setAiStatusTx } from '../core/translations';
import { HdkError } from '../error';
import { AI_DRAFT_TICKETS_MAX, ARTICLE_NUMBER_MAX, ARTICLE_TYPES, KB_LEVELS, PRODUCT_VERSION_PATTERN, SPACE_CODE_PATTERN } from '../pref';
import { kbArticles, kbPublished } from '../schema';
import { articleTemplate, type TemplateLabels } from '../template';
import { aiAuthoringEnabled } from './ai-authoring';

// Модуль hdk, слой api: "Создать с Claude" (веха K5, задача 11; KB-11; решение 17 плана K5, 14.3 ТЗ с решением
// владельца 0245). Автор (уровень 2 в пространстве черновика) выбирает источник: опубликованную статью любого вида,
// видимую ему, статью вида release_note, опубликованный релиз Smartup или 2-5 решённых и закрытых обращений
// организаций с включённой AI-обработкой. Статья создаётся сразу черновиком по заготовке вида, язык ждёт текст модели
// (ai_status = pending), задача kb.article_draft кладёт его в черновик с пометкой "AI, не проверено" (is_machine).
//   - Настройка kb.ai_authoring_enabled выключена: отказ disabled, ничего не создаётся.
//   - Обращение не видно, не решено или организация без AI-обработки: отказ с номерами, модель не вызывается.
//   - Внутренняя статья даёт черновик только в пространство "только для сотрудников": иначе forbidden.
//   - 10 запросов в час на сотрудника (rate_limited).
// Источник: обращения в hdk_article_sources (видны только сотрудникам) и признак недоверенного текста (FR-CAND-09);
// статья заметкой для сотрудников "Черновик подготовлен AI из статьи N". Журнал kb.ai_draft_requested той же
// транзакцией. "Коротко" пусто: его пишет человек (решение 0209). Модель ничего не публикует.

/** Запросов черновика в час на сотрудника (решение 17 плана K5). */
export const AI_DRAFT_RATE = { limit: 10, windowSec: 3600 } as const;

const number = z.int().positive().max(ARTICLE_NUMBER_MAX);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const draftInput = z.strictObject({
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.enum(['article', 'release_note']), number }),
    z.strictObject({ kind: z.literal('release'), version: z.string().regex(PRODUCT_VERSION_PATTERN) }),
    z.strictObject({ kind: z.literal('tickets'), numbers: z.array(number).min(2).max(AI_DRAFT_TICKETS_MAX) }),
  ]),
  spaceCode: z.string().regex(SPACE_CODE_PATTERN),
  sectionId: z.string().regex(UUID).optional(),
  // Фрагмент для AI черновиком модели не создаётся: его текст и есть то, что читает модель.
  type: z.enum(ARTICLE_TYPES.filter((type) => type !== 'ai_fragment') as [Exclude<(typeof ARTICLE_TYPES)[number], 'ai_fragment'>, ...Exclude<(typeof ARTICLE_TYPES)[number], 'ai_fragment'>[]]),
  locale: z.enum(LOCALES),
});

export type AiDraftRefusal = 'disabled' | DraftRefusal;
export type AiDraftResult = { status: 'created'; number: number } | { status: 'refused'; reason: AiDraftRefusal; numbers: number[] };

/** Подписи заготовки вида на языке статьи и текст заметки об источнике: из messages/*.json страницы. */
export type AiDraftLabels = { template: TemplateLabels; note: (sourceNumber: number) => string; releaseNote: (version: string) => string };

export async function publishedReleaseSources(ctx: StaffContext) {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return withActor(ctx.actor, async (tx) => (await tx.execute<{ version: string; internal: boolean }>(sql`
    select r.version, r.audience = 'internal' as internal from hdk_releases r
    where r.status = 'published' and exists (select 1 from hdk_release_translations t where t.release_id = r.release_id and btrim(t.title) <> '')
    order by r.released_at desc, r.release_id desc`)).rows);
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/** Новая статья-черновик и задача для модели. Отказ без вызова модели возвращается итогом, неверный ввод и права бросаются. */
export async function createAiDraft(ctx: StaffContext, input: unknown, labels: AiDraftLabels, newId: () => string = randomBlockId): Promise<AiDraftResult> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const actor = ctx.actor;
  const parsed = draftInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  if (!(await aiAuthoringEnabled())) return { status: 'refused', reason: 'disabled', numbers: [] };

  // Обращения проверяются от имени сотрудника: чужое ему обращение для него не существует.
  let tickets: { ticketId: string; orgId: string; number: number }[] = [];
  if (data.source.kind === 'tickets') {
    const checked = await checkDraftTickets(actor, data.source.numbers.map((n) => ({ number: n })));
    if (!checked.ok) {
      if (checked.reason === 'too_few' || checked.reason === 'too_many') throw new HdkError('invalid_input');
      return { status: 'refused', reason: checked.reason, numbers: checked.numbers };
    }
    tickets = checked.tickets.map(({ ticketId, orgId, number: n }) => ({ ticketId, orgId, number: n }));
  }

  const source = data.source;
  const prepared = await withActor(actor, async (tx) => {
    const space = await spaceByCodeTx(tx, data.spaceCode);
    if (!space) throw new HdkError('not_found');
    let internalSource = false;
    if (source.kind === 'release') {
      const release = await releaseDraftSourceTx(tx, source.version, data.locale);
      if (!release) throw new HdkError('not_found');
      internalSource = release.audience === 'internal';
    } else if (source.kind !== 'tickets') {
      // Статья видна сотруднику (политики статей) и опубликована хотя бы на одном видимом ему языке.
      const article = await articleByNumberTx(tx, source.number);
      if (!article || article.status !== 'active') throw new HdkError('not_found');
      if (source.kind === 'release_note' && article.type !== 'release_note') throw new HdkError('invalid_input');
      const [copy] = await tx.select({ id: kbPublished.publishedId }).from(kbPublished).where(eq(kbPublished.articleId, article.articleId)).limit(1);
      if (!copy) throw new HdkError('not_found');
      internalSource = article.audience === 'internal';
    }
    if (internalSource && space.maxAudience !== 'internal') throw new HdkError('forbidden');
    await requireLevel(tx, space.spaceId, KB_LEVELS.author);
    return { space, internal: internalSource || space.maxAudience === 'internal' || data.type === 'regulation' };
  });

  const limit = await consumeRateLimit(rateKey('kb-ai-draft:user', actor.userId), AI_DRAFT_RATE);
  if (!limit.allowed) throw new HdkError('rate_limited', { retryAfterSec: limit.retryAfterSec });

  let created: { articleId: string; number: number };
  try {
    created = await withActor(actor, async (tx) => {
      const article = await createDraftTx(tx, {
        locale: data.locale,
        title: '',
        audience: prepared.internal ? 'internal' : 'clients',
        moduleId: null,
        ownerId: actor.userId,
        type: data.type,
        spaceId: prepared.space.spaceId,
        ...(data.sectionId ? { sectionId: data.sectionId } : {}),
        // Шаблон вида и языка по умолчанию; без строки шаблона запасная заготовка вида.
        templateId: 'default',
        doc: articleTemplate(data.type, labels.template, newId),
      });
      await setAiStatusTx(tx, article.articleId, data.locale, 'pending');
      if (source.kind === 'tickets') {
        for (const ticket of tickets) await insertSourceTx(tx, { orgId: ticket.orgId, articleId: article.articleId, ticketId: ticket.ticketId });
        await tx.update(kbArticles).set({ isUntrusted: true }).where(eq(kbArticles.articleId, article.articleId));
      } else if (source.kind === 'release') {
        await insertNoteTx(tx, article.articleId, labels.releaseNote(source.version));
      } else await insertNoteTx(tx, article.articleId, labels.note(source.number));
      await writeAudit(tx, {
        action: 'kb.ai_draft_requested',
        objectType: 'article',
        objectId: article.articleId,
        diff: {
          number: article.number,
          source: source.kind,
          ...(source.kind === 'tickets' ? { tickets: tickets.map((t) => t.number).sort((x, y) => x - y) } : source.kind === 'release' ? { version: source.version } : { article: source.number }),
          type: data.type,
          locale: data.locale,
        },
      });
      return { articleId: article.articleId, number: article.number };
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    if (pgCode(error) === '23514') throw new HdkError('conflict');
    if (pgCode(error) === '23503') throw new HdkError('invalid_input');
    throw error;
  }
  const payload: Record<string, string | number | null> = {
    articleId: created.articleId,
    sourceKind: source.kind,
    sourceNumber: source.kind === 'article' || source.kind === 'release_note' ? source.number : null,
  };
  if (source.kind === 'release') payload.sourceVersion = source.version;
  await enqueue('kb.article_draft', payload);
  return { status: 'created', number: created.number };
}

/** Идентификатор блока заготовки: 16 знаков base64url, как у редактора. */
function randomBlockId(): string {
  return randomBytes(12).toString('base64url');
}
