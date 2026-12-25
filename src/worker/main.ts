import '@/wiring';
import { rmSync, writeFileSync } from 'node:fs';
import { expireKbExports, processNextKbExport } from '@/modules/hdk/api/export-jobs';
import { PgBoss } from 'pg-boss';
import * as z from 'zod';
import { startPoolWatch } from '@/db/pool-watch';
import type { SystemActor } from '@/db/with-actor';
import { getEnv, parseAiEnv, parseLinkCheckEnv } from '@/env';
import { configureLog, logEvent, runJobSteps, timedJob } from '@/lib/log';
import { beatWorker, bossOptions, cleanupAudit, cleanupDomainEvents, cleanupHostMarks, cleanupRateLimits, createPgBossQueue, eventsState, JOB_NAMES, processEvents, setJobQueue } from '@/modules/hdc/api';
import { cleanupInbound, cleanupOutbox } from '@/modules/hdn/api/maintenance';
import { checkTelegramPrivacy, cleanupInbound as cleanupChannelInbound, moveGuestCalls, processInbound as processChannelInbound, requeueStaleInbound as requeueStaleChannelInbound, resolveStalePending as resolveStaleChannelPending } from '@/modules/hdh/api/jobs';
import { purgeVisitorSessions } from '@/modules/hdh/api/visitor-staff';
import { autoTranscribeVoice, cleanupCallMedia, runTranscriptionJob } from '@/modules/hdh/api/recording-jobs';
import { syncWhatsAppTemplates } from '@/modules/hdh/api/whatsapp-templates';
import { cleanupNotifications } from '@/modules/hdn/api/notifications';
import { requeueStaleInbound } from '@/modules/hdn/api/inbound';
import { reconcileAiSpend, runAiBudget } from '@/modules/hda/api/budget';
import { checkAiEnvModels } from '@/modules/hda/api/config';
import { AI_FIRST_LINE_CONCURRENCY, AI_FREE_ANSWER_CONCURRENCY, AI_STAFF_JOB_CONCURRENCY, runFirstLineJob, runWatchdogJob } from '@/modules/hda/api/first-line';
import { runTriageJob, runTriageReview } from '@/modules/hda/api/triage-jobs';
import { cleanupMessageTranslations, runMessageTranslationJob, runThanksJob } from '@/modules/hda/api/message-ai';
import { cleanupReplyTranslations, runReplyTranslationJob } from '@/modules/hda/api/reply-translate';
import { cleanupTicketSummaries, runTicketSummaryJob } from '@/modules/hda/api/summary';
import { cleanupFreeAnswers, runFreeAnswerJob } from '@/modules/hda/api/free-answer';
import { runDraftJob, runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { sweepStaleAi } from '@/modules/hdk/api/ai-sweep';
import { runLinkJob, runNightlyLinks } from '@/modules/hdk/api/link-checks';
import { runArticleDraftJob } from '@/modules/hdk/api/draft-jobs';
import { runReleaseItemsJob } from '@/modules/hdk/api/release-ai';
import { runQualityJob } from '@/modules/hdk/api/quality-jobs';
import { scanSolutionFile, sweepReplacedMedia, sweepSolutionFiles } from '@/modules/hdk/api/files';
import { recognizeMediaJob } from '@/modules/hdk/api/media';
import { runIdeaIndexJob, runIdeaTranslationJob, scanIdeaAttachment } from '@/modules/hdi/api/jobs';
import { sweepIdeaUploads } from '@/modules/hdi/api/uploads';
import { runModerationDigest } from '@/modules/hdi/api/notices';
import { runIdeaCycle } from '@/modules/hdi/api/cycle-job';
import { runAnnouncementTranslationJob, runProblemTranslationJob } from '@/modules/hdp/api/translate-jobs';
import { runBroadcastJob, runBroadcastTranslationJob, sweepBroadcasts } from '@/modules/hdp/api/broadcast-jobs';
import { reconcileSearchIndex, runIndexJob } from '@/modules/hdk/api/search-jobs';
import { cleanupSuggestMisses } from '@/modules/hdk/api/misses';
import { collectGaps } from '@/modules/hdk/api/gaps';
import { cleanupArticleViews, runMetricsDaily } from '@/modules/hdk/api/article-metrics';
import { cleanupKbService } from '@/modules/hdk/api/service-cleanup';
import { cleanupSearchLog } from '@/modules/hdk/api/search-log';
import { cleanupAiRuns } from '@/modules/hda/api/runs';
import { cleanupAiService } from '@/modules/hda/api/service-cleanup';
import { cleanupAnswers } from '@/modules/hdk/api/answer';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { repairTicketSignatures } from '@/modules/hdk/api/signatures';
import { archiveDue, publishDue } from '@/modules/hdk/api/publish-jobs';
import { feedbackApply } from '@/modules/hdk/api/feedback';
import { freshnessSweep } from '@/modules/hdk/api/freshness';
import { dispatchOutbox, outboxState, wakeOutbox } from '@/modules/hdn/api/outbox';
import { intakeEmail } from '@/modules/hdt/api/email-intake';
import { runClientDataRetention } from '@/modules/hdt/api/retention';
import { runCare } from '@/modules/hdt/api/client-care';
import { runContactDue } from '@/modules/hdt/api/contact-due';
import { callEndedTx, incomingContactsTx } from '@/modules/hdh/api/contact-calls';
import { runDailyCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { runContactJobs } from '@/modules/hdt/api/contact-jobs';
import { purgeExpiredReviewDrafts } from '@/modules/hdt/api/contact-quality';
import { noticeClientAttention } from '@/modules/hdt/api/client-health';
import { isHdtError, scanAttachment, sweepAttachments, ticketsMinute } from '@/modules/hdt/api/jobs';
import { runSlaRecalcJob } from '@/modules/hdt/api/sla-recalc';
import { chatMinute } from '@/modules/hdt/api/chat';
import { releaseBlockedStaffTickets } from '@/modules/hdt/api/staff-release';
import { exportStaffKpiToHrm } from '@/modules/hdt/api/staff-kpi';
import { syncOrgBilling } from '@/modules/hdu/api/billing';
import { syncHrmWorkdays } from '@/modules/hdu/api/hrm';
import { closeConnections } from '@/modules/hdu/api/connections';
import { cleanupRuleRuns, handleRuleEvent, newRuleRun, type NoActivityOptions, runNoActivityRules } from '@/modules/hdw/api/engine';
import { runCandidateJob, runCandidatesEmbed, runCandidatesSweep } from '@/modules/hda/api/candidates';
import { cleanupAgentData, dispatchAgentEvents, handleAgentEvent, runSpikeDetection } from '@/modules/hda/api/agent-jobs';
import { markAnalysisTimeouts } from '@/modules/hda/api/code-analysis';
import { sendTeamChatMessages } from '@/modules/hda/api/digests';
import { syncDevTasks } from '@/modules/hdw/api/dev-task-jobs';
import { cleanupWebhookDeliveries, dispatchWebhooks, handleWebhookEvent, hasDueDeliveries, wakeWebhooks } from '@/modules/hdw/api/webhook-jobs';
import { cleanupAuthRows } from '@/modules/hdu/api/maintenance';
import { runCdnPurgeJob } from './cdn-jobs';
import { runAdminActionJob, runAdminDigest } from './admin-alerts';
import { opsWatch } from './ops-watch';
import { registerSearch } from './search';
import { runSearchReindexJob, searchReconcile, searchSyncTick } from './search-jobs';
import { withTicketsPeople } from '@/modules/hdt/api/notice-identity';

// Фоновый процесс портала (раздел 11.10, решение 0028): задачи pg-boss под ролью hub_app.
// Собирается в один файл dist/worker.mjs (scripts/build-cli.mjs). В образе: node worker.mjs.
// Модулем не является и, как страницы, берёт у модулей только слой api: узкие файлы каталога api/,
// как команда консоли, чтобы в сборку не попали страницы и Next.js.

/** Расписания: обход загрузок, задача обращений, отправка очереди писем, разбор событий и правила, отправка вебхуков раз в минуту, опрос таск-менеджера раз в 15 минут, ночная очистка в 03:00 , сверка индекса решений в 03:30, сводка модерации идей в 09:30 и отбор месяца 1-го числа в 09:00 по Ташкенту (решение 0023). */
export const SCHEDULES = [
  { name: 'attachment.sweep', cron: '* * * * *', tz: 'UTC' },
  { name: 'tickets.minute', cron: '* * * * *', tz: 'UTC' },
  // Пределы расходов на AI (план M5b, решение 11): раз в 10 минут.
  // Всплеск сигнатуры для AI-сотрудника (веха M8b, задача 8, решение 25): раз в 5 минут.
  { name: 'agent.spikes', cron: '*/5 * * * *', tz: 'UTC' },
  // События для AI-сотрудника (задача 9, решение 26): отправка раз в минуту, ночная очистка в 03:40 по Ташкенту.
  { name: 'agent.events_dispatch', cron: '* * * * *', tz: 'UTC' },
  { name: 'agent.cleanup', cron: '40 3 * * *', tz: 'Asia/Tashkent' },
  { name: 'ai.budget', cron: '*/10 * * * *', tz: 'UTC' },
  // Сторожевая проверка помощника (план M5b, решение 5): раз в минуту по всем обращениям у помощника.
  { name: 'ai.watchdog', cron: '* * * * *', tz: 'UTC' },
  { name: 'outbox.dispatch', cron: '* * * * *', tz: 'UTC' },
  { name: 'automation.process', cron: '* * * * *', tz: 'UTC' },
  { name: 'webhooks.dispatch', cron: '* * * * *', tz: 'UTC' },
  // Опрос таск-менеджера Smartup (FR-DEV-04): раз в 15 минут; в ручном режиме задание ничего не делает.
  { name: 'devtasks.sync', cron: '*/15 * * * *', tz: 'UTC' },
  { name: 'ops.watch', cron: '*/5 * * * *', tz: 'UTC' },
  // Сводка действий администратора за неделю (план HDC2, 0.2; решение 0656): понедельник, 09:10 по Ташкенту.
  { name: 'ops.admin_digest', cron: '10 9 * * 1', tz: 'Asia/Tashkent' },
  // Отметка "фоновый процесс жив" для /api/ready/worker (план подготовки M9, решение 5).
  { name: 'ops.heartbeat', cron: '* * * * *', tz: 'UTC' },
  { name: 'maintenance.cleanup', cron: '0 3 * * *', tz: 'Asia/Tashkent' },
  // Сроки хранения данных клиентов (ТЗ 14.6; волна 7, T2): ночью после очистки. Удаление вложений включено настройкой
  // retention.client_data_enabled (миграция 0292, решение 0296, ответ 7); без неё задача только считает (пробный прогон).
  // Удаление обращений по сроку - отдельная настройка retention.tickets_enabled (решение 0511), по умолчанию выключена.
  { name: 'retention.client_data', cron: '15 3 * * *', tz: 'Asia/Tashkent' },
  // Сверка поискового индекса подсказки (план M5, задача 9): после ночной очистки.
  { name: 'kb.reconcile', cron: '30 3 * * *', tz: 'Asia/Tashkent' },
  // Доля принятых предложений разбора за месяц (план M5b, задача 7, FR-TRI-04): ночью после сверки индекса.
  { name: 'ai.triage_review', cron: '45 3 * * *', tz: 'Asia/Tashkent' },
  // Кандидаты в решения (план M5c, решения 26, 28): обход раз в 15 минут, досчёт векторов ночью.
  { name: 'ai.candidates_sweep', cron: '*/15 * * * *', tz: 'UTC' },
  { name: 'ai.candidates_embed', cron: '20 4 * * *', tz: 'Asia/Tashkent' },
  // Сводка модерации идей роли product (план M7, задача 8, решение 15): раз в день в 09:30 по Ташкенту.
  { name: 'ideas.moderation_digest', cron: '30 9 * * *', tz: 'Asia/Tashkent' },
  // Отбор месяца (план M7, задача 9, решение 16): 1-го числа в 09:00 по Ташкенту.
  { name: 'ideas.cycle', cron: '0 9 1 * *', tz: 'Asia/Tashkent' },
  // Индекс поиска (план W6, решения 11 и 12): разбор очереди раз в минуту, сверка в 04:10 по Ташкенту.
  { name: 'search.sync', cron: '* * * * *', tz: 'UTC' },
  { name: 'search.reconcile', cron: '10 4 * * *', tz: 'Asia/Tashkent' },
  // Публикация и архив по дате (веха K2, задача 4; KB-24): раз в минуту.
  { name: 'kb.publish_due', cron: '* * * * *', tz: 'UTC' },
  { name: 'kb.archive_due', cron: '* * * * *', tz: 'UTC' },
  // Зависшие задачи модели (план HDK2, К17): раз в 10 минут.
  { name: 'kb.ai_pending', cron: '*/10 * * * *', tz: 'UTC' },
  { name: 'kb.metrics_daily', cron: '20 0 * * *', tz: 'UTC' },
  // Актуальность статей (веха K2, задача 5; KB-21, SK7): ежедневно в 07:12 по Ташкенту.
  { name: 'kb.freshness', cron: '12 7 * * *', tz: 'Asia/Tashkent' },
  // Пробелы в знаниях (веха K4, задача 5; KB-26): ночью после сверок индекса, в 04:50 по Ташкенту.
  { name: 'kb.gaps', cron: '50 4 * * *', tz: 'Asia/Tashkent' },
  // Лицензия из биллинга Smartup (план INT1, шаг INT1-2, решение 0433): сверка снимков в 04:30 по Ташкенту.
  { name: 'billing.sync', cron: '30 4 * * *', tz: 'Asia/Tashkent' },
  { name: 'care.due', cron: '*/5 * * * *', tz: 'Asia/Tashkent' },
  { name: 'care.evaluate', cron: '50 * * * *', tz: 'Asia/Tashkent' },
  // Признаки клиентов, которым нужно внимание (план ST1, Б3; решение 0570): 08:40 по Ташкенту, до начала смены.
  { name: 'clients.attention', cron: '40 8 * * *', tz: 'Asia/Tashkent' },
  { name: 'contact.process', cron: '* * * * *', tz: 'UTC' },
  // HRM Verifix (план INT1, шаг INT1-6, решение 0436): дни сотрудников в 05:10, KPI за прошлый месяц 1-го числа в 06:00.
  { name: 'hrm.sync', cron: '10 5 * * *', tz: 'Asia/Tashkent' },
  { name: 'hrm.kpi_export', cron: '0 6 1 * *', tz: 'Asia/Tashkent' },
  // Оценки статей (веха K3, задача В1; KB-62): учёт оценок и порог "требует проверки" раз в минуту.
  { name: 'kb.feedback_apply', cron: '* * * * *', tz: 'UTC' },
  { name: 'kb.export', cron: '* * * * *', tz: 'UTC' },
  // Сброс кеша Cloudflare для открытой справки (веха K3, задача Г1; решение 0233): очередь раз в минуту.
  { name: 'kb.cdn_purge', cron: '* * * * *', tz: 'UTC' },
  // Проверка ссылок опубликованных статей (веха K5, задача 12; решение 18 плана K5, ответ владельца 0245): ночью в 02:25
  // по Ташкенту, до ночной очистки. По кнопке автора та же очередь получает задачу с версией.
  { name: 'kb.links', cron: '25 2 * * *', tz: 'Asia/Tashkent' },
  // Режим приватности бота Telegram и его права в группах (веха CA, CH-55; решение 0312): раз в день в 09:05 по
  // Ташкенту, в рабочее время дежурных.
  { name: 'channel.telegram_check', cron: '5 9 * * *', tz: 'Asia/Tashkent' },
] as const;

const scanJob = z.object({ attachmentId: z.uuid() }).strict();
const inboundJob = z.object({ inboundId: z.uuid() }).strict();
const kbFileJob = z.object({ fileId: z.uuid() }).strict();
const kbMediaJob = z.object({ mediaId: z.uuid() }).strict();
const actor = (job: string): SystemActor => ({ type: 'system', job });

/**
 * Сколько раз пытаться запуститься: база или схема pg-boss могут появиться позже процесса (выкладка, где миграции
 * идут параллельно, браузерные тесты). Паузы растут от 1 до 30 секунд, всего около восьми минут (StartOptions pg-boss).
 */
const START_ATTEMPTS = 20;
/** Событие "нет активности" (решение 5 плана M8) проверяется раз в минуту, чуть чаще расписания: запуск по расписанию его не пропускает. */
const NO_ACTIVITY_EVERY_MS = 55_000;

export interface WorkerOptions {
  connectionString?: string;
  pollingIntervalSeconds?: number;
  /** Попыток запуска: по умолчанию START_ATTEMPTS. */
  startAttempts?: number;
  /** false: без расписаний (тесты). */
  schedules?: boolean;
  /** После выполнения задания очереди именно этим процессом. */
  onHeartbeat?: () => void;
}

/**
 * Очереди создаёт скрипт миграций (scripts/db/pgboss.mjs). Новая версия процесса может стартовать раньше миграций
 * (выкладка, браузерные тесты): тогда она ждёт свои очереди с теми же паузами, что и запуск pg-boss, а не падает.
 */
async function waitForQueues(boss: PgBoss, attempts: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const missing: string[] = [];
    for (const name of JOB_NAMES) if (!(await boss.getQueue(name))) missing.push(name);
    if (missing.length === 0) return;
    if (attempt >= attempts) throw new Error(`нет очередей ${missing.join(', ')}: миграции не применены`);
    await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 500 * 2 ** attempt)));
  }
}

/** Память задачи automation.process между запусками: когда последний раз проверялось событие "нет активности". */
export type AutomationState = { silentCheckedAt: number };

/**
 * Один запуск задачи automation.process: разбор событий предметной области (план M8, задачи 2 и 3) и, не чаще раза
 * в минуту, событие "нет активности". Правила события применяются в транзакции события вместе с отметкой разбора,
 * после правил событие уходит адресам вебхуков, которые на него подписаны (задача 5). При остановке процесса разбор
 * прекращается между событиями.
 */
export async function automationTick(system: SystemActor, state: AutomationState, opts: { stopped: () => boolean; noActivity?: NoActivityOptions }): Promise<void> {
  const run = newRuleRun();
  const total = { processed: 0, failed: 0 };
  const drain = async () => {
    const result = await processEvents(
      system,
      async (tx, event) => {
        await handleRuleEvent(tx, event, run);
        await handleWebhookEvent(tx, event);
        // События для AI-сотрудника (веха M8b, задача 9): своя точка сохранения, сбой не откатывает событие.
        await handleAgentEvent(tx, event);
      },
      // Получатели уведомлений обращения читаются до транзакции события (проверка качества, Q2).
      { stopped: opts.stopped, around: (ticketId, run) => withTicketsPeople(system, [ticketId], run) },
    );
    total.processed += result.processed;
    total.failed += result.failed;
  };
  await drain();
  let silent = { checked: 0, applied: 0, failed: 0 };
  if (!opts.stopped() && Date.now() - state.silentCheckedAt >= NO_ACTIVITY_EVERY_MS) {
    state.silentCheckedAt = Date.now();
    // Просмотр молчащих обращений идёт после событий, ограничен по времени и перед каждой пачкой уступает разбору
    // событий (проверка вехи M8, находка I5): сообщение дежурным о P1 не ждёт конца просмотра.
    silent = await runNoActivityRules(system, { stopped: opts.stopped, ...opts.noActivity, between: drain });
    // События, которые записали срабатывания последней пачки.
    if (!opts.stopped()) await drain();
  }
  const { processed, failed } = total;
  if (failed > 0) console.info(`События: разобрано ${processed}, со сбоем ${failed}`);
  if (run.applied + run.failed + run.loops + run.paused + silent.applied + silent.failed > 0)
    console.info(
      `Правила: сработало ${run.applied + silent.applied}, без выполненных действий ${run.failed + silent.failed}, приостановлено на обращении защитой от зацикливания ${run.paused}, выключено ею ${run.loops}`,
    );
  // Письма и сообщения правил уже в очереди исходящих: отправка будится после фиксации.
  if (run.applied + silent.applied > 0) await wakeOutbox();
  // Доставки вебхуков поставлены правилами и подписками: отправка будится, только если есть что отправлять.
  if (processed + silent.applied > 0 && (await hasDueDeliveries(system))) await wakeWebhooks();
  const queue = await eventsState(system);
  logEvent(queue.lagSec > 120 ? 'warn' : queue.pending > 0 ? 'info' : 'debug', 'automation.state', queue);
}

export async function startWorker(opts: WorkerOptions = {}): Promise<{ stop(): Promise<void> }> {
  // Неверное KB_LINK_CHECK (опечатка, другой регистр) останавливает запуск до подписки на очереди: иначе каждая задача
  // kb.links падала бы без повтора и проверка ссылок молча не работала (решение 0244, B-M7).
  parseLinkCheckEnv(process.env);
  let stopping = false;
  const boss = new PgBoss(bossOptions(opts.connectionString ?? getEnv().DATABASE_URL_APP, 'worker'));
  boss.on('error', (error) => logEvent('error', 'worker.queue_error', { error }));
  await boss.start({ attempts: opts.startAttempts ?? START_ATTEMPTS });
  await waitForQueues(boss, opts.startAttempts ?? START_ATTEMPTS);
  setJobQueue(createPgBossQueue(boss));
  let registered = false;
  const polling = { pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 };

  await boss.work('attachment.scan', { ...polling, localConcurrency: 2 }, ([job]) => timedJob('attachment.scan', async () => {
    // В задаче только идентификатор вложения: остальное берётся из базы.
    const { attachmentId } = scanJob.parse(job?.data);
    try {
      const status = await scanAttachment(actor('attachment.scan'), attachmentId);
      // Голосовое из канала после чистой проверки: авто-расшифровка, если включена (VC1-3, решение 0443). Её сбой не
      // повторяет проверку файла: сотрудник расшифрует по кнопке.
      if (status === 'clean')
        await autoTranscribeVoice(actor('channel.transcribe'), { attachmentId }).catch((error: unknown) =>
          logEvent('warn', 'channel.voice_auto_failed', { attachmentId, error: error instanceof Error ? error.name : 'unknown' }),
        );
    } catch (error) {
      // Строки уже нет (удалил обход): делать нечего, повтор не нужен.
      if (isHdtError(error) && error.code === 'not_found') return;
      throw error;
    }
  }));
  await boss.work('kb.scan', { ...polling, localConcurrency: 2 }, ([job]) => timedJob('kb.scan', async () => {
    // Изображение решения (план M5, задача 3): в задаче только идентификатор файла.
    const { fileId } = kbFileJob.parse(job?.data);
    await scanSolutionFile(actor('kb.scan'), fileId);
  }));
  await boss.work('kb.ocr', { ...polling, localConcurrency: 1 }, ([job]) => timedJob('kb.ocr', async () => {
    // Снимок медиатеки после антивируса (веха K1, задача 8): в задаче только идентификатор, снимок не покидает процесс.
    const { mediaId } = kbMediaJob.parse(job?.data);
    await recognizeMediaJob(actor('kb.ocr'), mediaId);
  }));
  await boss.work('ideas.scan', { ...polling, localConcurrency: 2 }, ([job]) => timedJob('ideas.scan', async () => {
    // Изображение идеи (план M7, решение 10): в задаче только идентификатор вложения.
    await scanIdeaAttachment(actor('ideas.scan'), job?.data);
  }));
  await boss.work('ideas.index', polling, ([job]) => timedJob('ideas.index', async () => {
    // Строки индекса похожих идей и векторы (план M7, задача 3): как kb.index, повтор при недоступном сервисе векторов.
    await runIdeaIndexJob(actor('ideas.index'), job?.data);
  }));
  await boss.work('ideas.translate', polling, ([job]) => timedJob('ideas.translate', async () => {
    // Машинный перевод идеи (план M7, задача 4): модель вызывает только фоновый процесс, сбой повторяет pg-boss.
    await runIdeaTranslationJob(actor('ideas.translate'), job?.data);
  }));
  await boss.work('problems.translate', polling, ([job]) => timedJob('problems.translate', async () => {
    // Машинный перевод публичного текста известной проблемы (план M5c, задача 2) или рассылки (задача 5): клиенту не
    // виден, пока сотрудник его не принял.
    const data = job?.data as Record<string, unknown> | undefined;
    if (data && 'broadcastId' in data) await runBroadcastTranslationJob(actor('problems.translate'), data);
    else await runProblemTranslationJob(actor('problems.translate'), data);
  }));
  await boss.work('announcements.translate', polling, ([job]) => timedJob('announcements.translate', async () => {
    // Машинный перевод объявления (план M5c, задача 6): клиенту не виден, пока сотрудник его не принял.
    await runAnnouncementTranslationJob(actor('announcements.translate'), job?.data);
  }));
  await boss.work('problems.broadcast', polling, ([job]) => timedJob('problems.broadcast', async () => {
    // Рассылка по известной проблеме (план M5c, задача 5, решение 18): по одному обращению за транзакцию, без дублей.
    await runBroadcastJob(actor('problems.broadcast'), job?.data);
  }));
  await boss.work('ideas.moderation_digest', polling, () => timedJob('ideas.moderation_digest', async () => {
    await runModerationDigest(actor('ideas.moderation_digest'), new Date());
  }));
  await boss.work('ideas.cycle', polling, () => timedJob('ideas.cycle', async () => {
    // Снимок пятёрки за месяц (план M7, задача 9): время задания, повтор в тот же месяц ничего не меняет.
    const result = await runIdeaCycle(actor('ideas.cycle'), new Date());
    if (result.status === 'created') console.info(`Отбор месяца ${result.cycle}: в пятёрке ${result.shortlist.length}, закрыто без выбора ${result.lapsed}`);
  }));
  await boss.work('kb.index', polling, ([job]) => timedJob('kb.index', async () => {
    // Строки поискового индекса и векторы решения (план M5, задача 9). Сервис векторов недоступен: строки с текстом уже
    // записаны, задача бросает ошибку, pg-boss повторяет её; пропущенное найдёт ночная сверка kb.reconcile.
    await runIndexJob(actor('kb.index'), job?.data);
  }));
  await boss.work('retention.client_data', polling, () => timedJob('retention.client_data', async () => {
    const report = await runClientDataRetention(actor('retention.client_data'));
    console.info(`Сроки хранения (${report.mode === 'delete' ? 'удаление' : 'пробный прогон'}): файлов к удалению ${report.attachmentsDue}, удалено ${report.attachmentsExpired}, не удалено из-за сбоя хранилища ${report.attachmentsFailed}; организаций с истёкшим сроком ${report.orgsDue}, их обращений ${report.ticketsDue}`);
  }));
  await boss.work('kb.reconcile', polling, () => timedJob('kb.reconcile', async () => {
    // Потерянные сигнатуры обращений последних трёх суток (0057, M7m). Первыми: сверка индекса зависит от сервиса
    // векторов и может остановиться (HDK1 М2, решение 0513).
    const signatures = await repairTicketSignatures(actor('kb.reconcile'));
    if (signatures.repaired > 0) console.info(`Сверка сигнатур: дописано ${signatures.repaired} из ${signatures.checked}`);
    const { articles, failed, deflections } = await reconcileSearchIndex(actor('kb.reconcile'));
    if (articles + deflections > 0) console.info(`Сверка индекса решений: переиндексировано ${articles}, без вектора осталось ${failed}, исходов подсказки старше 13 месяцев удалено ${deflections}`);
  }));
  // Публикация и архив по дате (веха K2, задача 4): от system тем же кодом, что и сотрудник.
  await boss.work('kb.publish_due', polling, () => timedJob('kb.publish_due', async () => {
    const { published, stale } = await publishDue(actor('kb.publish_due'));
    if (published + stale > 0) console.info(`Публикация по дате: опубликовано ${published}, возвращено в утверждённые ${stale}`);
  }));
  await boss.work('kb.archive_due', polling, () => timedJob('kb.archive_due', async () => {
    const { archived } = await archiveDue(actor('kb.archive_due'));
    if (archived > 0) console.info(`Архив по дате: снято решений ${archived}`);
  }));
  await boss.work('kb.ai_pending', polling, () => timedJob('kb.ai_pending', async () => {
    await sweepStaleAi(actor('kb.ai_pending'));
  }));
  await boss.work('kb.metrics_daily', polling, () => timedJob('kb.metrics_daily', async () => {
    const { days, removed } = await runMetricsDaily(actor('kb.metrics_daily'));
    console.info(`Свод показателей статей: дней ${days}, удалено строк ${removed}`);
  }));
  await boss.work('kb.freshness', polling, () => timedJob('kb.freshness', async () => {
    const { marked, escalated, reminded } = await freshnessSweep(actor('kb.freshness'));
    if (marked + escalated + reminded > 0) console.info(`Актуальность: помечено ${marked}, передано управляющим ${escalated}, напоминаний о последующей проверке ${reminded}`);
  }));
  // Пробелы в знаниях (веха K4, задача 5): темы из поиска без результата, обращений без статьи и передач помощника.
  await boss.work('kb.gaps', polling, () => timedJob('kb.gaps', async () => {
    const { search, ticket, aiHandoff } = await collectGaps(actor('kb.gaps'));
    if (search + ticket + aiHandoff > 0) console.info(`Пробелы в знаниях за 90 суток: тем поиска ${search}, обращений ${ticket}, передач помощника ${aiHandoff}`);
  }));
  // Ответ AI по справке (веха K4, задача 6): в задании идентификатор строки ответа, у клиента его пользователь и
  // организация. Модель вызывается только здесь (решение 0050); любой сбой даёт "ответа нет".
  await boss.work('kb.answer', { ...polling, localConcurrency: 2 }, ([job]) => timedJob('kb.answer', async () => {
    await runAnswerJob(actor('kb.answer'), job?.data);
  }));
  // Сброс кеша Cloudflare (веха K3, задача Г1): адреса из очереди hdk_cdn_purges, после пяти неудач сигнал дежурным.
  await boss.work('kb.cdn_purge', polling, () => timedJob('kb.cdn_purge', async () => {
    const { purged, failed } = await runCdnPurgeJob(actor('kb.cdn_purge'));
    if (purged > 0 || failed > 0) console.info(`Сброс кеша справки: адресов ${purged}, неудачных строк ${failed}`);
  }));
  await boss.work('kb.export', polling, () => timedJob('kb.export', async () => {
    await expireKbExports();
    for (let i = 0; i < 8; i++) {
      if (!(await processNextKbExport())) break;
    }
  }));
  await boss.work('kb.feedback_apply', polling, () => timedJob('kb.feedback_apply', async () => {
    const { applied, marked } = await feedbackApply(actor('kb.feedback_apply'));
    if (applied > 0) console.info(`Оценки статей: учтено ${applied}, помечено "требует проверки" ${marked}`);
  }));
  // Номер попытки и предел повторов нужны задачам модели: failed ставится только после последней попытки (0057).
  await boss.work('kb.translate', { ...polling, includeMetadata: true }, ([job]) => timedJob('kb.translate', async () => {
    // Машинный перевод решения (план M5, задача 6): модель вызывает только фоновый процесс (решение 3).
    await runTranslationJob(actor('kb.translate'), job?.data, job ? { retryCount: job.retryCount, retryLimit: job.retryLimit } : undefined);
  }));
  await boss.work('kb.draft', { ...polling, includeMetadata: true }, ([job]) => timedJob('kb.draft', async () => {
    // Черновик решения из закрытого обращения (план M5, задача 7): модель вызывает только фоновый процесс.
    await runDraftJob(actor('kb.draft'), job?.data, job ? { retryCount: job.retryCount, retryLimit: job.retryLimit } : undefined);
  }));
  await boss.work('kb.release_draft', { ...polling, includeMetadata: true }, ([job]) => timedJob('kb.release_draft', async () => {
    await runReleaseItemsJob(actor('kb.release_draft'), job?.data, !job || job.retryCount >= job.retryLimit);
  }));
  await boss.work('kb.article_draft', { ...polling, includeMetadata: true }, ([job]) => timedJob('kb.article_draft', async () => {
    // Черновик статьи с Claude (веха K5, задача 11): последняя попытка ставит failed, раньше язык ждёт повтора.
    await runArticleDraftJob(actor('kb.article_draft'), job?.data, job ? { retryCount: job.retryCount, retryLimit: job.retryLimit } : undefined);
  }));
  await boss.work('kb.links', polling, ([job]) => timedJob('kb.links', async () => {
    // Проверка ссылок (веха K5, задача 12): с версией по кнопке автора, без неё ночной обход опубликованных копий.
    // Повторов нет: неудачу считает сама проверка, следующий запуск её догонит.
    const data = job?.data as Record<string, unknown> | undefined;
    if (data && typeof data.versionId === 'string') await runLinkJob(actor('kb.links'), data);
    else {
      const { checked, broken } = await runNightlyLinks(actor('kb.links'));
      if (broken > 0) console.info(`Ссылки статей: проверено ${checked}, нерабочих ${broken}`);
    }
  }));
  // Проверка качества Claude (веха K5, поток В): модель вызывает только фоновый процесс, отчёт ждёт итога. Замечания
  // "термин" задача находит сама по глоссарию статей.
  await boss.work('kb.quality', { ...polling, includeMetadata: true }, ([job]) => timedJob('kb.quality', async () => {
    await runQualityJob(actor('kb.quality'), job?.data, job ? { retryCount: job.retryCount, retryLimit: job.retryLimit } : undefined);
  }));
  await boss.work('email.inbound', polling, ([job]) => timedJob('email.inbound', async () => {
    // В задаче только идентификатор письма: сведения о нём в базе, текст и файлы у почтового сервиса.
    const { inboundId } = inboundJob.parse(job?.data);
    await intakeEmail(actor('email.inbound'), inboundId);
  }));
  // Разные диалоги разбираются параллельно, события одного диалога по одной и по порядку приёма: задача несёт группу
  // аккаунт:диалог, pg-boss держит в работе не больше одной задачи группы (HDH1, Б5 и М1; решение 0600).
  // П29. Бюджет до показа карточки включает обработку и сеть. Общая пауза 2 с может занять его целиком.
  await boss.work('channel.inbound', { pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 0.5, localConcurrency: 4, groupConcurrency: 1 }, ([job]) => timedJob('channel.inbound', async () => {
    // В задаче только идентификатор сырого события канала (веха C0): тело события в базе, разбор один раз (CH-13).
    const { inboundId } = inboundJob.parse(job?.data);
    await processChannelInbound(actor('channel.inbound'), inboundId);
  }));
  // Ежедневная проверка бота Telegram (веха CA, CH-55): getMe и getChatMember по действующим группам, сигнал
  // telegram_privacy и пометка на экране каналов. Telegram не ответил: итог unavailable, следующий день повторит.
  await boss.work('channel.telegram_check', polling, () => timedJob('channel.telegram_check', async () => {
    const result = await checkTelegramPrivacy(actor('channel.telegram_check'), new Date());
    if (result.status !== 'skipped' && result.status !== 'ok') console.info(`Бот Telegram: ${result.status}, режим приватности ${result.privacyOff ? 'выключен' : 'включён'}, групп с правами администратора ${result.adminGroups}`);
  }));
  // Машинная расшифровка (веха C7, CH-50, CH-30): в задаче только идентификатор строки; сбой сервиса до последней
  // попытки бросает ошибку, pg-boss повторяет; звук идёт потоком прямо в сервис и нигде не сохраняется.
  await boss.work('channel.transcribe', { ...polling, includeMetadata: true }, ([job]) => timedJob('channel.transcribe', async () => {
    await runTranscriptionJob(actor('channel.transcribe'), job?.data, job ? { retryCount: job.retryCount, retryLimit: job.retryLimit } : undefined);
  }));
  await boss.work('attachment.sweep', polling, () => timedJob('attachment.sweep', async () => {
    const { requeued, removed, failed } = await sweepAttachments(actor('attachment.sweep'));
    if (requeued > 0 || removed > 0 || failed > 0)
      console.info(`Обход загрузок: снова на проверке ${requeued}, удалено ${removed}, проверка не прошла за сутки ${failed}`);
    // Изображения решений и идей (проверка качества, Q5): тот же обход зависших проверок.
    const kb = { ...(await sweepSolutionFiles(actor('attachment.sweep'))), replacedRemoved: await sweepReplacedMedia(actor('attachment.sweep')) };
    const ideas = await sweepIdeaUploads(actor('attachment.sweep'));
    if (kb.requeued + kb.failed + kb.replacedRemoved + ideas.requeued + ideas.failed > 0)
      console.info(
        `Обход изображений: решения снова на проверке ${kb.requeued}, не приняты ${kb.failed}, заменённые размытыми удалены ${kb.replacedRemoved}; идеи снова на проверке ${ideas.requeued}, не приняты ${ideas.failed}`,
      );
  }));
  await boss.work('ai.budget', polling, () => timedJob('ai.budget', async () => {
    const result = await runAiBudget(actor('ai.budget'));
    // Машинные переводы сообщений живут 24 часа (план M5b, решение 24): удаляются тем же заданием раз в 10 минут.
    const removed = await cleanupMessageTranslations(actor('ai.budget'));
    if (removed > 0) console.info(`AI: удалено переводов сообщений старше суток ${removed}`);
    const summaries = await cleanupTicketSummaries(actor('ai.budget'));
    if (summaries > 0) console.info(`AI: удалено сводок обращений старше суток ${summaries}`);
    // Тексты ответов для перевода живут час (решение 0361).
    const replies = await cleanupReplyTranslations(actor('ai.budget'));
    if (replies > 0) console.info(`AI: удалено переводов ответов старше часа ${replies}`);
    // Свободные ответы режима "тень" живут 90 дней (решение 0450).
    const free = await cleanupFreeAnswers(actor('ai.budget'));
    if (free > 0) console.info(`AI: удалено свободных ответов старше 90 дней ${free}`);
    if (result.orgsCut > 0 || result.allCut) console.info(`AI: расход ${result.spentUsd} из ${result.budgetUsd} долларов, отключено организаций ${result.orgsCut}${result.allCut ? ', помощник отключён для всех' : ''}`);
    if (result.publicCut) console.info('AI: исчерпан месячный предел ответов справки посетителям, ответы выключены до конца месяца');
  }));
  // Параллельность первой линии и тени (HDA1, часть А, решение 0564): было 2 и 1.
  await boss.work('ai.first_line', { ...polling, localConcurrency: AI_FIRST_LINE_CONCURRENCY }, ([job]) => timedJob('ai.first_line', async () => {
    // Ответ первой линии (план M5b, задача 4): в задании только идентификатор обращения. Сбой внутри ведёт к передаче.
    await runFirstLineJob(actor('ai.first_line'), job?.data);
  }));
  await boss.work('ai.free_answer', { ...polling, localConcurrency: AI_FREE_ANSWER_CONCURRENCY }, ([job]) => timedJob('ai.free_answer', async () => {
    // Свободный ответ помощника в режиме "тень" (решение 0450, HG1-3): в задании обращение, язык и найденные статьи.
    await runFreeAnswerJob(actor('ai.free_answer'), job?.data);
  }));
  // Задания сотрудника по три разом (HDA2, М7, решение 0568).
  await boss.work('ai.message_translation', { ...polling, localConcurrency: AI_STAFF_JOB_CONCURRENCY }, ([job]) => timedJob('ai.message_translation', async () => {
    // Перевод сообщения клиента для сотрудника (план M5b, задача 9): в задании только идентификатор строки перевода.
    await runMessageTranslationJob(actor('ai.message_translation'), job?.data);
  }));
  await boss.work('ai.ticket_summary', { ...polling, localConcurrency: AI_STAFF_JOB_CONCURRENCY }, ([job]) => timedJob('ai.ticket_summary', async () => {
    // Сводка переписки для сотрудника (CMP1-1, часть Б; решение 0350): в задании только идентификатор строки сводки.
    await runTicketSummaryJob(actor('ai.ticket_summary'), job?.data);
  }));
  await boss.work('ai.reply_translation', { ...polling, localConcurrency: 2 }, ([job]) => timedJob('ai.reply_translation', async () => {
    // Перевод ответа сотрудника на язык клиента (решение 0361): в задании только идентификатор строки перевода.
    await runReplyTranslationJob(actor('ai.reply_translation'), job?.data);
  }));
  await boss.work('ai.thanks', polling, ([job]) => timedJob('ai.thanks', async () => {
    // Уточнение благодарности (FR-TK-14, решение 24): модель может только открыть обращение заново.
    await runThanksJob(actor('ai.thanks'), job?.data);
  }));
  await boss.work('ai.triage', { ...polling, localConcurrency: AI_STAFF_JOB_CONCURRENCY }, ([job]) => timedJob('ai.triage', async () => {
    // Разбор без ответа помощника (план M5b, решение 6): в задании только идентификатор обращения.
    await runTriageJob(actor('ai.triage'), job?.data);
  }));
  await boss.work('ai.triage_review', polling, () => timedJob('ai.triage_review', async () => {
    const off = await runTriageReview(actor('ai.triage_review'));
    if (off.length > 0) console.info(`AI: отключены предложения разбора полей ${off.join(', ')}`);
  }));
  await boss.work('agent.spikes', polling, () => timedJob('agent.spikes', async () => {
    const { detected } = await runSpikeDetection(actor('agent.spikes'));
    if (detected > 0) console.info(`AI-сотрудник: всплесков сигнатур найдено ${detected}`);
  }));
  // Шаги минутной задачи независимы (независимая проверка M8c, находка I4): сбой отправки событий не держит срок анализа.
  await boss.work('agent.events_dispatch', polling, () => timedJob('agent.events_dispatch', () => runJobSteps('agent.events_dispatch', [
    {
      // Срок ответа на "Разобрать по коду" (веха M8c, FR-CODE-10): через 10 минут запрос "анализ не выполнен". Шаг идёт
      // первым (проверка качества, Q4): он быстрый и не должен ждать медленного приёмника событий.
      step: 'analysis_timeouts',
      run: async () => {
        const analysis = await markAnalysisTimeouts(actor('agent.events_dispatch'));
        if (analysis.timedOut > 0) console.info(`AI-сотрудник: анализов по коду без ответа ${analysis.timedOut}`);
      },
    },
    {
      step: 'events',
      run: async () => {
        const { sent, failed } = await dispatchAgentEvents(actor('agent.events_dispatch'));
        if (sent + failed > 0) console.info(`AI-сотрудник: событий отправлено ${sent}, неудачно ${failed}`);
      },
    },
    {
      // Сообщения в чат команды по новым сводкам (задача 10, решение 24): та же минутная задача.
      step: 'team_chat',
      run: async () => {
        const chat = await sendTeamChatMessages(actor('agent.events_dispatch'));
        if (chat.sent > 0) console.info(`AI-сотрудник: сообщений в чат команды ${chat.sent}`);
      },
    },
  ])));
  await boss.work('agent.cleanup', polling, () => timedJob('agent.cleanup', async () => {
    const removed = await cleanupAgentData(actor('agent.cleanup'));
    console.info(`AI-сотрудник: удалено строк журнала вызовов ${removed.calls}, событий ${removed.events}, токенов запуска ${removed.runTokens}`);
  }));
  await boss.work('ai.candidates_sweep', polling, () => timedJob('ai.candidates_sweep', async () => {
    const { queued } = await runCandidatesSweep(actor('ai.candidates_sweep'));
    if (queued > 0) console.info(`AI: кандидатов в решения поставлено ${queued}`);
  }));
  await boss.work('ai.candidate', polling, ([job]) => timedJob('ai.candidate', async () => {
    // Кандидат по закрытому обращению (план M5c, задача 9): в задании только идентификатор обращения.
    await runCandidateJob(actor('ai.candidate'), job?.data);
  }));
  await boss.work('ai.candidates_embed', polling, () => timedJob('ai.candidates_embed', async () => {
    const { embedded, merged } = await runCandidatesEmbed(actor('ai.candidates_embed'));
    if (embedded > 0) console.info(`AI: векторов кандидатов досчитано ${embedded}, склеено ${merged}`);
  }));
  await boss.work('ai.watchdog', polling, ([job]) => timedJob('ai.watchdog', async () => {
    // Через 60 секунд после создания или ответа клиента (с обращением) и раз в минуту по расписанию (без него).
    const handed = await runWatchdogJob(actor('ai.watchdog'), job?.data);
    if (handed > 0) console.info(`AI: сторож передал сотрудникам обращений ${handed}`);
  }));
  await boss.work('tickets.minute', polling, () => timedJob('tickets.minute', async () => {
    const { breached, unsnoozed, closed, refreshed, presenceRemoved, reminded, failedSteps } = await ticketsMinute(actor('tickets.minute'), new Date(), {
      // Звонки гостя переходят пользователю вместе с его обращениями (веха C7, решение 12).
      guestMoved: (guestUserId, userId) => moveGuestCalls(actor('tickets.minute'), guestUserId, userId),
    });
    if (breached + unsnoozed + closed + refreshed + reminded > 0)
      console.info(
        `Обращения: нарушено сроков ${breached}, вернулось отложенных ${unsnoozed}, напомнили клиентам ${reminded}, закрыто автоматически ${closed}, досчитано сроков ${refreshed}`,
      );
    void presenceRemoved;
    // Обращения заблокированных сотрудников возвращаются в очередь (HDT2, Б22). Сбой не обрывает остальную задачу.
    try {
      const released = await releaseBlockedStaffTickets(actor('tickets.minute'));
      if (released > 0) console.info(`Обращения: снято с заблокированных сотрудников ${released}`);
    } catch (error) {
      logEvent('warn', 'staff.release_failed', { error });
      failedSteps.push('staff-release');
    }
    // Онлайн-чат (веха C3): "Не на линии" без рабочего места, распределение ждущих чатов, молчание 10 минут.
    // Сбой шага чата не обрывает остальную минутную задачу (проверка C3, находка 5).
    try {
      const chat = await chatMinute(actor('chat.tick'));
      if (chat.offline + chat.assigned + chat.silenced > 0)
        console.info(`Чаты: не на линии ${chat.offline}, назначено ${chat.assigned}, стали обычными ${chat.silenced}`);
    } catch (error) {
      logEvent('warn', 'chat.tick_failed', { error });
      failedSteps.push('chat');
    }
    // Письма, разбор которых не встал в очередь или исчерпал повторы, ставятся снова (итоговая проверка M4).
    const requeued = await requeueStaleInbound(actor('email.sweep'));
    if (requeued > 0) console.info(`Входящие письма: снова на разборе ${requeued}`);
    // События каналов без итога разбора старше 5 минут ставятся снова (веха C0, проверка C0): сообщение не теряется.
    const channelRequeued = await requeueStaleChannelInbound(actor('channel.inbound'), new Date());
    if (channelRequeued > 0) console.info(`События каналов: снова на разборе ${channelRequeued}`);
    // Рассылки по известным проблемам, которые не дошли до конца за 10 минут, ставятся снова (проверка качества, Q1).
    const broadcasts = await sweepBroadcasts(actor('problems.broadcast'));
    if (broadcasts.requeued > 0) console.info(`Известные проблемы: рассылок снова на отправке ${broadcasts.requeued}`);
    // Сбой шага (сроки, автозакрытие, чат) не обрывает остальные, но задача завершается ошибкой после всех: её видит
    // сигнал дежурным jobs_failed задачи ops.watch (разбор модуля hdt, план MR1, пункт Б).
    if (failedSteps.length > 0) throw new Error(`tickets.minute: не выполнены шаги ${failedSteps.join(', ')}`);
  }));
  await boss.work('tickets.sla_recalc', polling, ([job]) => timedJob('tickets.sla_recalc', async () => {
    const { checked, changed } = await runSlaRecalcJob(actor('tickets.sla_recalc'), job?.data);
    console.info(`Сроки обращений: проверено ${checked}, пересчитано ${changed}`);
  }));
  await boss.work('outbox.dispatch', polling, () => timedJob('outbox.dispatch', async () => {
    // При остановке процесса запуск прекращает работу между письмами: захваченные строки не ждут 5 минут.
    const { sent, failed, skipped } = await dispatchOutbox(actor('outbox.dispatch'), new Date(), undefined, undefined, { stopped: () => stopping });
    if (sent + failed + skipped > 0) console.info(`Очередь писем: отправлено ${sent}, не отправлено ${failed}, без адреса ${skipped}`);
    // Состояние очереди для наблюдения: ждущие, не отправленные, задержка. Пустая очередь пишется только на debug.
    const state = await outboxState(actor('outbox.dispatch'), new Date());
    logEvent(state.failed > 0 || state.lagSec > 60 ? 'warn' : state.queued > 0 ? 'info' : 'debug', 'outbox.state', state);
  }));
  // Событие "нет активности" проверяется не чаще раза в минуту: задача идёт и по расписанию, и по сигналу после каждого изменения.
  const automation: AutomationState = { silentCheckedAt: 0 };
  await boss.work('automation.process', polling, () => timedJob('automation.process', () => automationTick(actor('automation.process'), automation, { stopped: () => stopping })));
  await boss.work('webhooks.dispatch', polling, () => timedJob('webhooks.dispatch', async () => {
    // Исходящие вебхуки (план M8, задача 5): повторы ведёт сама очередь доставок. При остановке процесса запуск
    // прекращает работу между доставками.
    const { sent, failed, retried, cancelled } = await dispatchWebhooks(actor('webhooks.dispatch'), { stopped: () => stopping });
    if (sent + failed + retried + cancelled > 0) console.info(`Вебхуки: доставлено ${sent}, ждут повтора ${retried}, не доставлено ${failed}, отменено ${cancelled}`);
  }));
  await boss.work('devtasks.sync', polling, () => timedJob('devtasks.sync', async () => {
    // Статусы задач разработки из таск-менеджера Smartup (план M8, задача 8): только в режиме API. Сбой чтения одной
    // задачи остальным не мешает; при остановке процесса опрос прекращается между задачами.
    const { checked, updated, failed, reminded } = await syncDevTasks(actor('devtasks.sync'), { stopped: () => stopping });
    if (checked > 0) console.info(`Задачи разработки: сверено ${checked}, изменилось ${updated}, не прочитано ${failed}, напоминаний о закрытии ${reminded}`);
    // Письма исполнителям о закрытых задачах уже в очереди исходящих.
    if (reminded > 0) await wakeOutbox();
  }));
  await boss.work('billing.sync', polling, () => timedJob('billing.sync', async () => {
    // Снимки установок из биллинга Smartup (план INT1-2): без адреса и токена Smartup ничего не делает.
    const { synced, failed } = await syncOrgBilling();
    if (synced + failed > 0) console.info(`Биллинг Smartup: сверено ${synced}, не прочитано ${failed}`);
  }));
  await boss.work('contact.process', polling, () => timedJob('contact.process', async () => {
    await runContactJobs(actor('contact.process'));
  }));
  for (const job of ['care.due', 'care.evaluate'] as const) {
    await boss.work(job, polling, () => timedJob(job, async () => {
      const now = new Date();
      await runCare(actor(job), now);
      if (job === 'care.due') {
        await runContactDue(actor(job), now, callEndedTx);
        await purgeExpiredReviewDrafts(actor(job), now);
      } else if ((now.getUTCHours() + 5) % 24 === 7) {
        await runDailyCampaigns(actor(job), now, incomingContactsTx);
      }
    }));
  }
  await boss.work('clients.attention', polling, () => timedJob('clients.attention', async () => {
    // Новый признак клиента: Customer Care, по категории A и администраторам (план ST1, Б3), один раз на признак.
    const { noticed } = await noticeClientAttention(actor('clients.attention'), new Date());
    if (noticed > 0) console.info(`Клиенты с признаками: новых признаков ${noticed}`);
  }));
  await boss.work('hrm.sync', polling, () => timedJob('hrm.sync', async () => {
    // Дни сотрудников из Verifix (план INT1-6): без ключей Verifix ничего не делает.
    const { saved, skipped } = await syncHrmWorkdays();
    if (saved > 0) console.info(`Verifix: записано дней ${saved}`);
    if (skipped && skipped !== 'not_connected') console.info(`Verifix: сверка пропущена (${skipped})`);
  }));
  await boss.work('hrm.kpi_export', polling, () => timedJob('hrm.kpi_export', async () => {
    // Выгрузка KPI в Verifix только с включённой настройкой (по умолчанию выключена).
    const { month, staff, result } = await exportStaffKpiToHrm();
    if (month) console.info(`Verifix: показатели за ${month}, сотрудников ${staff}, итог ${result}`);
  }));
  await boss.work('ops.watch', polling, () => timedJob('ops.watch', async () => {
    const sent = await opsWatch(actor('ops.watch'));
    if (sent.length > 0) logEvent('warn', 'ops.alerts_sent', { codes: sent });
  }));
  await boss.work('ops.admin_action', polling, ([job]) => timedJob('ops.admin_action', async () => {
    if (job) await runAdminActionJob(actor('ops.admin_action'), { id: job.id, data: job.data });
  }));
  await boss.work('ops.admin_digest', polling, () => timedJob('ops.admin_digest', () => runAdminDigest(actor('ops.admin_digest'))));
  // Индекс поиска (план W6): построители модулей, разбор очереди и ночная сверка. Без Typesense очередь очищается.
  registerSearch();
  await boss.work('search.sync', polling, () => timedJob('search.sync', () => searchSyncTick(actor('search.sync'), { stopped: () => stopping })));
  await boss.work('search.reconcile', polling, () => timedJob('search.reconcile', () => searchReconcile(actor('search.reconcile'))));
  // Переиндексация после смены словаря корней: отдельная задача, у разбора очереди всего 120 секунд (проверка качества, Q18).
  await boss.work('search.reindex', polling, ([job]) => timedJob('search.reindex', () => runSearchReindexJob(actor('search.reindex'), job?.data)));
  // Отметка раз в минуту идёт через очередь, как все задачи: она показывает, что процесс берёт задачи, а не только жив.
  await boss.work('ops.heartbeat', polling, async () => {
    await beatWorker(actor('ops.heartbeat'));
    if (registered && !stopping) opts.onHeartbeat?.();
  });
  // Шаги ночной очистки независимы (проверка качества, Q17): сбой одной таблицы не оставляет без очистки остальные.
  // Первая ошибка пробрасывается после всех шагов, задача помечается неудачной, как и раньше.
  await boss.work('maintenance.cleanup', polling, () => timedJob('maintenance.cleanup', () => {
    const system = actor('maintenance.cleanup');
    /** Шаг очистки: число удалённых строк пишется в журнал, если оно больше нуля. */
    const step = (name: string, what: string, run: () => Promise<number>) => ({
      step: name,
      run: async () => {
        const removed = await run();
        if (removed > 0) console.info(`Ночная очистка: ${what} ${removed}`);
      },
    });
    return runJobSteps('maintenance.cleanup', [
      step('rate_limits', 'счётчики частоты', () => cleanupRateLimits()),
      {
        step: 'auth_rows',
        run: async () => {
          const { sessions, verifications, links, invitations } = await cleanupAuthRows(system);
          if (sessions + verifications + links + invitations > 0) console.info(`Ночная очистка: сессии ${sessions}, одноразовые значения входа ${verifications}, ссылки и коды входа ${links}, приглашения ${invitations}`);
        },
      },
      step('notifications', 'прочитанные уведомления', () => cleanupNotifications(system, new Date())),
      step('outbox', 'отправленные письма очереди', () => cleanupOutbox(system)),
      step('inbound', 'разобранные входящие письма', () => cleanupInbound(system)),
      // Сообщения каналов, ждущие выбора обращения дольше суток, становятся новым обращением (веха C0, проверка C0).
      step('channel_pending', 'сообщения каналов без выбора обращения', () => resolveStaleChannelPending(actor('channel.inbound'), new Date())),
      // Сырые события каналов хранятся 30 суток (веха C0, C-T7).
      step('channel_inbound', 'события каналов старше 30 суток', () => cleanupChannelInbound(system, new Date())),
      // Сессии посетителей чата на сайте: через 30 суток после срока и после отметки "Спам" (веха C4, решение 11).
      step('visitor_sessions', 'сессии посетителей сайта', () => purgeVisitorSessions(system, new Date())),
      // Ссылки на записи и машинные расшифровки: срок telephony.keep_days, 365 суток (веха C7, ответ владельца 0272, п. 5).
      step('call_media', 'ссылки на записи и расшифровки старше срока', () => cleanupCallMedia(system, new Date())),
      // Шаблоны WhatsApp из кабинета Meta раз в сутки (веха C5, CH-33): ночной шаг, без номера ничего не делает.
      {
        step: 'whatsapp_templates',
        run: async () => {
          await syncWhatsAppTemplates();
        },
      },
      // Разобранные события предметной области хранятся 30 суток (план M8, задача 2).
      step('domain_events', 'разобранные события старше 30 суток', () => cleanupDomainEvents(system)),
      // Срабатывания правил автоматизации хранятся 90 суток (план M8, задача 3).
      step('rule_runs', 'срабатывания правил старше 90 суток', () => cleanupRuleRuns(system)),
      // Журнал доставок вебхуков хранится 30 суток (план M8, решение 10).
      step('webhook_deliveries', 'доставки вебхуков старше 30 суток', () => cleanupWebhookDeliveries(system)),
      // Тексты запросов подсказки без результата хранятся 90 суток (план W6, ответ владельца 0070, пункт 5).
      step('suggest_misses', 'запросы подсказки без результата старше 90 суток', () => cleanupSuggestMisses(system)),
      // Журнал поиска по справке хранится 13 месяцев (веха K4, решение 7 плана).
      step('search_log', 'строки журнала поиска старше 13 месяцев', () => cleanupSearchLog(system)),
      // Просмотры статей хранятся 13 месяцев (веха K8, KB-53; решение 0259, ответ 4).
      step('article_views', 'просмотры статей старше 13 месяцев', () => cleanupArticleViews(system)),
      // Ответы AI по справке хранятся 13 месяцев, сохранённые ответы посетителям 7 суток (веха K4, поток В).
      step('kb_answers', 'ответы AI старше 13 месяцев и истёкшие сохранённые ответы', async () => {
        const { answers, cache } = await cleanupAnswers(system);
        return answers + cache;
      }),
      // Служебные данные знаний (решение 0330): отчёты качества, импорт и учтённые оценки 13 месяцев, отметки обхода
      // ссылок 90 дней, файлы импорта и строки истёкших выгрузок 30 дней.
      step('kb_service', 'служебные данные знаний по срокам решения 0330', async () => {
        const done = await cleanupKbService(system);
        return Object.values(done).reduce((sum, n) => sum + n, 0);
      }),
      // Отметки ресурсов снятых серверов хранятся 7 суток (независимая проверка M9, M2; решение 0145).
      step('host_marks', 'отметки ресурсов серверов старше 7 суток', () => cleanupHostMarks(system)),
      // Журнал аудита хранится 3 года (ТЗ 14.6, решение владельца 24.11.2026).
      step('audit', 'записи журнала аудита старше 3 лет', () => cleanupAudit(system)),
      // Журнал вызовов AI хранится 13 месяцев, неразобранная отметка "неверно" до разбора (план DB1; решение 0334).
      step('ai_runs', 'вызовы AI старше 13 месяцев', () => cleanupAiRuns(system)),
      // Служебные данные AI (план MR3, решение 0360): сводки агента, всплески, решённые кандидаты и закрытые запросы
      // анализа 13 месяцев, сканирования кода без ссылок каталога 90 дней.
      // Сверка счётчика расхода AI с журналом вызовов (план MR3, задача Д): исправленные строки.
      step('ai_spend', 'строки счётчика расхода AI, исправленные сверкой с журналом', () => reconcileAiSpend(system)),
      step('ai_service', 'служебные данные AI по срокам решения 0360', async () => {
        const done = await cleanupAiService(system);
        return Object.values(done).reduce((sum, n) => sum + n, 0);
      }),
    ]);
  }));
  if (opts.schedules !== false) for (const s of SCHEDULES) await boss.schedule(s.name, s.cron, null, { tz: s.tz });

  registered = true;
  await beatWorker(actor('ops.heartbeat'));
  if (opts.onHeartbeat && opts.schedules !== false) await boss.send('ops.heartbeat', {});

  return {
    async stop() {
      stopping = true;
      setJobQueue(null);
      await boss.stop({ graceful: true, timeout: 30_000 });
    },
  };
}

if (import.meta.main) {
  try {
    // Неверное окружение останавливает процесс сразу, как и портал (src/instrumentation.ts).
    const env = getEnv();
    // Ключ Claude есть только у фонового процесса (план M5, решение 3): неверный набор останавливает процесс сразу.
    const ai = parseAiEnv(process.env);
    // Модели уровней только из закрытого списка (план MR3, задача Н).
    checkAiEnvModels(ai);
    configureLog({ level: env.LOG_LEVEL, json: (env.LOG_FORMAT ?? (process.env.NODE_ENV === 'production' ? 'json' : 'text')) === 'json' });
    // Отдельный tmpfs контейнера. Отметку общей БД мог поставить прежний процесс.
    const probe = process.env.HUB_WORKER_PROBE === '1' ? '/tmp/hub-worker-ready' : undefined;
    if (probe) rmSync(probe, { force: true });
    const worker = await startWorker(probe ? { onHeartbeat: () => writeFileSync(probe, String(Date.now())) } : {});
    // Ожидание свободного соединения пула в журнал раз в минуту (план AU2, И4-3).
    startPoolWatch();
    console.info(`Фоновый процесс запущен, модель: ${ai.mode === 'anthropic' ? 'Claude API' : ai.mode === 'stub' ? 'заглушка' : 'без AI'}`);
    let stopping = false;
    const shutdown = async () => {
      if (stopping) return;
      stopping = true;
      if (probe) rmSync(probe, { force: true });
      await worker.stop();
      await closeConnections();
      process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());
  } catch (error) {
    logEvent('error', 'worker.start_failed', { error });
    process.exit(1);
  }
}
