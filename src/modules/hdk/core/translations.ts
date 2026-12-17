import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { LOCALES, type Locale } from '@/i18n/locales';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import type { AiJobStatus, TranslationStatus } from '../pref';
import { kbArticles, kbArticleTranslations, kbArticleVersions } from '../schema';
import { type ArticleRow, currentVersion, insertDraftTx, lockArticleTx, versionsTx } from './editor';
import { lockRowTx } from './locks';
import type { GlossaryTerm } from '../glossary-match';
import { glossaryPairTx } from './glossary';
import { glossaryMismatches } from '../translation-glossary';
import { buildRows, machineHashesOf, type TranslationView } from '../translation-view';
import { originalPublishedTx } from './original';

// Модуль hdk, слой core: переводы решения (план M5, задача 6; FR-SOL-06, 18, UX-W-06, решение 9). Перевод это строка
// языка в hdk_article_translations и версии на этом языке. Черновик перевода начинается копией опубликованного
// оригинала (те же идентификаторы блоков) и помнит версию оригинала (source_version_id). Машинный перевод пишет
// задача kb.translate от имени системы с пометкой is_machine. Публикует перевод publishTx (core/publish.ts).

export type LanguageRow = {
  locale: Locale;
  isOriginal: boolean;
  /** Состояние опубликованного перевода; null: языка у статьи нет. */
  status: TranslationStatus | null;
  aiStatus: AiJobStatus | null;
  published: boolean;
  draft: boolean;
};

export async function languagesTx(tx: Tx, article: ArticleRow): Promise<LanguageRow[]> {
  const rows = await tx
    .select({
      locale: kbArticleTranslations.locale,
      status: kbArticleTranslations.status,
      aiStatus: kbArticleTranslations.aiStatus,
      publishedVersionId: kbArticleTranslations.publishedVersionId,
      draftVersionId: kbArticleTranslations.draftVersionId,
    })
    .from(kbArticleTranslations)
    .where(eq(kbArticleTranslations.articleId, article.articleId));
  return LOCALES.map((locale) => {
    const row = rows.find((r) => r.locale === locale);
    return {
      locale,
      isOriginal: locale === article.originalLocale,
      status: row ? row.status : null,
      aiStatus: row?.aiStatus ?? null,
      published: Boolean(row?.publishedVersionId),
      draft: Boolean(row?.draftVersionId),
    };
  });
}

export async function articleByIdTx(tx: Tx, articleId: string): Promise<ArticleRow | null> {
  const [row] = await tx
    .select({
      articleId: kbArticles.articleId,
      number: kbArticles.number,
      moduleId: kbArticles.moduleId,
      audience: kbArticles.audience,
      originalLocale: kbArticles.originalLocale,
      status: kbArticles.status,
      ownerId: kbArticles.ownerId,
      isUntrusted: kbArticles.isUntrusted,
      isAgentDraft: kbArticles.isAgentDraft,
      revisesArticleId: kbArticles.revisesArticleId,
      codeEntryId: kbArticles.codeEntryId,
      type: kbArticles.type,
      spaceId: kbArticles.spaceId,
      sectionId: kbArticles.sectionId,
    })
    .from(kbArticles)
    .where(eq(kbArticles.articleId, articleId))
    .limit(1);
  return row ?? null;
}

/** Строка языка: есть или создаётся. Опубликованную версию и состояние перевода она не получает (триггер 0071). */
async function ensureLanguageTx(tx: Tx, articleId: string, locale: Locale): Promise<{ draftVersionId: string | null; aiStatus: AiJobStatus | null }> {
  await tx.insert(kbArticleTranslations).values({ articleId, locale }).onConflictDoNothing({ target: [kbArticleTranslations.articleId, kbArticleTranslations.locale] });
  const [row] = await tx
    .select({ draftVersionId: kbArticleTranslations.draftVersionId, aiStatus: kbArticleTranslations.aiStatus })
    .from(kbArticleTranslations)
    .where(and(eq(kbArticleTranslations.articleId, articleId), eq(kbArticleTranslations.locale, locale)));
  return row!;
}

export type StartResult = 'started' | 'exists' | 'no_original' | 'original_locale' | 'locked';

/** "Перевести самому": черновик перевода копией опубликованного оригинала, если черновика ещё нет. */
export async function startManualTranslationTx(tx: Tx, article: ArticleRow, locale: Locale): Promise<StartResult> {
  if (locale === article.originalLocale) return 'original_locale';
  const original = await originalPublishedTx(tx, article);
  if (!original) return 'no_original';
  const row = await ensureLanguageTx(tx, article.articleId, locale);
  if (row.draftVersionId) return 'exists';
  await insertDraftTx(tx, article.articleId, locale, { title: original.title, doc: original.doc, isMachine: false, sourceVersionId: original.versionId });
  return 'started';
}

/**
 * "Перевести с AI": отметка "готовится"; задачу kb.translate слой api ставит после фиксации. Черновик языка правит
 * другой сотрудник (живая блокировка, KB-45): locked, его текст не заменяется (план HDK2, Б16).
 */
export async function requestMachineTranslationTx(tx: Tx, article: ArticleRow, locale: Locale, userId: string): Promise<StartResult> {
  if (locale === article.originalLocale) return 'original_locale';
  if (!(await originalPublishedTx(tx, article))) return 'no_original';
  if (await lockedByOtherTx(tx, article.articleId, locale, userId)) return 'locked';
  await ensureLanguageTx(tx, article.articleId, locale);
  await setAiStatusTx(tx, article.articleId, locale, 'pending');
  return 'started';
}

/** Живая блокировка черновика языка у другого сотрудника (снятая управляющим не считается). */
async function lockedByOtherTx(tx: Tx, articleId: string, locale: Locale, userId: string | null): Promise<boolean> {
  const lock = await lockRowTx(tx, articleId, locale);
  return lock !== null && lock.alive && lock.releasedBy === null && lock.userId !== userId;
}

export async function setAiStatusTx(tx: Tx, articleId: string, locale: Locale, status: AiJobStatus): Promise<void> {
  await tx
    .update(kbArticleTranslations)
    .set({ aiStatus: status })
    .where(and(eq(kbArticleTranslations.articleId, articleId), eq(kbArticleTranslations.locale, locale)));
}

export async function aiStatusTx(tx: Tx, articleId: string, locale: Locale): Promise<AiJobStatus | null> {
  const [row] = await tx
    .select({ aiStatus: kbArticleTranslations.aiStatus })
    .from(kbArticleTranslations)
    .where(and(eq(kbArticleTranslations.articleId, articleId), eq(kbArticleTranslations.locale, locale)));
  return row?.aiStatus ?? null;
}

/**
 * Машинный перевод в черновик (система): поверх черновика, если он есть, иначе новый черновик. Текст помечен
 * машинным и помнит версию оригинала, с которой переведён. Опубликованный перевод не меняется до публикации.
 */
export async function writeMachineTranslationTx(
  tx: Tx,
  article: ArticleRow,
  locale: Locale,
  content: { title: string; doc: SolutionDoc; sourceVersionId: string },
  opts: { requestedBy?: string } = {},
): Promise<void> {
  // Пока модель переводила, решение могли снять в архив: состояние статьи читается заново под блокировкой текста
  // статьи, черновик архивного решения не пишется (0057, M6m).
  await lockArticleTx(tx, article.articleId);
  const fresh = await articleByIdTx(tx, article.articleId);
  if (fresh?.status !== 'active') {
    await setAiStatusTx(tx, article.articleId, locale, 'skipped');
    return;
  }
  const row = await ensureLanguageTx(tx, article.articleId, locale);
  // Пока модель переводила, черновик взял другой сотрудник: его текст не заменяется (план HDK2, Б16).
  if (row.draftVersionId && (await lockedByOtherTx(tx, article.articleId, locale, opts.requestedBy ?? null))) {
    await setAiStatusTx(tx, article.articleId, locale, 'skipped');
    return;
  }
  // Хеши блоков текста модели (веха K5, задача 1): экран "перевод рядом" отличает машинный блок от правленого.
  const machineHashes = machineHashesOf(content.doc);
  if (row.draftVersionId) {
    const written = await tx
      .update(kbArticleVersions)
      .set({ title: content.title, doc: content.doc, isMachine: true, sourceVersionId: content.sourceVersionId, machineHashes })
      .where(and(eq(kbArticleVersions.versionId, row.draftVersionId), eq(kbArticleVersions.state, 'draft')))
      .returning({ versionId: kbArticleVersions.versionId });
    // Версия языка не черновик: текст не записан, и статус не "готово" (план HDK2, Б14).
    if (written.length === 0) {
      await setAiStatusTx(tx, article.articleId, locale, 'skipped');
      return;
    }
  } else {
    const draft = await insertDraftTx(tx, article.articleId, locale, { ...content, isMachine: true });
    await tx.update(kbArticleVersions).set({ machineHashes }).where(eq(kbArticleVersions.versionId, draft.versionId));
  }
  await setAiStatusTx(tx, article.articleId, locale, 'ready');
}

// Чтение оригинала в общем файле (план MR2, пункт Л): прежние места импорта не меняются.
export { changedSinceTx } from './original';

/**
 * Источник терминов глоссария для перевода (веха K5, задача 4): термины пары языков from и to без пояснений. По
 * умолчанию таблица hdk_glossary_terms (glossaryPairTx потока Б); тесты могут передать свой источник параметром.
 */
export type GlossarySource = (tx: Tx, from: Locale, to: Locale) => Promise<readonly GlossaryTerm[]>;
export const glossaryTermsSource: GlossarySource = glossaryPairTx;

/**
 * Экран "перевод рядом" (веха K5, задача 1; экран 18.9): действующий оригинал, открытая версия перевода (черновик,
 * иначе опубликованная) и состояние каждого блока. Машинные хеши учитываются, только пока версия помечена машинной:
 * подтверждённый перевод проверил человек. Нет оригинала, языка или версии перевода: null.
 */
export async function translationViewTx(tx: Tx, article: ArticleRow, locale: Locale, terms: readonly GlossaryTerm[] = []): Promise<TranslationView | null> {
  if (locale === article.originalLocale) return null;
  const original = await originalPublishedTx(tx, article);
  if (!original) return null;
  const current = currentVersion(await versionsTx(tx, article.articleId, locale));
  const doc = current ? safeParseSolutionDoc(current.doc) : null;
  if (!current || !doc?.success) return null;
  const [extra] = await tx
    .select({ machineHashes: kbArticleVersions.machineHashes })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, current.versionId))
    .limit(1);
  const sourceDoc = current.sourceVersionId ? await versionDocTx(tx, article.articleId, current.sourceVersionId) : null;
  const [originalRow] = await tx.select({ number: kbArticleVersions.number }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, original.versionId)).limit(1);
  const built = buildRows({
    original: original.doc,
    source: sourceDoc,
    translation: doc.data,
    machineHashes: current.isMachine ? (extra?.machineHashes ?? null) : null,
    glossary: glossaryMismatches(original.doc, doc.data, article.originalLocale, locale, terms).map((hit) => {
      const term = terms.find((item) => item.termId === hit.termId);
      return { ...hit, from: term?.terms[article.originalLocale] ?? '', to: term?.terms[locale] ?? '' };
    }),
  });
  return {
    number: article.number,
    locale,
    originalLocale: article.originalLocale,
    original: { versionId: original.versionId, number: originalRow?.number ?? 0, title: original.title, doc: original.doc },
    translation: { versionId: current.versionId, state: current.state, revision: current.revision, title: current.title, doc: doc.data, isMachine: current.isMachine, summary: current.summary },
    ...built,
    sourceCurrent: current.sourceVersionId === original.versionId,
  };
}

async function versionDocTx(tx: Tx, articleId: string, versionId: string): Promise<SolutionDoc | null> {
  const [row] = await tx
    .select({ doc: kbArticleVersions.doc })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, versionId), eq(kbArticleVersions.articleId, articleId)))
    .limit(1);
  const parsed = safeParseSolutionDoc(row?.doc);
  return parsed.success ? parsed.data : null;
}
