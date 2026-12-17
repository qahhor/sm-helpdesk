import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { qualityFailureState, type QualityRunOutcome, qualitySourceRedaction, requestQualityCheck } from '@/modules/hda/api/kb-quality';
import { articleByIdTx } from '../core/translations';
import { glossaryPairTx } from '../core/glossary';
import { aiAuthoringEnabled } from './ai-authoring';
import { docHashOf, finishReportTx, reportByIdTx, sourceTicketsTx, versionTextTx, writeReadyReportTx } from '../core/quality';
import type { GlossaryTerm } from '../glossary-match';
import { PRODUCT_VERSION_PATTERN } from '../pref';
import { buildQualityBlocks, checkQualityFindings, glossaryFindings, qualityBlocksOf } from '../quality-plan';
import { jobInputOrNull } from './job-input';

// Модуль hdk, слой api: задача kb.quality фонового процесса (веха K5, поток В, задача 9; решения 11-13, 16 плана K5,
// решение 0242). Узкий файл: его тянет фоновый процесс, страниц и Next.js в нём нет. Задача выполняется, только если
// отчёт ждёт (pending): повтор после итога ничего не меняет и модель не вызывает. Сбой модели бросается дальше, и
// pg-boss повторяет задачу; итог failed или unavailable ставится только после последней попытки. Так же любой сбой
// после ответа модели (глоссарий, запись отчёта) после последней попытки ставит failed (решение 0244, I2).
//
// В модель уходит только вход assembleQualityData модуля hda (вид, язык, версия статьи и текущая версия Smartup,
// заголовок, "Коротко", до 60 блоков текста). Замечания "термин" находит код по глоссарию: термины в модель не уходят.

/** Попытка задачи pg-boss: номер повтора и предел повторов очереди. Без них попытка считается последней. */
export type JobAttempt = { retryCount: number; retryLimit: number };
const LAST_ATTEMPT: JobAttempt = { retryCount: 0, retryLimit: 0 };
const isLastAttempt = (attempt: JobAttempt) => attempt.retryCount >= attempt.retryLimit;

/**
 * Откуда задача берёт термины глоссария: по умолчанию глоссарий статей (таблица hdk_glossary_terms потока Б) от имени
 * системы, термины языка версии без пояснений (glossaryPairTx с одним языком). Тесты могут подставить свой список.
 */
export type QualityDeps = { glossary: (system: SystemActor, locale: Locale) => Promise<readonly GlossaryTerm[]> };
const ARTICLE_GLOSSARY: QualityDeps = { glossary: (system, locale) => withActor(system, (tx) => glossaryPairTx(tx, locale, locale)) };

const qualityJob = z.strictObject({ versionId: z.uuid(), reportId: z.uuid() });

/**
 * Текущая версия Smartup (решение 19, до релизов K6): настройка kb.current_product_version потока Г, значение отдаёт
 * функция базы app.kb_current_product_version() (миграция 0235); неверное значение: пусто.
 */
async function currentProductVersion(system: SystemActor): Promise<string | null> {
  const rows = await withActor(system, (tx) => tx.execute<{ v: string | null }>(sql`select app.kb_current_product_version() as v`));
  const value = rows.rows[0]?.v ?? null;
  return value !== null && PRODUCT_VERSION_PATTERN.test(value) ? value : null;
}

/** kb.quality: проверка версии статьи моделью и запись отчёта с замечаниями к блокам. */
export async function runQualityJob(system: SystemActor, data: unknown, attempt: JobAttempt = LAST_ATTEMPT, deps: QualityDeps = ARTICLE_GLOSSARY): Promise<void> {
  const job = jobInputOrNull(qualityJob, data, 'kb.quality');
  if (!job) return;
  const { versionId, reportId } = job;
  const source = await withActor(system, async (tx) => {
    const report = await reportByIdTx(tx, reportId);
    if (!report || report.state !== 'pending' || report.versionId !== versionId) return null;
    const version = await versionTextTx(tx, versionId);
    const article = version ? await articleByIdTx(tx, version.articleId) : null;
    if (!version || !article) return null;
    // Решение 16 по версии (решение 0244, B-M4): источники сверяются у любого неопубликованного текста.
    const sources = version.state === 'published' ? [] : await sourceTicketsTx(tx, article.articleId);
    return { report, version, article, sources };
  });
  if (!source) return;
  const { report, version, article } = source;
  const finish = (state: 'failed' | 'unavailable' | 'limited' | 'refused'): Promise<void> => withActor(system, (tx) => finishReportTx(tx, reportId, state));
  try {
    if (!(await aiAuthoringEnabled())) return await finish('refused');
    // Решение 16 ещё раз перед вызовом (AI-обработку организации могли выключить, пока задача ждала) и вырезание
    // названия, ИНН и имён из текста неопубликованной статьи с обращениями-источниками (решение 0244, C1).
    const sourceCheck = await qualitySourceRedaction(system, source.sources);
    if (sourceCheck.status === 'refused') return await finish('refused');
    const shown = buildQualityBlocks(version);
    const currentVersion = await currentProductVersion(system);
    const outcome = await requestQualityCheck(system, { articleId: article.articleId, type: article.type, locale: version.locale, productVersion: version.productVersion, currentVersion, blocks: shown, redaction: sourceCheck.redaction });
    if (outcome.status !== 'ok') return await finish(outcome.status);
    await writeReport(system, { report, version, shown, outcome, deps });
  } catch (error) {
    // Любой сбой хвоста задачи (модель, настройки, глоссарий, запись отчёта): после последней попытки итог failed или
    // unavailable, иначе ждущий отчёт держал бы проверку версии (решение 0244, I2). До неё pg-boss повторит задачу.
    if (isLastAttempt(attempt)) await finish(qualityFailureState(error));
    throw error;
  }
}

type Version = NonNullable<Awaited<ReturnType<typeof versionTextTx>>>;

/** Замечания модели и кода и готовый отчёт одной транзакцией. */
async function writeReport(
  system: SystemActor,
  input: { report: { reportId: string; articleId: string }; version: Version; shown: ReturnType<typeof buildQualityBlocks>; outcome: Extract<QualityRunOutcome, { status: 'ok' }>; deps: QualityDeps },
): Promise<void> {
  const { report, version, shown, outcome, deps } = input;
  const checked = checkQualityFindings(outcome.value, shown);
  const terms = await deps.glossary(system, version.locale);
  const code = glossaryFindings({ blocks: qualityBlocksOf(version), doc: version.doc, title: version.title, summary: version.summary, locale: version.locale, terms });
  // Замечания по порядку блоков документа: сначала модели, затем кода у того же блока.
  const order = new Map(qualityBlocksOf(version).map((block, index) => [block.id, index]));
  const findings = [...checked.findings, ...code]
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => (order.get(a.finding.blockId) ?? 0) - (order.get(b.finding.blockId) ?? 0) || a.index - b.index)
    .map((item) => item.finding);
  await withActor(system, (tx) =>
    writeReadyReportTx(tx, report, {
      aiRunId: outcome.runId,
      model: outcome.model,
      docHash: docHashOf(version),
      shown: shown.map((block) => ({ id: block.id, hash: block.hash })),
      dropped: checked.dropped,
      findings,
    }),
  );
  if (checked.dropped > 0) logEvent('warn', 'kb.quality_dropped', { reportId: report.reportId, dropped: checked.dropped });
}
