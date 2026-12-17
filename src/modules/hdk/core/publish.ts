import 'server-only';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { codeEntryTermsTx } from '@/modules/hda/api/code-match';
import { writeAudit } from '@/modules/hdc/api';
import { checkSolution, type Finding, readiness, type Readiness, type UntrustedFinding } from '../checks';
import { confirmedFor, untrustedFindings, untrustedTextHash } from './untrusted';
import { collectImageFileIds, safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { buildCopyTx, saveCopyTx } from './published-copy';
import { withReadinessItemsTx } from './readiness-items';
import { solutionSlug } from '../slug';
import { compareInvariants, type InvariantIssue } from '../translation';
import { ARTICLE_TYPE_RULES } from '../pref';
import { kbArticles, kbArticleTranslations, kbArticleVersions, kbPublished, kbReviews } from '../schema';
import { type ArticleRow, insertDraftTx, lockArticleTx, versionByIdTx } from './editor';
import { mediaFactsTx } from './media';
import { afterPublishTx, assertPublishAllowedTx, type PublishCheck, transitionTx } from './flow';
import { syncPublishedTagsTx } from './tags';
import { changedSinceTx, originalPublishedTx, type OriginalText } from './original';

// Модуль hdk, слой core: публикация, архив и отметка "Текст прочитан" (план M5, задача 4; ТЗ 18.10, FR-SOL-02, 04, 05,
// 17; решения 11, 15, 16). Всё внутри одной транзакции публикующего: откат на любом шаге не оставляет ни опубликованной
// версии, ни копии, ни записи в журнале. Задачу kb.index ставит слой api после фиксации.

/**
 * invariants: расхождения перевода с оригиналом (поправка 101); у оригинала пусто. translationsCurrent: справочный
 * пункт панели готовности "переводы актуальны" (UX-W-07; 0057, M5m), публикацию не закрывает. У перевода: сделан ли
 * он с текста действующего оригинала (блоки не менялись); у оригинала: не отстал ли ни один опубликованный перевод;
 * null: переводов нет.
 */
export type Review = {
  findings: Finding[];
  readiness: Readiness;
  filesNotClean: string[];
  invariants: InvariantIssue[];
  translationsCurrent: boolean | null;
  /** Решение из кандидата (веха M5c, решение 30): находки недоверенного текста и уже отмеченные. Иначе null. */
  untrusted: { findings: UntrustedFinding[]; confirmed: string[] } | null;
};

// Чтение оригинала в общем файле (план MR2, пункт Л): прежние места импорта не меняются.
export { originalPublishedTx, type OriginalText } from './original';

/**
 * Проверка FR-SOL-04, панель готовности и файлы документа: только чистые файлы этой статьи. original: для перевода
 * текст оригинала; машинный перевод без расхождений с ним публикуется без отметки "Текст прочитан" (решение 9).
 */
export async function reviewTx(
  tx: Tx,
  article: ArticleRow,
  // summary: поле "коротко" версии для пункта готовности (веха K1, задача 2).
  content: { title: string; doc: SolutionDoc; isMachine: boolean; sourceVersionId?: string | null; untrustedConfirmed?: { textHash: string; fingerprints: string[] } | null; summary?: string },
  allowedDomains: readonly string[],
  original: OriginalText | null = null,
): Promise<Review> {
  const fileIds = collectImageFileIds(content.doc);
  const media = await mediaFactsTx(tx, fileIds);
  // Описание медиатеки попадает в копию для читателей (media-alt.ts): у статьи для клиентов и публичной оно проходит
  // тот же поиск персональных данных, что текст (решение 0218, находка B5).
  const checked = article.audience === 'internal' ? content : { ...content, doc: withMediaAlts(content.doc, media) };
  // Имена записи каталога, найденные в тексте (план MR3, задача И): функция базы ищет их в заголовке и документе.
  const internalTerms = article.codeEntryId ? await codeEntryTermsTx(tx, article.codeEntryId, `${checked.title}\n${JSON.stringify(checked.doc)}`) : [];
  const findings = checkSolution(checked, { allowedDomains, internalTerms });
  const translationsCurrent = original
    ? Boolean(content.sourceVersionId) && (await changedSinceTx(tx, article.articleId, content.sourceVersionId ?? null, original.doc)).length === 0
    : await originalTranslationsCurrentTx(tx, article);
  const invariants = original ? compareInvariants(original, content) : [];
  // Изображения медиатеки (веха K1, задача 4): только проверенные антивирусом; какие можно поставить в статью, решили
  // сохранение и база (триггер использований).
  const cleanIds = new Set(fileIds.filter((id) => media.get(id.toLowerCase())?.scanStatus === 'clean'));
  // Обязательные поля по виду статьи (KB-34, веха K0): у решения модуль и шаг, у инструкции шаг. Пункты сверх них из
  // перечня readiness-items (веха K1, задача 0).
  const base = readiness({
    title: content.title,
    moduleId: article.moduleId,
    doc: content.doc,
    isMachine: content.isMachine,
    findings,
    machineAllowed: original !== null && invariants.length === 0,
    rules: ARTICLE_TYPE_RULES[article.type],
  });
  return {
    findings,
    readiness: await withReadinessItemsTx(tx, { article, title: content.title, doc: content.doc, summary: content.summary ?? '' }, base),
    filesNotClean: fileIds.filter((id) => !cleanIds.has(id)),
    invariants,
    translationsCurrent,
    untrusted: article.isUntrusted ? { findings: untrustedFindings(content), confirmed: [...confirmedFor(content, content.untrustedConfirmed ?? null)] } : null,
  };
}

/** Документ для проверки: изображение без своего описания получает описания медиатеки на всех языках. */
function withMediaAlts(doc: SolutionDoc, media: Awaited<ReturnType<typeof mediaFactsTx>>): SolutionDoc {
  if (media.size === 0) return doc;
  const fill = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fill);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = fill(value);
    const { type, attrs } = out as { type?: unknown; attrs?: { fileId?: unknown; alt?: unknown } };
    if (type === 'image' && attrs && typeof attrs.fileId === 'string' && (typeof attrs.alt !== 'string' || attrs.alt.trim() === '')) {
      const alts = Object.values(media.get(attrs.fileId.toLowerCase())?.alt ?? {}).filter((alt): alt is string => typeof alt === 'string' && alt.trim() !== '');
      if (alts.length > 0) out.attrs = { ...attrs, alt: alts.join('\n') };
    }
    return out;
  };
  return { version: 1, blocks: fill(doc.blocks) as SolutionDoc['blocks'] };
}

/** Для оригинала: опубликованные переводы не отстали от него. Переводов нет: null. */
async function originalTranslationsCurrentTx(tx: Tx, article: ArticleRow): Promise<boolean | null> {
  const rows = await tx
    .select({ status: kbArticleTranslations.status })
    .from(kbArticleTranslations)
    .where(and(eq(kbArticleTranslations.articleId, article.articleId), ne(kbArticleTranslations.locale, article.originalLocale), sql`${kbArticleTranslations.publishedVersionId} is not null`));
  return rows.length === 0 ? null : rows.every((row) => row.status !== 'outdated');
}

export type PublishInput = {
  locale: Locale;
  versionId: string;
  revision: string;
  confirmFindings: boolean;
  allowedDomains: readonly string[];
  /** Отпечатки находок недоверенного текста, отмеченных "Проверено" в окне публикации (веха M5c, решение 30). */
  untrustedConfirmed?: readonly string[];
  /** Веха K2, задача 4: второй сотрудник последующей проверки срочной правки; открыть статью всем (решение 13). */
  followUpReviewerId?: string | null;
  makePublic?: boolean;
  /** Время задачи kb.publish_due: с ним сверяется время запланированной версии. */
  now?: Date;
};
export type PublishOutcome =
  | { status: 'published'; versionNumber: number }
  | ({ status: 'not_ready' } & Review)
  | { status: 'conflict' }
  | { status: 'not_found' }
  // Перевод публикуется только при опубликованном оригинале: с ним он сверяется и на него ссылается.
  | { status: 'no_original' }
  // Веха K2: не пройдено правило пространства, автор версии, версия не согласована для публичной аудитории; первая
  // публикация срочной не бывает.
  // block_review и address: отказ сторожа публичной копии (миграция 0180), причину называет точка входа.
  | { status: 'not_allowed'; reason: Exclude<Extract<PublishCheck, { ok: false }>['reason'], 'state'> | 'urgent_first' | 'block_review' | 'address' };

/**
 * Публикация версии по образцу ТЗ 18.10. Статья заблокирована на время транзакции. Черновик публикуется, только если
 * его версия строки та же, что видел сотрудник. У архивного решения публикуется копия последней опубликованной версии
 * (возврат из архива это новая публикация, решение 11).
 */
export async function publishTx(tx: Tx, article: ArticleRow, input: PublishInput): Promise<PublishOutcome> {
  // Сохранения этой статьи ждут конца публикации, строка версии заблокирована: проверяется и публикуется один и тот же
  // текст (0057, C1).
  await lockArticleTx(tx, article.articleId);
  let version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId, { lock: true });
  if (!version) return { status: 'not_found' };
  if (version.revision !== input.revision) return { status: 'conflict' };
  // Перевод (задача 6, решение 9): только у действующего решения с опубликованным оригиналом, только черновик.
  const isTranslation = input.locale !== article.originalLocale;
  const original = isTranslation ? await originalPublishedTx(tx, article) : null;
  if (isTranslation && (article.status !== 'active' || version.state !== 'draft')) return { status: 'conflict' };
  if (isTranslation && !original) return { status: 'no_original' };
  // Веха K2, задача 4: состояние и правило пространства (ТЗ 18.10, assertState и assertFourEyes).
  const check = await assertPublishAllowedTx(tx, article, { locale: input.locale, versionId: version.versionId, makePublic: input.makePublic === true, now: input.now });
  if (!check.ok) return check.reason === 'state' ? { status: 'conflict' } : { status: 'not_allowed', reason: check.reason };
  // Срочная правка (и откат) публикуется только с последующей проверкой второго сотрудника (находка B5, решение 0216):
  // черновик, помеченный срочным, без него не публикуется. В публичном пространстве то же держит база.
  if (check.mode === 'direct' && !input.followUpReviewerId && (await isUrgentTx(tx, version.versionId))) return { status: 'not_allowed', reason: 'review' };
  const republish = check.mode === 'republish';
  const parsed = safeParseSolutionDoc(version.doc);
  if (!parsed.success) return { status: 'not_found' };
  const doc = parsed.data;

  const review = await reviewTx(
    tx,
    article,
    { title: version.title, doc, isMachine: version.isMachine, sourceVersionId: version.sourceVersionId, untrustedConfirmed: version.untrustedConfirmed, summary: version.summary },
    input.allowedDomains,
    original,
  );
  // Ссылка вне списка не публикуется никогда, остальные находки только с подтверждением.
  if (!review.readiness.ready || review.filesNotClean.length > 0 || (review.readiness.needsConfirm && !input.confirmFindings)) return { status: 'not_ready', ...review };
  // Решение из кандидата (решение 30): каждая находка телефона, почты, команды и кода отмечена "Проверено" для этого
  // текста, отметками версии или окна публикации. Иначе публикации нет.
  if (review.untrusted) {
    const confirmed = new Set([...review.untrusted.confirmed, ...(input.untrustedConfirmed ?? [])]);
    if (review.untrusted.findings.some((f) => !confirmed.has(f.fingerprint))) return { status: 'not_ready', ...review };
    if (review.untrusted.findings.length > 0) {
      const fingerprints = review.untrusted.findings.map((f) => f.fingerprint);
      await tx.update(kbArticleVersions).set({ untrustedConfirmed: { textHash: untrustedTextHash({ title: version.title, doc }), fingerprints } }).where(eq(kbArticleVersions.versionId, version.versionId));
      await writeAudit(tx, { action: 'solution.untrusted_confirmed', objectType: 'article', objectId: article.articleId, diff: { versionId: version.versionId, findings: fingerprints.length } });
    }
  }

  if (republish) {
    // У архивного решения уже есть черновик (страница возврата устарела): конфликт, а не ошибка базы (0057, M3m).
    const [draft] = await tx
      .select({ versionId: kbArticleVersions.versionId })
      .from(kbArticleVersions)
      .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale), eq(kbArticleVersions.state, 'draft')))
      .limit(1);
    if (draft) return { status: 'conflict' };
    const copy = await insertDraftTx(tx, article.articleId, input.locale, { title: version.title, doc, isMachine: false, summary: version.summary, productVersion: version.productVersion });
    version = (await versionByIdTx(tx, article.articleId, input.locale, copy.versionId))!;
  }
  // Перевод помнит версию оригинала, с которой сделан (0057, M5m): и машинный, и перевод сотрудника. Перевод сотрудника,
  // начатый со старого оригинала, публикуется устаревшим, если блоки оригинала с тех пор изменились. Перевод без
  // отметки версии (старые данные) считается сверенным с действующим оригиналом, как раньше.
  let outdated = false;
  if (original) {
    if (version.isMachine) outdated = version.sourceVersionId !== original.versionId;
    else if (!version.sourceVersionId) await tx.update(kbArticleVersions).set({ sourceVersionId: original.versionId }).where(eq(kbArticleVersions.versionId, version.versionId));
    else outdated = version.sourceVersionId !== original.versionId && (await changedSinceTx(tx, article.articleId, version.sourceVersionId, original.doc)).length > 0;
  }
  // 1. Прежняя опубликованная версия этого языка становится прежней.
  await tx
    .update(kbArticleVersions)
    .set({ state: 'superseded' })
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale), eq(kbArticleVersions.state, 'published')));
  // 2. Черновик становится опубликованной версией.
  await tx.update(kbArticleVersions).set({ state: 'published' }).where(eq(kbArticleVersions.versionId, version.versionId));
  // 3. Строка языка: действующая версия, черновика нет, адрес из заголовка.
  const slug = solutionSlug(version.title);
  await tx
    .update(kbArticleTranslations)
    .set({ publishedVersionId: version.versionId, draftVersionId: null, slug, status: !original ? 'reviewed' : outdated ? 'outdated' : version.isMachine ? 'machine' : 'reviewed' })
    .where(and(eq(kbArticleTranslations.articleId, article.articleId), eq(kbArticleTranslations.locale, input.locale)));
  // 4. Возврат из архива. Дата архива и замена прежнего снятия не действуют (разбор hdk-improve Б2, решение 0513).
  if (article.status === 'archived') await tx.update(kbArticles).set({ status: 'active', archivedOn: null, archiveAt: null, replacedById: null }).where(eq(kbArticles.articleId, article.articleId));
  // 5. Копия для читателей: единственный источник текста для клиента (ТЗ 10.5). Файлы только чистые (проверено выше).
  const copyVersion = { versionId: version.versionId, locale: input.locale, title: version.title, slug, isMachine: version.isMachine, isOutdated: outdated };
  await saveCopyTx(tx, article, input.locale, await buildCopyTx(tx, article, copyVersion, doc, original));
  // 5-K2. Первая публичная публикация (веха K2, решение 13): копия уже получила согласованную версию, теперь статья
  // открывается всем; копии переводов следуют каскадом, их проверяет триггер копии.
  if (input.makePublic && article.audience !== 'public') {
    await refreshOtherCopiesTx(tx, article, input.locale);
    await tx.update(kbArticles).set({ audience: 'public' }).where(eq(kbArticles.articleId, article.articleId));
    await writeAudit(tx, { action: 'solution.audience_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, from: article.audience, to: 'public' } });
  }
  // 5а. Возврат из архива возвращает и переводы (0057, I5c): последняя опубликованная версия каждого языка снова в
  // копии для читателей, с пометкой "устарел" (шаг 6), как после любой новой публикации оригинала.
  if (article.status === 'archived' && input.locale === article.originalLocale) await restoreTranslationCopiesTx(tx, article, input.locale, { versionId: version.versionId, title: version.title, doc });
  // 5б. Теги статьи во всех копиях для читателей (веха K0, задача 4; решение 0192): читатели видят теги публикации.
  await syncPublishedTagsTx(tx, article.articleId);
  // 6. Переводы оригинала отстают от него (FR-SOL-18, решение 9).
  if (input.locale === article.originalLocale) {
    await tx
      .update(kbArticleTranslations)
      .set({ status: 'outdated' })
      .where(and(eq(kbArticleTranslations.articleId, article.articleId), ne(kbArticleTranslations.locale, input.locale), ne(kbArticleTranslations.status, 'outdated')));
    await tx
      .update(kbPublished)
      .set({ isOutdated: true })
      .where(and(eq(kbPublished.articleId, article.articleId), ne(kbPublished.locale, input.locale)));
  }
  // 7. Журнал аудита той же транзакцией.
  await writeAudit(tx, {
    action: 'solution.published',
    objectType: 'solution',
    objectId: article.articleId,
    diff: {
      number: article.number,
      locale: input.locale,
      version: version.number,
      findingsConfirmed: review.findings.length,
      machine: version.isMachine,
      republished: republish || article.status === 'archived',
    },
  });
  // 8. Веха K2: утверждение самого публикующего, последующая проверка срочной правки.
  await afterPublishTx(tx, article, { locale: input.locale, versionId: version.versionId, mode: check.mode, followUpReviewerId: input.followUpReviewerId ?? null });
  return { status: 'published', versionNumber: version.number };
}

async function isUrgentTx(tx: Tx, versionId: string): Promise<boolean> {
  const [row] = await tx.select({ isUrgent: kbArticleVersions.isUrgent }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, versionId)).limit(1);
  return row?.isUrgent === true;
}

/**
 * Копии других языков перед тем, как статья открывается всем (решение 0218): база сверяет публичную копию со сборкой
 * из версии, где описания изображений берутся из медиатеки, поэтому копии пересобираются той же версией с ними.
 */
async function refreshOtherCopiesTx(tx: Tx, article: ArticleRow, locale: Locale): Promise<void> {
  const rows = await tx
    .select({ locale: kbPublished.locale, versionId: kbPublished.versionId, title: kbPublished.title, slug: kbPublished.slug, isMachine: kbPublished.isMachine, isOutdated: kbPublished.isOutdated })
    .from(kbPublished)
    .where(and(eq(kbPublished.articleId, article.articleId), ne(kbPublished.locale, locale)));
  for (const row of rows) {
    const [version] = await tx.select({ doc: kbArticleVersions.doc }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, row.versionId)).limit(1);
    const parsed = version ? safeParseSolutionDoc(version.doc) : null;
    if (!parsed?.success) continue;
    const original = row.locale === article.originalLocale ? null : await originalPublishedTx(tx, article);
    await saveCopyTx(tx, article, row.locale, await buildCopyTx(tx, article, { ...row, freshAlt: true }, parsed.data, original));
  }
}

/** Копии для читателей опубликованных переводов статьи, кроме языка locale: при возврате из архива. original: оригинал, опубликованный этой же транзакцией. */
async function restoreTranslationCopiesTx(tx: Tx, article: ArticleRow, locale: Locale, original: OriginalText): Promise<void> {
  const rows = await tx
    .select({
      locale: kbArticleTranslations.locale,
      slug: kbArticleTranslations.slug,
      versionId: kbArticleVersions.versionId,
      title: kbArticleVersions.title,
      doc: kbArticleVersions.doc,
      isMachine: kbArticleVersions.isMachine,
    })
    .from(kbArticleTranslations)
    .innerJoin(kbArticleVersions, eq(kbArticleVersions.versionId, kbArticleTranslations.publishedVersionId))
    .where(and(eq(kbArticleTranslations.articleId, article.articleId), ne(kbArticleTranslations.locale, locale)));
  for (const row of rows) {
    const parsed = safeParseSolutionDoc(row.doc);
    if (!parsed.success) continue;
    const copyVersion = { versionId: row.versionId, locale: row.locale, title: row.title, slug: row.slug || solutionSlug(row.title), isMachine: row.isMachine, isOutdated: true };
    await saveCopyTx(tx, article, row.locale, await buildCopyTx(tx, article, copyVersion, parsed.data, original));
  }
}

/**
 * Архив (решение 11): статья archived, копия для читателей удаляется, строки индекса уходят каскадом. Версии, черновик
 * и привязанные сигнатуры остаются; подсказка архивные решения не показывает, адрес открывает "Решение больше не
 * действует".
 */
export async function archiveTx(tx: Tx, article: ArticleRow): Promise<boolean> {
  if (article.status === 'archived') return false;
  // Дата архива снимается при любом архиве: после возврата старая дата не снимет статью снова (Б2, решение 0513).
  await tx
    .update(kbArticles)
    .set({ status: 'archived', archivedOn: sql`now()`, archiveAt: null })
    .where(eq(kbArticles.articleId, article.articleId));
  // Запланированные версии возвращаются в утверждённые: система не вернёт статью из архива по дате (Б1, решение 0513).
  const scheduled = await tx
    .select({ versionId: kbArticleVersions.versionId, locale: kbArticleVersions.locale, number: kbArticleVersions.number })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.state, 'scheduled')));
  for (const version of scheduled) {
    if (!(await transitionTx(tx, { versionId: version.versionId, from: 'scheduled', to: 'approved' }))) continue;
    await writeAudit(tx, { action: 'kb.schedule_cancelled', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, locale: version.locale, version: version.number, reason: 'archived' } });
  }
  // Версии на проверке и утверждённые возвращаются в черновик, ждущие запросы отменяются, утверждения сбрасываются:
  // "Опубликовать" на странице рецензии не вернёт статью из архива (план HDK2, Б13). Сначала версия уходит из
  // проверки, потом меняются строки рецензий (база меняет их только у версии вне проверки, находка B9).
  const pending = await tx
    .select({ versionId: kbArticleVersions.versionId, locale: kbArticleVersions.locale, number: kbArticleVersions.number, state: kbArticleVersions.state })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), inArray(kbArticleVersions.state, ['in_review', 'approved'])));
  for (const version of pending) {
    if (!(await transitionTx(tx, { versionId: version.versionId, from: version.state, to: 'draft' }))) continue;
    const cancelled = await tx
      .update(kbReviews)
      .set({ state: 'cancelled' })
      .where(and(eq(kbReviews.versionId, version.versionId), eq(kbReviews.state, 'requested')))
      .returning({ reviewId: kbReviews.reviewId });
    const reset = await tx
      .update(kbReviews)
      .set({ state: 'reset' })
      .where(and(eq(kbReviews.versionId, version.versionId), eq(kbReviews.kind, 'step'), eq(kbReviews.state, 'approved')))
      .returning({ reviewId: kbReviews.reviewId });
    await writeAudit(tx, {
      action: 'kb.review_reset',
      objectType: 'solution',
      objectId: article.articleId,
      diff: { number: article.number, locale: version.locale, version: version.number, from: version.state, cancelled: cancelled.length, reset: reset.length, reason: 'archived' },
    });
  }
  const removed = await tx.delete(kbPublished).where(eq(kbPublished.articleId, article.articleId)).returning({ locale: kbPublished.locale });
  await writeAudit(tx, {
    action: 'solution.archived',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locales: removed.map((r) => r.locale).sort() },
  });
  return true;
}

/**
 * "Текст прочитан" (решение 15): черновик от модели подтверждён сотрудником, запись в журнал той же транзакцией. У
 * перевода это "Подтвердить перевод" (веха K5, задача 2; решение 3 плана K5): журнал kb.translation_confirmed. Статус
 * языка "проверен" ставит только публикация.
 */
export async function markTextReadTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; revision: string }): Promise<{ revision: string } | 'conflict'> {
  const [row] = await tx
    .update(kbArticleVersions)
    .set({ isMachine: false })
    .where(
      and(
        eq(kbArticleVersions.versionId, input.versionId),
        eq(kbArticleVersions.articleId, article.articleId),
        eq(kbArticleVersions.locale, input.locale),
        eq(kbArticleVersions.state, 'draft'),
        eq(kbArticleVersions.isMachine, true),
        sql`${kbArticleVersions.modifiedOn} = ${input.revision}::timestamptz`,
      ),
    )
    .returning({ number: kbArticleVersions.number, revision: sql<string>`${kbArticleVersions.modifiedOn}::text` });
  if (!row) return 'conflict';
  await writeAudit(tx, {
    action: input.locale === article.originalLocale ? 'solution.text_read' : 'kb.translation_confirmed',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: row.number },
  });
  return { revision: row.revision };
}

/**
 * Была ли статья открыта клиентам (аудитория clients или public, веха K3, задача А2) и снята в архив: для страницы
 * "Решение больше не действует" кабинета. Читает система.
 */
export async function wasArchivedForClientsTx(tx: Tx, number: number): Promise<boolean> {
  const [row] = await tx
    .select({ articleId: kbArticles.articleId })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.number, number),
        eq(kbArticles.status, 'archived'),
        sql`${kbArticles.audience} in ('public', 'clients')`,
        sql`exists (select 1 from hdk_article_versions v where v.article_id = ${kbArticles.articleId} and v.state in ('published', 'superseded'))`,
      ),
    )
    .limit(1);
  return Boolean(row);
}
