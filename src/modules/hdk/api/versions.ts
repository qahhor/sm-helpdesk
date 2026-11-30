import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { enqueue, type StaffContext } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { RollbackAborted, rollbackTx } from '../core/rollback';
import { levelTx } from '../core/spaces';
import { compareVersionsTx, draftDiffTx, startEditTx, type VersionComparison } from '../core/versions';
import { type LockHolder, lockHolderOf } from './locks';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS } from '../pref';
import { readAllowedDomains } from './publish';

// Модуль hdk, слой api: явная правка опубликованной, разница, сравнение и откат версий (веха K1, задача 2; KB-02,
// KB-19, UX-W-16, UX-W-17, SK2). Новые точки входа K1 проверяют уровень в пространстве статьи (решение 0191, пункт 4):
// "Править" уровень 2, откат уровень 4; читать разницу и сравнение может сотрудник, которому видна статья (RLS версий,
// уровень 1). База проверяет то же политиками версий и копии K0.

export type { VersionComparison };
export type StartEditOutcome = { status: 'started' | 'existing'; versionId: string; revision: string } | { status: 'no_published' } | { status: 'locked'; holder: LockHolder };
export type { DiffEntry, DocDiffResult, WordPart } from '../diff';
export type RollbackOutcome = { status: 'rolled_back'; versionNumber: number } | { status: 'has_draft' | 'current' | 'not_ready' | 'conflict' | 'no_original' | 'not_allowed' };

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const locale = z.enum(LOCALES);
const ref = z.strictObject({ number, locale });

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

/** "Править" у опубликованной статьи (SK2, шаг 1): черновик поверх опубликованной. Уровень 2 в пространстве статьи. */
export async function startEdit(ctx: StaffContext, input: unknown): Promise<StartEditOutcome> {
  requireStaff(ctx);
  const data = parse(ref, input);
  try {
    const outcome = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number);
      if (!article) throw new HdkError('not_found');
      if (article.status !== 'active') throw new HdkError('conflict');
      if ((await levelTx(tx, article.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
      // Веха K1, задача 3: "Править" берёт блокировку языка за сотрудником запроса.
      return startEditTx(tx, article, data.locale, ctx.actor.userId);
    });
    if (outcome.status !== 'locked') return outcome;
    const holder = await lockHolderOf(ctx, outcome.lock);
    if (!holder) throw new HdkError('conflict');
    return { status: 'locked', holder };
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    // Две вкладки нажали "Править" одновременно: вторая упирается в единственный черновик языка.
    if (pgCode(error) === '23505' || pgCode(error) === '55P03') throw new HdkError('conflict');
    throw error;
  }
}

/** "Что изменилось" (UX-W-17): черновик против опубликованной версии того же языка. Нет одной из них: null. */
export async function versionDiff(ctx: StaffContext, input: unknown): Promise<VersionComparison | null> {
  requireStaff(ctx);
  const data = parse(ref, input);
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    return article ? draftDiffTx(tx, article, data.locale) : null;
  });
}

/** Сравнение любых двух версий одного языка (KB-02). */
export async function compareVersions(ctx: StaffContext, input: unknown): Promise<VersionComparison | null> {
  requireStaff(ctx);
  const data = parse(z.strictObject({ number, locale, from: z.uuid(), to: z.uuid() }), input);
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    return article ? compareVersionsTx(tx, article, data.locale, data.from, data.to) : null;
  });
}

/**
 * Откат к прежней версии одним действием (KB-02, 18.7): новая версия с её текстом публикуется сразу. Уровень 4 в
 * пространстве статьи. Публикация не прошла (готовность, конфликт): транзакция откатывается, ничего не меняется.
 */
export async function rollbackVersion(ctx: StaffContext, input: unknown): Promise<RollbackOutcome> {
  requireStaff(ctx);
  // Второй сотрудник последующей проверки отката обязателен (находка B5, решение 0216).
  const data = parse(z.strictObject({ number, locale, versionId: z.uuid(), followUpReviewerId: z.uuid() }), input);
  const userId = ctx.actor.type === 'staff' ? ctx.actor.userId : '';
  const allowedDomains = await readAllowedDomains();
  let articleId: string;
  let versionNumber: number;
  try {
    ({ articleId, versionNumber } = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number, { lock: true });
      if (!article) throw new HdkError('not_found');
      if (article.status !== 'active') throw new HdkError('conflict');
      if ((await levelTx(tx, article.spaceId)) < KB_LEVELS.publisher) throw new HdkError('forbidden');
      const result = await rollbackTx(tx, article, { locale: data.locale, versionId: data.versionId, allowedDomains, followUpReviewerId: data.followUpReviewerId, userId });
      return { articleId: article.articleId, versionNumber: result.versionNumber };
    }));
  } catch (error) {
    if (error instanceof RollbackAborted) {
      const status = error.outcome.status;
      if (status === 'not_found') throw new HdkError('not_found');
      if (status === 'reviewer') throw new HdkError('invalid_input');
      return { status };
    }
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    if (pgCode(error) === '23505') return { status: 'conflict' };
    throw error;
  }
  await enqueue('kb.index', { articleId });
  return { status: 'rolled_back', versionNumber };
}
