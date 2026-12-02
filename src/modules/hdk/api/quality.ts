import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, enqueue, peekRateLimit, rateKey, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { orgAiProfile } from '@/modules/hdu/api/orgs';
import { articleByNumberTx, type ArticleRow, versionByIdTx } from '../core/editor';
import {
  abandonStalePendingTx,
  docOf,
  findingByIdTx,
  findingsTx,
  finishReportTx,
  insertReportTx,
  latestReportTx,
  pendingReportIdTx,
  reportByIdTx,
  type QualityReportView,
  reportView,
  resolveFindingTx,
  sourceOrgIdsTx,
} from '../core/quality';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import { aiAuthoringEnabled } from './ai-authoring';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, REVISION_MAX } from '../pref';
import { appliedBlockHash, QUALITY_HOURLY_RULE, QUALITY_PENDING_STALE_MIN, qualityBlocksOf, suggestionAllowed } from '../quality-plan';

// Модуль hdk, слой api: проверка качества Claude (веха K5, поток В, задача 9; KB-10, SK1 шаг 3; критерий 18.14
// "Замечания AI привязаны к блокам"; решения 11-16 плана K5, решение 0242). Только сотрудник. Запускает автор (уровень
// 2 в пространстве статьи): ждущий отчёт и задача kb.quality, модель вызывает только фоновый процесс (решение 0050).
// Читает отчёт уровень 1. Принимает или отклоняет замечание только человек с уровнем 2; решение и журнал аудита одной
// транзакцией. "Применить" отдаёт новый текст блока: вставляет его редактор, сохраняет обычное автосохранение.

export type { QualityFindingView, QualityReportView } from '../core/quality';

/** Брошенный ждущий отчёт и итог отчёта, задачу которого не удалось поставить, закрывает система (решение 0244, I2). */
const SYSTEM: SystemActor = { type: 'system', job: 'kb.quality' };

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Только сотрудник; отказ базы (политика или триггер) это "нет прав", гонка за ждущий отчёт это конфликт. */
async function run<T>(ctx: StaffContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  try {
    return await withActor(ctx.actor, fn);
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    if (pgCode(error) === '23505') throw new HdkError('conflict');
    throw error;
  }
}

/** Статья по номеру и уровень актора в её пространстве не ниже need. Невидимая статья не существует. */
async function articleAt(tx: Tx, number: number, need: number): Promise<{ article: ArticleRow; level: number }> {
  const article = await articleByNumberTx(tx, number);
  if (!article) throw new HdkError('not_found');
  const level = await levelTx(tx, article.spaceId);
  if (level < need) throw new HdkError(level < KB_LEVELS.reader ? 'not_found' : 'forbidden');
  return { article, level };
}

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const locale = z.enum(LOCALES);
const requestInput = z.strictObject({ number, locale, versionId: z.uuid(), revision: z.string().min(1).max(REVISION_MAX) });
const reportInput = z.strictObject({ number, locale, versionId: z.uuid() });
const resolveInput = z.strictObject({ findingId: z.uuid(), decision: z.enum(['prepare', 'applied', 'rejected']), blockHash: z.string().regex(/^[0-9a-f]{14}$/) });

/**
 * Решение 16: неопубликованный текст статьи, у которой в источниках обращение организации с выключенной AI-обработкой,
 * в модель не уходит (14.3 "никогда не уходит"). Опубликованная версия уже прошла проверку FR-SOL-04.
 */
async function sourcesAllowAi(actor: Parameters<typeof orgAiProfile>[0], orgIds: readonly string[]): Promise<boolean> {
  for (const orgId of orgIds) if ((await orgAiProfile(actor, { orgId, userIds: [] }))?.isAiEnabled !== true) return false;
  return true;
}

export type QualityRequestResult = { reportId: string } | { status: 'limited' | 'refused' | 'pending' };

/**
 * "Проверить с Claude" (решения 11 и 16): автор (уровень 2), версия языка статьи с той версией строки, которую видит
 * автор (иначе conflict: проверялся бы другой текст). Выключенная настройка или источник без AI-обработки: refused,
 * модель не вызывается. Ждущая проверка версии уже есть: pending; ждущая дольше QUALITY_PENDING_STALE_MIN минут
 * брошена, ей ставится failed и запускается новая (решение 0244, I2). Больше 10 проверок в час у сотрудника: limited.
 * Попытка предела тратится только запуском (0242, п. 6; решение 0244, M9): сначала проверка предела без учёта, затем
 * ждущий отчёт (второй запрос той же версии получает pending и попытку не тратит), затем учёт попытки.
 */
export async function requestQuality(ctx: StaffContext, input: unknown): Promise<QualityRequestResult> {
  const data = parse(requestInput, input);
  const target = await run(ctx, async (tx) => {
    const { article } = await articleAt(tx, data.number, KB_LEVELS.author);
    const version = await versionByIdTx(tx, article.articleId, data.locale, data.versionId);
    if (!version) throw new HdkError('not_found');
    if (version.revision !== data.revision) throw new HdkError('conflict');
    // Решение 16 по версии, а не по статье (решение 0244, B-M4): опубликованный текст прошёл FR-SOL-04, любой другой
    // (и черновик опубликованной статьи, куда автор мог перенести текст нового обращения-источника) сверяется.
    const orgIds = version.state === 'published' ? [] : await sourceOrgIdsTx(tx, article.articleId);
    return { article, orgIds, pending: await pendingReportIdTx(tx, data.versionId) };
  });
  if (!(await aiAuthoringEnabled()) || !(await sourcesAllowAi(ctx.actor, target.orgIds))) return { status: 'refused' };
  if (target.pending && !(await withActor(SYSTEM, (tx) => abandonStalePendingTx(tx, data.versionId, QUALITY_PENDING_STALE_MIN)))) return { status: 'pending' };
  const key = rateKey('kb-quality:user', ctx.actor.userId);
  if (!(await peekRateLimit(key, QUALITY_HOURLY_RULE)).allowed) return { status: 'limited' };
  let reportId: string;
  try {
    reportId = await run(ctx, (tx) => insertReportTx(tx, { articleId: target.article.articleId, versionId: data.versionId, locale: data.locale }));
  } catch (error) {
    // Второй запрос той же версии успел раньше: одна ждущая проверка (индекс hdk_quality_reports_u1).
    if (error instanceof HdkError && error.code === 'conflict') return { status: 'pending' };
    throw error;
  }
  // Предел закрылся между проверкой и учётом (одновременные запросы разных версий): отчёт закрывается итогом limited.
  if (!(await consumeRateLimit(key, QUALITY_HOURLY_RULE)).allowed) {
    await withActor(SYSTEM, (tx) => finishReportTx(tx, reportId, 'limited'));
    return { status: 'limited' };
  }
  // Ошибку постановки enqueue пишет в журнал и не бросает: ждущий отчёт без задачи освобождает правило брошенного отчёта.
  await enqueue('kb.quality', { versionId: data.versionId, reportId });
  return { reportId };
}

/** Последний отчёт версии для панели "Замечания AI" (уровень 1). Отчёта нет: null. */
export async function qualityReport(ctx: StaffContext, input: unknown): Promise<QualityReportView | null> {
  const data = parse(reportInput, input);
  return run(ctx, async (tx) => {
    const { article, level } = await articleAt(tx, data.number, KB_LEVELS.reader);
    const version = await versionByIdTx(tx, article.articleId, data.locale, data.versionId);
    if (!version) throw new HdkError('not_found');
    const report = await latestReportTx(tx, data.versionId);
    if (!report) return null;
    const text = { title: version.title, summary: version.summary, doc: docOf(version.doc), draft: version.state === 'draft' };
    return reportView(report, await findingsTx(tx, report.reportId), text, level >= KB_LEVELS.author);
  });
}

/**
 * Решение автора по замечанию (решение 14) в два шага для "Применить" (решение 0244, U-I1):
 * - prepare: блок тот же, что видела модель, и в редакторе (blockHash), и в сохранённом черновике, предложение проходит
 *   проверку кода; ответ: новый текст блока. Ничего не записывается: вставку может не дать редактор (блок изменён за
 *   время запроса, редактор стал только для чтения), и тогда решения нет;
 * - applied: редактор вставил текст; blockHash это хеш блока в редакторе после вставки (иначе conflict), сохранённый
 *   блок прежний или уже с вставленным текстом (автосохранение успело). Состояние и журнал одной транзакцией.
 * Отклонить можно и замечание к изменённому блоку. Блок изменён иначе: conflict.
 */
export async function resolveFinding(ctx: StaffContext, input: unknown): Promise<{ status: 'prepared'; text: string } | { status: 'applied' } | { status: 'rejected' }> {
  const data = parse(resolveInput, input);
  return run(ctx, async (tx) => {
    const finding = await findingByIdTx(tx, data.findingId);
    if (!finding) throw new HdkError('not_found');
    const report = await reportByIdTx(tx, finding.reportId);
    if (!report) throw new HdkError('not_found');
    const { article, level } = await articleAtId(tx, finding.articleId);
    if (level < KB_LEVELS.author) throw new HdkError('forbidden');
    if (finding.status !== 'open' && finding.status !== 'stale') throw new HdkError('conflict');
    const version = await versionByIdTx(tx, article.articleId, report.locale, report.versionId, { lock: data.decision !== 'prepare' });
    if (!version) throw new HdkError('not_found');
    const doc = docOf(version.doc);
    const block = qualityBlocksOf({ title: version.title, summary: version.summary, doc }).find((item) => item.id === finding.blockId);
    // Блок удалён: замечание скрыто, решать нечего.
    if (!block) throw new HdkError('not_found');
    if (data.decision !== 'rejected') {
      if (finding.status !== 'open' || version.state !== 'draft') throw new HdkError('conflict');
      if (finding.suggestion === null) throw new HdkError('invalid_input');
      const text = finding.suggestion.trim();
      const inserted = appliedBlockHash(doc, finding.blockId, text);
      if (data.decision === 'prepare') {
        if (block.hash !== finding.blockHash || data.blockHash !== finding.blockHash) throw new HdkError('conflict');
        if (!suggestionAllowed(block, finding.suggestion)) throw new HdkError('invalid_input');
        return { status: 'prepared' as const, text };
      }
      if (inserted === null || data.blockHash !== inserted || (block.hash !== finding.blockHash && block.hash !== inserted)) throw new HdkError('conflict');
    }
    const decision = data.decision === 'rejected' ? 'rejected' : 'applied';
    if (!(await resolveFindingTx(tx, finding.findingId, decision, ctx.actor.userId))) throw new HdkError('conflict');
    await writeAudit(tx, {
      action: 'kb.quality_finding_resolved',
      objectType: 'article',
      objectId: article.articleId,
      diff: { number: article.number, locale: report.locale, findingId: finding.findingId, decision, kind: finding.kind, source: finding.source, blockId: finding.blockId },
    });
    return { status: decision };
  });
}

/** Статья по идентификатору (видимая актору) и его уровень в её пространстве. */
async function articleAtId(tx: Tx, articleId: string): Promise<{ article: { articleId: string; number: number }; level: number }> {
  const rows = await tx.execute<{ article_id: string; number: number; level: number | null }>(
    sql`select a.article_id, a.number, app.kb_level(a.space_id) as level from hdk_articles a where a.article_id = ${articleId}::uuid`,
  );
  const row = rows.rows[0];
  if (!row) throw new HdkError('not_found');
  return { article: { articleId: row.article_id, number: Number(row.number) }, level: Number(row.level ?? 0) };
}
