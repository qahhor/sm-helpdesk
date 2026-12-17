import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { safeParseSolutionDoc } from '../doc-schema';
import { kbArticleVersions } from '../schema';
import { type ArticleRow, insertDraftTx, lockArticleTx, versionByIdTx } from './editor';
import { untrustedTextHash } from './untrusted';
import { publishTx, type PublishOutcome } from './publish';
import { followUpReviewerOkTx } from './publish-modes';

// Модуль hdk, слой core: откат к прежней версии (веха K1, задача 2; KB-02, ТЗ 18.7 строка 4338; решение 13 плана K1).
// Новая версия с текстом выбранной и её публикация одним действием по общему пути publishTx: проверки готовности те же,
// история не переписывается. Право: уровень 4 в пространстве статьи (слой api и политики публикации K0). Откат это
// срочная правка с последующей проверкой второму сотруднику (18.7, строка 4338; находка B5, решение 0216).

/** Откат не прошёл публикацию: транзакция откатывается целиком, новая версия не остаётся черновиком. */
export class RollbackAborted extends Error {
  // reviewer: второй сотрудник последующей проверки не подходит (сам публикующий или ниже уровня рецензента).
  constructor(readonly outcome: Exclude<PublishOutcome, { status: 'published' }> | { status: 'has_draft' } | { status: 'current' } | { status: 'reviewer' }) {
    super(`hdk: откат не выполнен (${outcome.status})`);
    this.name = 'RollbackAborted';
  }
}

/** followUpReviewerId: второй сотрудник последующей проверки (уровень рецензента, не сам публикующий); userId: публикующий. */
export type RollbackInput = { locale: Locale; versionId: string; allowedDomains: readonly string[]; followUpReviewerId: string; userId: string };

/**
 * Откат языка статьи к версии versionId. Черновик этого языка уже есть: отказ has_draft (правку коллеги откат не
 * затирает). Выбрана действующая версия или черновик: отказ current. Журнал solution.rolled_back той же транзакцией
 * рядом с solution.published.
 */
export async function rollbackTx(tx: Tx, article: ArticleRow, input: RollbackInput): Promise<{ versionNumber: number }> {
  await lockArticleTx(tx, article.articleId);
  const source = await versionByIdTx(tx, article.articleId, input.locale, input.versionId);
  if (!source) throw new RollbackAborted({ status: 'not_found' });
  if (source.state !== 'superseded') throw new RollbackAborted({ status: 'current' });
  const [draft] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    // Рабочая версия языка (черновик, на проверке, утверждённая, веха K2): откат её не затирает.
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale), inArray(kbArticleVersions.state, ['draft', 'in_review', 'approved'])))
    .limit(1);
  if (draft) throw new RollbackAborted({ status: 'has_draft' });
  if (!(await followUpReviewerOkTx(tx, article, input))) throw new RollbackAborted({ status: 'reviewer' });
  const [current] = await tx
    .select({ number: kbArticleVersions.number })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  const parsed = safeParseSolutionDoc(source.doc);
  if (!parsed.success) throw new RollbackAborted({ status: 'not_found' });
  const created = await insertDraftTx(tx, article.articleId, input.locale, {
    title: source.title,
    doc: parsed.data,
    isMachine: source.isMachine,
    sourceVersionId: source.sourceVersionId,
    summary: source.summary,
    productVersion: source.productVersion,
  });
  // Откат это срочная правка (ТЗ 18.7, строка 4338; веха K2): черновик помечается срочным, и правило пространства
  // пускает его сразу в опубликованные (app.kb_direct_publish), в том числе в Справке с двумя шагами. Последующая
  // проверка второму сотруднику ставится той же публикацией (afterPublishTx). Вставка черновика срочным запрещена
  // (insert_guard K2): пометка отдельной правкой черновика.
  await tx.update(kbArticleVersions).set({ isUrgent: true }).where(eq(kbArticleVersions.versionId, created.versionId));
  const urgent = (await versionByIdTx(tx, article.articleId, input.locale, created.versionId))!;
  // Откат это решение публикующего о тексте, который уже был опубликован: находки подтверждены его действием. Отметки
  // недоверенного текста версии-источника переходят, если текст тот же (решение из обращения с телефоном или почтой
  // иначе не откатить; план HDK2, Б15).
  const carried = source.untrustedConfirmed && source.untrustedConfirmed.textHash === untrustedTextHash({ title: source.title, doc: parsed.data }) ? source.untrustedConfirmed.fingerprints : null;
  const outcome = await publishTx(tx, article, {
    locale: input.locale,
    versionId: created.versionId,
    revision: urgent.revision,
    confirmFindings: true,
    allowedDomains: input.allowedDomains,
    followUpReviewerId: input.followUpReviewerId,
    ...(carried ? { untrustedConfirmed: carried } : {}),
  });
  if (outcome.status !== 'published') throw new RollbackAborted(outcome);
  await writeAudit(tx, {
    action: 'solution.rolled_back',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, from: current?.number ?? null, to: source.number, version: outcome.versionNumber },
  });
  return { versionNumber: outcome.versionNumber };
}
