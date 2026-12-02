import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { enqueue, type StaffContext } from '@/modules/hdc/api';
import { articleByNumberTx, insertDraftTx, versionByIdTx } from '../core/editor';
import { markTextReadTx, type PublishOutcome, publishTx } from '../core/publish';
import { type GlossarySource, glossaryTermsSource, requestMachineTranslationTx, startManualTranslationTx, type StartResult, translationViewTx } from '../core/translations';
import { requireLevel } from '../core/levels';
import { safeParseSolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, REVISION_MAX } from '../pref';
import type { TranslationView } from '../translation-view';
import { readAllowedDomains } from './publish';

// Модуль hdk, слой api: начало перевода решения (план M5, задача 6; UX-W-06, FR-SOL-06, решения 3 и 9). Переводит автор
// (уровень 2) в пространстве статьи (ТЗ 18.5; веха K2, задача 3, решение 0211). "Перевести с AI" только ставит задачу kb.translate после фиксации: модель вызывает фоновый процесс,
// страница показывает "готовится" и обновляется сама.

const input = z.strictObject({ number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/** Только сотрудник; уровень автора в пространстве статьи проверяется в транзакции. */
function requireWriter(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

function parse(value: unknown) {
  return parseWith(input, value);
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

export type TranslationStart = Exclude<StartResult, 'original_locale'>;

/** Черновик перевода копией опубликованного оригинала: сотрудник переводит сам. */
export async function startManualTranslation(ctx: StaffContext, value: unknown): Promise<TranslationStart> {
  requireWriter(ctx);
  const data = parse(value);
  const result = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article || article.status !== 'active') throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    return startManualTranslationTx(tx, article, data.locale);
  });
  if (result === 'original_locale') throw new HdkError('invalid_input');
  return result;
}

/** Машинный перевод: отметка "готовится" и задача фоновому процессу. Без опубликованного оригинала: no_original. */
export async function requestMachineTranslation(ctx: StaffContext, value: unknown): Promise<TranslationStart> {
  requireWriter(ctx);
  const data = parse(value);
  const result = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article || article.status !== 'active') throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    return { start: await requestMachineTranslationTx(tx, article, data.locale), articleId: article.articleId };
  });
  if (result.start === 'original_locale') throw new HdkError('invalid_input');
  if (result.start === 'started') await enqueue('kb.translate', { articleId: result.articleId, locale: data.locale });
  return result.start;
}

// --- Перевод рядом с оригиналом и подтверждение (веха K5, поток А, задача 2; KB-05, KB-63, SK3 шаги 1-4) ---

export type { TranslationRow, TranslationView } from '../translation-view';

const viewInput = z.strictObject({ number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });
const versionRef = { ...viewInput.shape, versionId: z.uuid(), revision: z.string().min(1).max(REVISION_MAX) };

/**
 * Экран "перевод рядом": читает сотрудник, которому видна статья (уровень 1 в её пространстве). Чужое пространство,
 * язык оригинала, язык без версии или статья без опубликованного оригинала: not_found. glossary: источник терминов
 * (по умолчанию таблица глоссария, термины пары языков).
 */
export async function translationView(ctx: StaffContext, input: unknown, glossary: GlossarySource = glossaryTermsSource): Promise<TranslationView> {
  requireWriter(ctx);
  const data = parseWith(viewInput, input);
  const view = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) return null;
    await requireLevel(tx, article.spaceId, KB_LEVELS.reader);
    const terms = data.locale === article.originalLocale ? [] : await glossary(tx, article.originalLocale, data.locale);
    return translationViewTx(tx, article, data.locale, terms);
  });
  if (!view) throw new HdkError('not_found');
  return view;
}

const pgCode = (error: unknown): string | undefined => {
  for (const item of [error, error && typeof error === 'object' && 'cause' in error ? (error as { cause: unknown }).cause : undefined])
    if (item && typeof item === 'object' && 'code' in item) return String((item as { code: unknown }).code);
  return undefined;
};

/**
 * "Подтвердить перевод" (решение 3 плана K5): автор (уровень 2) снимает пометку машинного с черновика перевода, журнал
 * kb.translation_confirmed той же транзакцией. Статус "проверен" язык получает только публикацией (ТЗ 18.7).
 */
export async function confirmTranslation(ctx: StaffContext, input: unknown): Promise<{ revision: string }> {
  requireWriter(ctx);
  const data = parseWith(z.strictObject(versionRef), input);
  const result = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article || article.status !== 'active') throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    if (data.locale === article.originalLocale) throw new HdkError('invalid_input');
    return markTextReadTx(tx, article, data);
  }).catch((error: unknown) => {
    // Черновик держит живой блокировкой другой сотрудник (KB-45): конфликт, как у автосохранения.
    if (pgCode(error) === '55P03') return 'conflict' as const;
    throw error;
  });
  if (result === 'conflict') throw new HdkError('conflict');
  return result;
}

/** Публикация не удалась: транзакция откатывается вместе с подтверждением, итог превращается в код ошибки. */
class ConfirmRollback extends Error {
  constructor(readonly outcome: Exclude<PublishOutcome, { status: 'published' }>) {
    super('confirm rollback');
  }
}


/**
 * "Подтвердить и опубликовать" (решение 3 плана K5): публикующий (уровень 4) подтверждает машинный перевод и публикует
 * его одной транзакцией, журналы kb.translation_confirmed и solution.published. Опубликованный машинный перевод без
 * черновика подтверждается так же: черновик копией, подтверждение, публикация. Не прошла панель готовности (нет
 * "Коротко", находки без подтверждения, неотмеченные находки недоверенного текста): not_ready, ничего не меняется.
 */
export async function confirmAndPublishTranslation(ctx: StaffContext, input: unknown): Promise<{ version: number }> {
  requireWriter(ctx);
  const data = parseWith(
    z.strictObject({ ...versionRef, confirmFindings: z.boolean().optional(), untrustedConfirmed: z.array(z.string().regex(/^[0-9a-f]{32}$/)).max(200).optional() }),
    input,
  );
  const allowedDomains = await readAllowedDomains();
  let published: { version: number; articleId: string };
  try {
    published = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number, { lock: true });
      if (!article || article.status !== 'active') throw new HdkError('not_found');
      await requireLevel(tx, article.spaceId, KB_LEVELS.publisher);
      if (data.locale === article.originalLocale) throw new HdkError('invalid_input');
      const version = await versionByIdTx(tx, article.articleId, data.locale, data.versionId);
      if (!version) throw new HdkError('not_found');
      if (version.revision !== data.revision) throw new HdkError('conflict');
      let target = { versionId: version.versionId, revision: version.revision };
      if (version.state === 'published' && version.isMachine) {
        // Черновик копией опубликованного машинного перевода; подтверждение ниже снимает пометку.
        const doc = safeParseSolutionDoc(version.doc);
        if (!doc.success) throw new HdkError('not_found');
        target = await insertDraftTx(tx, article.articleId, data.locale, {
          title: version.title,
          doc: doc.data,
          isMachine: true,
          sourceVersionId: version.sourceVersionId,
          summary: version.summary,
          productVersion: version.productVersion,
        });
      } else if (version.state !== 'draft') throw new HdkError('conflict');
      if (version.isMachine) {
        const read = await markTextReadTx(tx, article, { locale: data.locale, ...target });
        if (read === 'conflict') throw new HdkError('conflict');
        target = { ...target, revision: read.revision };
      }
      // Отмеченные находки недоверенного текста (FR-CAND-09) идут в публикацию, как у "Опубликовать" (решение 0244, U-I5).
      const outcome = await publishTx(tx, article, { locale: data.locale, ...target, confirmFindings: data.confirmFindings === true, untrustedConfirmed: data.untrustedConfirmed ?? [], allowedDomains });
      if (outcome.status !== 'published') throw new ConfirmRollback(outcome);
      return { version: outcome.versionNumber, articleId: article.articleId };
    });
  } catch (error) {
    if (error instanceof ConfirmRollback) {
      const status = error.outcome.status;
      throw new HdkError(status === 'not_ready' ? 'not_ready' : status === 'not_allowed' ? 'forbidden' : status === 'conflict' ? 'conflict' : 'not_found');
    }
    // Второй черновик (обогнали другой вкладкой) или черновик держит живой блокировкой другой сотрудник (KB-45, 55P03):
    // подтверждать чужую правку нельзя, это конфликт.
    if (pgCode(error) === '23505' || pgCode(error) === '55P03') throw new HdkError('conflict');
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
  await enqueue('kb.index', { articleId: published.articleId });
  return { version: published.version };
}
