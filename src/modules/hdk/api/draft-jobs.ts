import 'server-only';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { stripInvisible } from '@/modules/hdc/pref';
import { type DraftOutcome, type DraftSourceRef, requestArticleDraft } from '@/modules/hda/api/kb-draft';
import { articleByNumberTx, lockArticleTx } from '../core/editor';
import { releaseDraftSourceTx } from '../core/release-source';
import { sourceTicketIdsTx, untouchedDraftTx } from '../core/from-ticket';
import { aiStatusTx, articleByIdTx, setAiStatusTx } from '../core/translations';
import { safeParseSolutionDoc } from '../doc-schema';
import { articleDraftIntoTemplate, draftSourceBlocks } from '../draft';
import { AI_DRAFT_SOURCES, PRODUCT_VERSION_PATTERN, TITLE_MAX } from '../pref';
import { kbArticleVersions, kbPublished } from '../schema';
import { aiAuthoringEnabled } from './ai-authoring';
import type { JobAttempt } from './ai-jobs';
import { jobInputOrNull } from './job-input';

// Модуль hdk, слой api: задача kb.article_draft (веха K5, задача 11; KB-11; решение 17 плана K5). Узкий файл для
// фонового процесса: страниц и Next.js в нём нет. Задача выполняется, только если язык черновика ждёт её
// (ai_status = pending). Порядок:
//   1. настройка kb.ai_authoring_enabled выключена: disabled, модель не вызывается;
//   2. источник: опубликованный текст статьи или релиза либо обращения из hdk_article_sources;
//      внутренний источник доступен черновику только во внутреннем пространстве;
//   3. модуль hda проверяет обращения ещё раз (AI-обработку могли выключить) и вызывает модель;
//   4. ответ раскладывается в заготовку кодом только в нетронутый черновик (сотрудник начал писать: skipped), версия
//      помечается is_machine, "Коротко" не трогается.
// Сбой модели бросается дальше, pg-boss повторяет задачу; отметка failed только после последней попытки.

const LAST_ATTEMPT: JobAttempt = { retryCount: 0, retryLimit: 0 };
const isLastAttempt = (attempt: JobAttempt) => attempt.retryCount >= attempt.retryLimit;
const newBlockId = () => randomBytes(12).toString('base64url');

const jobInput = z.strictObject({
  articleId: z.uuid(),
  sourceKind: z.enum(AI_DRAFT_SOURCES),
  sourceNumber: z.number().int().positive().nullable(),
  sourceVersion: z.string().regex(PRODUCT_VERSION_PATTERN).optional(),
});

type Loaded = { articleId: string; locale: Locale; type: string; source: DraftSourceRef } | { refused: true; articleId: string; locale: Locale } | null;

/** Текст опубликованной копии статьи-источника: язык черновика, иначе язык оригинала, иначе любой опубликованный. */
async function articleSource(system: SystemActor, number: number, locale: Locale, targetInternal: boolean, kind: 'article' | 'release_note'): Promise<DraftSourceRef | 'refused' | null> {
  return withActor(system, async (tx) => {
    const article = await articleByNumberTx(tx, number);
    if (!article || article.status !== 'active') return null;
    if (kind === 'release_note' && article.type !== 'release_note') return null;
    if (article.audience === 'internal' && !targetInternal) return 'refused';
    const copies = await tx
      .select({ locale: kbPublished.locale, versionId: kbPublished.versionId, title: kbPublished.title, summary: kbPublished.summary })
      .from(kbPublished)
      .where(eq(kbPublished.articleId, article.articleId));
    const copy = copies.find((c) => c.locale === locale) ?? copies.find((c) => c.locale === article.originalLocale) ?? copies[0];
    if (!copy) return null;
    // Документ версии, а не копии: в копию подставлены повторно используемые блоки, а их текст в модель не уходит.
    const [version] = await tx.select({ doc: kbArticleVersions.doc }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, copy.versionId)).limit(1);
    const doc = version ? safeParseSolutionDoc(version.doc) : null;
    if (!doc?.success) return null;
    return { kind, title: copy.title, summary: copy.summary, blocks: draftSourceBlocks(doc.data) };
  });
}

export async function runArticleDraftJob(system: SystemActor, data: unknown, attempt: JobAttempt = LAST_ATTEMPT): Promise<void> {
  const job = jobInputOrNull(jobInput, data, 'kb.article_draft');
  if (!job) return;
  const enabled = await aiAuthoringEnabled();
  const target = await withActor(system, async (tx) => {
    const article = await articleByIdTx(tx, job.articleId);
    if (!article || article.status !== 'active') return null;
    const locale = article.originalLocale;
    if ((await aiStatusTx(tx, article.articleId, locale)) !== 'pending') return null;
    if (!enabled) {
      await setAiStatusTx(tx, article.articleId, locale, 'disabled');
      return null;
    }
    const ticketIds = job.sourceKind === 'tickets' ? await sourceTicketIdsTx(tx, article.articleId) : [];
    return { article, locale, ticketIds };
  });
  if (!target) return;
  const { article, locale } = target;
  let loaded: Loaded;
  let internalRelease = false;
  if (job.sourceKind === 'tickets') loaded = { articleId: article.articleId, locale, type: article.type, source: { kind: 'tickets', ticketIds: target.ticketIds } };
  else if (job.sourceKind === 'release') {
    const version = job.sourceVersion;
    const source = version ? await withActor(system, (tx) => releaseDraftSourceTx(tx, version, locale)) : null;
    internalRelease = source?.audience === 'internal';
    loaded = source && (!internalRelease || article.audience === 'internal')
      ? { articleId: article.articleId, locale, type: article.type, source: { kind: 'release', title: source.title, summary: source.summary, blocks: source.blocks } }
      : null;
  } else {
    const source = job.sourceNumber === null ? null : await articleSource(system, job.sourceNumber, locale, article.audience === 'internal', job.sourceKind);
    loaded = source === 'refused' ? { refused: true, articleId: article.articleId, locale } : source ? { articleId: article.articleId, locale, type: article.type, source } : null;
  }
  if (!loaded || 'refused' in loaded) {
    // Источник снят или закрыт для этого черновика: модель не вызывается, автор пишет сам.
    logEvent('warn', 'kb.article_draft_source', { articleId: article.articleId, refused: Boolean(loaded) });
    await withActor(system, (tx) => setAiStatusTx(tx, article.articleId, locale, 'disabled'));
    return;
  }

  let outcome: DraftOutcome;
  try {
    outcome = await requestArticleDraft(system, { articleId: loaded.articleId, type: loaded.type, locale, source: loaded.source });
  } catch (error) {
    if (isLastAttempt(attempt)) await withActor(system, (tx) => setAiStatusTx(tx, article.articleId, locale, 'failed'));
    throw error;
  }
  if (outcome.status !== 'ok') {
    await withActor(system, (tx) => setAiStatusTx(tx, article.articleId, locale, outcome.status === 'refused' ? 'disabled' : outcome.status));
    return;
  }
  const draft = outcome.value;
  await withActor(system, async (tx) => {
    if (internalRelease) {
      await lockArticleTx(tx, article.articleId);
      const current = await articleByIdTx(tx, article.articleId);
      if (current?.audience !== 'internal' || current.status !== 'active') return setAiStatusTx(tx, article.articleId, locale, 'disabled');
    }
    const version = await untouchedDraftTx(tx, article.articleId, locale);
    const template = version ? safeParseSolutionDoc(version.doc) : null;
    if (!version || !template?.success) return setAiStatusTx(tx, article.articleId, locale, 'skipped');
    const doc = articleDraftIntoTemplate(template.data, draft, newBlockId);
    if (!safeParseSolutionDoc(doc).success) return setAiStatusTx(tx, article.articleId, locale, 'failed');
    // Заголовок модели без невидимых знаков (0057, M1s); "Коротко" не меняется: его пишет человек (решение 0209).
    await tx
      .update(kbArticleVersions)
      .set({ title: stripInvisible(draft.title).trim().slice(0, TITLE_MAX), doc, isMachine: true })
      .where(eq(kbArticleVersions.versionId, version.versionId));
    await setAiStatusTx(tx, article.articleId, locale, draft.confident ? 'ready' : 'not_confident');
  });
}
