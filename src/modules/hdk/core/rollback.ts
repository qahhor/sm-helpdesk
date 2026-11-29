import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { safeParseSolutionDoc } from '../doc-schema';
import { kbArticleVersions } from '../schema';
import { type ArticleRow, insertDraftTx, lockArticleTx, versionByIdTx } from './editor';
import { publishTx, type PublishOutcome } from './publish';

// Модуль hdk, слой core: откат к прежней версии (веха K1, задача 2; KB-02, ТЗ 18.7 строка 4338; решение 13 плана K1).
// Новая версия с текстом выбранной и её публикация одним действием по общему пути publishTx: проверки готовности те же,
// история не переписывается. Право: уровень 4 в пространстве статьи (слой api и политики публикации K0). Пометку
// срочной правки и задачу последующей проверки добавит K2 (18.7, строка 4338).

/** Откат не прошёл публикацию: транзакция откатывается целиком, новая версия не остаётся черновиком. */
export class RollbackAborted extends Error {
  constructor(readonly outcome: Exclude<PublishOutcome, { status: 'published' }> | { status: 'has_draft' } | { status: 'current' }) {
    super(`hdk: откат не выполнен (${outcome.status})`);
    this.name = 'RollbackAborted';
  }
}

export type RollbackInput = { locale: Locale; versionId: string; allowedDomains: readonly string[] };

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
  // пускает его сразу в опубликованные (app.kb_direct_publish), в том числе в Справке с двумя шагами. Задачу
  // последующей проверки срочной правки ставит K2. Вставка черновика срочным запрещена (insert_guard K2): пометка
  // отдельной правкой черновика.
  await tx.update(kbArticleVersions).set({ isUrgent: true }).where(eq(kbArticleVersions.versionId, created.versionId));
  const urgent = (await versionByIdTx(tx, article.articleId, input.locale, created.versionId))!;
  // Откат это решение публикующего о тексте, который уже был опубликован: находки подтверждены его действием.
  const outcome = await publishTx(tx, article, { locale: input.locale, versionId: created.versionId, revision: urgent.revision, confirmFindings: true, allowedDomains: input.allowedDomains });
  if (outcome.status !== 'published') throw new RollbackAborted(outcome);
  await writeAudit(tx, {
    action: 'solution.rolled_back',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, from: current?.number ?? null, to: source.number, version: outcome.versionNumber },
  });
  return { versionNumber: outcome.versionNumber };
}
