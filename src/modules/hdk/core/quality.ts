import 'server-only';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import type { QualityFindingState, QualityReportState } from '../pref';
import { type CheckedFinding, type QualityBlock, qualityBlocksOf, qualityNodeHash, suggestionAllowed } from '../quality-plan';
import { kbArticleSources, kbArticleTranslations, kbArticleVersions, kbQualityFindings, kbQualityReports, type QualityShownBlock } from '../schema';

// Модуль hdk, слой core: отчёты и замечания проверки качества Claude (веха K5, поток В, задача 9; миграции 0230, 0231;
// решения 11-16 плана K5, решение 0242). Операции внутри withActor: права держат политики и триггеры базы, вид
// отчёта ("stale", скрытые замечания, можно ли применить) считается при чтении по текущему тексту версии.

export type QualityReportRow = typeof kbQualityReports.$inferSelect;
export type QualityFindingRow = typeof kbQualityFindings.$inferSelect;

/** Замечание на экране: состояние stale считается по хешу блока сейчас; canApply: "Применить" доступно. */
export type QualityFindingView = {
  findingId: string;
  blockId: string;
  blockHash: string;
  kind: QualityFindingRow['kind'];
  source: QualityFindingRow['source'];
  text: string;
  suggestion: string | null;
  status: QualityFindingState;
  canApply: boolean;
};

/** Отчёт на экране: последний отчёт версии, замечания по порядку блоков, открытых (не изменённых) сколько. */
export type QualityReportView = {
  reportId: string;
  versionId: string;
  state: QualityReportState;
  droppedCount: number;
  createdOn: Date;
  finishedOn: Date | null;
  findings: QualityFindingView[];
  openCount: number;
  /** Может ли актор принимать и отклонять (уровень 2 в пространстве статьи). */
  canResolve: boolean;
};

/** Текст версии для блоков проверки: заголовок, "Коротко", документ (неверный документ: пустой). */
export type VersionText = { title: string; summary: string; doc: SolutionDoc };

export const docOf = (value: unknown): SolutionDoc => {
  const parsed = safeParseSolutionDoc(value);
  return parsed.success ? parsed.data : { version: 1, blocks: [] };
};

/** Хеш текста версии целиком: заголовок, "Коротко" и документ. */
export const docHashOf = (text: VersionText) => qualityNodeHash({ title: text.title, summary: text.summary, doc: text.doc });

/**
 * Ждущий отчёт версии старше minutes минут считается брошенным (решение 0244, I2: задача потеряна, срок попытки истёк,
 * процесс перезапущен): система ставит ему failed. Ответ: был ли такой отчёт.
 */
export async function abandonStalePendingTx(tx: Tx, versionId: string, minutes: number): Promise<boolean> {
  const rows = await tx
    .update(kbQualityReports)
    .set({ state: 'failed', finishedOn: sql`now()` })
    .where(and(eq(kbQualityReports.versionId, versionId), eq(kbQualityReports.state, 'pending'), sql`${kbQualityReports.createdOn} < now() - make_interval(mins => ${minutes})`))
    .returning({ reportId: kbQualityReports.reportId });
  return rows.length > 0;
}

export async function pendingReportIdTx(tx: Tx, versionId: string): Promise<string | null> {
  const [row] = await tx
    .select({ reportId: kbQualityReports.reportId })
    .from(kbQualityReports)
    .where(and(eq(kbQualityReports.versionId, versionId), eq(kbQualityReports.state, 'pending')))
    .limit(1);
  return row?.reportId ?? null;
}

/** Запрос проверки: ждущий отчёт от имени сотрудника (политика вставки: уровень 2). */
export async function insertReportTx(tx: Tx, input: { articleId: string; versionId: string; locale: Locale }): Promise<string> {
  const [row] = await tx.insert(kbQualityReports).values(input).returning({ reportId: kbQualityReports.reportId });
  return row!.reportId;
}

export async function latestReportTx(tx: Tx, versionId: string): Promise<QualityReportRow | null> {
  const [row] = await tx.select().from(kbQualityReports).where(eq(kbQualityReports.versionId, versionId)).orderBy(desc(kbQualityReports.createdOn), desc(kbQualityReports.reportId)).limit(1);
  return row ?? null;
}

export async function reportByIdTx(tx: Tx, reportId: string): Promise<QualityReportRow | null> {
  const [row] = await tx.select().from(kbQualityReports).where(eq(kbQualityReports.reportId, reportId)).limit(1);
  return row ?? null;
}

export async function findingsTx(tx: Tx, reportId: string): Promise<QualityFindingRow[]> {
  return tx.select().from(kbQualityFindings).where(eq(kbQualityFindings.reportId, reportId)).orderBy(asc(kbQualityFindings.orderNo));
}

/** Итог без модели в отчёте: failed, unavailable, limited, refused. */
export async function finishReportTx(tx: Tx, reportId: string, state: Exclude<QualityReportState, 'pending' | 'ready'>): Promise<void> {
  await tx.update(kbQualityReports).set({ state, finishedOn: sql`now()` }).where(and(eq(kbQualityReports.reportId, reportId), eq(kbQualityReports.state, 'pending')));
}

/** Готовый отчёт и его замечания одной транзакцией (система). */
export async function writeReadyReportTx(
  tx: Tx,
  report: { reportId: string; articleId: string },
  result: { aiRunId: string; model: string; docHash: string; shown: QualityShownBlock[]; dropped: number; findings: readonly CheckedFinding[] },
): Promise<void> {
  const updated = await tx
    .update(kbQualityReports)
    .set({ state: 'ready', aiRunId: result.aiRunId, model: result.model.slice(0, 100), docHash: result.docHash, shown: result.shown, droppedCount: result.dropped, finishedOn: sql`now()` })
    .where(and(eq(kbQualityReports.reportId, report.reportId), eq(kbQualityReports.state, 'pending')))
    .returning({ reportId: kbQualityReports.reportId });
  if (updated.length === 0 || result.findings.length === 0) return;
  await tx.insert(kbQualityFindings).values(
    result.findings.map((finding, orderNo) => ({
      reportId: report.reportId,
      articleId: report.articleId,
      blockId: finding.blockId,
      blockHash: finding.blockHash,
      source: finding.source,
      kind: finding.kind,
      text: finding.text,
      suggestion: finding.suggestion,
      orderNo,
    })),
  );
}

export async function findingByIdTx(tx: Tx, findingId: string): Promise<QualityFindingRow | null> {
  const [row] = await tx.select().from(kbQualityFindings).where(eq(kbQualityFindings.findingId, findingId)).limit(1);
  return row ?? null;
}

/** Решение сотрудника: состояние и решивший; время ставит база, права и переход проверяет триггер. */
export async function resolveFindingTx(tx: Tx, findingId: string, status: 'applied' | 'rejected', userId: string): Promise<boolean> {
  const rows = await tx
    .update(kbQualityFindings)
    .set({ status, resolvedBy: userId })
    .where(and(eq(kbQualityFindings.findingId, findingId), sql`${kbQualityFindings.status} in ('open', 'stale')`))
    .returning({ findingId: kbQualityFindings.findingId });
  return rows.length > 0;
}

/** Организации обращений-источников статьи (решение 16: AI-обработка каждой проверяется до вызова модели). */
export async function sourceOrgIdsTx(tx: Tx, articleId: string): Promise<string[]> {
  const rows = await tx.selectDistinct({ orgId: kbArticleSources.orgId }).from(kbArticleSources).where(eq(kbArticleSources.articleId, articleId));
  return rows.map((row) => row.orgId);
}

/** Обращения-источники статьи с организацией (C1: из обращения берутся имена людей для вырезания). */
export async function sourceTicketsTx(tx: Tx, articleId: string): Promise<{ orgId: string; ticketId: string }[]> {
  return tx.selectDistinct({ orgId: kbArticleSources.orgId, ticketId: kbArticleSources.ticketId }).from(kbArticleSources).where(eq(kbArticleSources.articleId, articleId));
}

/** Была ли у статьи публикация на каком-нибудь языке (опубликованный текст прошёл проверку FR-SOL-04). */
export async function everPublishedTx(tx: Tx, articleId: string): Promise<boolean> {
  const [row] = await tx
    .select({ one: sql<number>`1` })
    .from(kbArticleTranslations)
    .where(and(eq(kbArticleTranslations.articleId, articleId), sql`${kbArticleTranslations.publishedVersionId} is not null`))
    .limit(1);
  return Boolean(row);
}

/** Версия статьи для задачи: язык, состояние и текст. */
export async function versionTextTx(tx: Tx, versionId: string): Promise<({ articleId: string; locale: Locale; state: string; productVersion: string | null } & VersionText) | null> {
  const [row] = await tx
    .select({
      articleId: kbArticleVersions.articleId,
      locale: kbArticleVersions.locale,
      state: kbArticleVersions.state,
      title: kbArticleVersions.title,
      summary: kbArticleVersions.summary,
      doc: kbArticleVersions.doc,
      productVersion: kbArticleVersions.productVersion,
    })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, versionId))
    .limit(1);
  return row ? { ...row, doc: docOf(row.doc) } : null;
}

/**
 * Вид отчёта по текущему тексту версии (решение 13): замечание к блоку, которого больше нет, скрыто; открытое
 * замечание к блоку с другим хешем stale; "Применить" только у открытого замечания с предложением к применимому блоку
 * черновика, если предложение проходит проверку кода (решение 14) и актор может решать.
 */
export function reportView(report: QualityReportRow, findings: readonly QualityFindingRow[], current: VersionText & { draft: boolean }, canResolve: boolean): QualityReportView {
  const blocks = qualityBlocksOf(current);
  const byId = new Map<string, { block: QualityBlock; index: number }>(blocks.map((block, index) => [block.id, { block, index }]));
  const shown = findings
    .filter((finding) => byId.has(finding.blockId))
    .map((finding) => {
      const { block, index } = byId.get(finding.blockId)!;
      const changed = block.hash !== finding.blockHash;
      const status: QualityFindingState = (finding.status === 'open' || finding.status === 'stale') && changed ? 'stale' : finding.status === 'stale' && !changed ? 'open' : finding.status;
      const canApply = canResolve && current.draft && status === 'open' && finding.suggestion !== null && suggestionAllowed(block, finding.suggestion);
      return {
        index,
        view: { findingId: finding.findingId, blockId: finding.blockId, blockHash: finding.blockHash, kind: finding.kind, source: finding.source, text: finding.text, suggestion: finding.suggestion, status, canApply },
      };
    })
    .sort((a, b) => a.index - b.index)
    .map((item) => item.view);
  return {
    reportId: report.reportId,
    versionId: report.versionId,
    state: report.state,
    droppedCount: report.droppedCount,
    createdOn: report.createdOn,
    finishedOn: report.finishedOn,
    findings: shown,
    openCount: shown.filter((finding) => finding.status === 'open').length,
    canResolve,
  };
}

/**
 * Пункт готовности "проверка качества" (решение 15): у версии с этим текстом последний отчёт готов и в нём нет
 * открытых замечаний к неизменённым блокам. Версия находится по тексту (пункт получает заголовок и документ, а не
 * идентификатор версии): текст проверяется сразу после сохранения или публикации из той же строки.
 */
export async function qualityReadinessTx(tx: Tx, input: { articleId: string; title: string; summary: string; doc: SolutionDoc }): Promise<boolean> {
  const [version] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, input.articleId), eq(kbArticleVersions.title, input.title), sql`${kbArticleVersions.doc} = ${JSON.stringify(input.doc)}::jsonb`))
    .orderBy(desc(kbArticleVersions.modifiedOn))
    .limit(1);
  if (!version) return false;
  const report = await latestReportTx(tx, version.versionId);
  if (!report || report.state !== 'ready') return false;
  const view = reportView(report, await findingsTx(tx, report.reportId), { title: input.title, summary: input.summary, doc: input.doc, draft: false }, false);
  return view.openCount === 0;
}
