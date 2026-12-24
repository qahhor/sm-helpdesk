import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ConstructorOptions, fromDrizzle, PgBoss } from 'pg-boss';
import { env } from '@/env';
import { logEvent } from '@/lib/log';

// Постановка фоновых задач (раздел 11.10, решение 0028). Очередь pg-boss в схеме pgboss той же базы, под ролью hub_app.
// В задачах только идентификаторы, без текстов клиентов. Задачи идемпотентны: повтор безопасен.
// Схему и очереди создаёт скрипт миграций (scripts/db/pgboss.mjs): у hub_app нет прав на объекты схемы.

export const JOB_NAMES = [
  // AI-сотрудник (веха M8b, задачи 8 и 9): ночная очистка, отправка событий раз в минуту, всплеск сигнатуры раз в 5 минут.
  'agent.cleanup',
  'agent.events_dispatch',
  'agent.spikes',
  // AI первой линии (веха M5b): пределы расходов раз в 10 минут, ответ первой линии, сторожевая проверка, разбор без
  // ответа и ночная проверка доли принятых предложений разбора.
  'ai.budget',
  // Кандидаты в решения (веха M5c, задача 9): обход раз в 15 минут, черновик по обращению, ночной досчёт векторов.
  'ai.candidate',
  'ai.candidates_embed',
  'ai.candidates_sweep',
  'ai.first_line',
  // Свободный ответ помощника в режиме "тень" (решение 0450, HG1-3): клиент его не видит.
  'ai.free_answer',
  'ai.message_translation',
  'ai.reply_translation',
  'ai.thanks',
  'ai.ticket_summary',
  'ai.triage',
  'ai.triage_review',
  'ai.watchdog',
  'announcements.translate',
  'attachment.scan',
  'attachment.sweep',
  'automation.process',
  // Лицензия из биллинга Smartup (план INT1, шаг INT1-2, решение 0433): ночная сверка снимков установок.
  'billing.sync',
  'care.due',
  'care.evaluate',
  // Каналы связи (веха C0, CH-13): разбор одного сырого события канала.
  'channel.inbound',
  // Ежедневная проверка режима приватности бота Telegram и его прав в привязанных группах (веха CA, CH-55).
  'channel.telegram_check',
  // Машинная расшифровка звонка или голосового сообщения по нажатию сотрудника (веха C7, CH-50, CH-30).
  'channel.transcribe',
  // Признаки клиентов, которым нужно внимание (план ST1, Б3; решение 0570): ежедневное уведомление Customer Care.
  'clients.attention',
  'contact.process',
  'devtasks.sync',
  'email.inbound',
  // HRM Verifix (план INT1, шаг INT1-6, решение 0436): ночная сверка дней сотрудников и ежемесячная выгрузка KPI.
  'hrm.kpi_export',
  'hrm.sync',
  'ideas.cycle',
  'ideas.index',
  'ideas.moderation_digest',
  'ideas.scan',
  'ideas.translate',
  'kb.draft',
  'kb.index',
  'kb.reconcile',
  // Согласование (веха K2, задача 4): публикация и архив по дате раз в минуту.
  'kb.publish_due',
  'kb.archive_due',
  // Зависшие задачи модели (план HDK2, К17): pending дольше часа становится failed, раз в 10 минут.
  'kb.ai_pending',
  'kb.metrics_daily',
  // Актуальность (веха K2, задача 5): ежедневная проверка сроков.
  'kb.freshness',
  // Оценки статей (веха K3, задача В1): учёт оценок посетителей в счётчиках и порог "требует проверки" раз в минуту.
  'kb.feedback_apply',
  'kb.export',
  // Сброс кеша Cloudflare для открытой справки (веха K3, задача Г1): очередь hdk_cdn_purges раз в минуту.
  'kb.cdn_purge',
  // Поиск персональных данных на снимке после антивируса (веха K1, задача 8): локально, без сети.
  'kb.ocr',
  'kb.scan',
  'kb.translate',
  // Поиск и ответы AI (веха K4, задача 0): ночной сбор пробелов в знаниях и подготовка ответа по справке.
  'kb.gaps',
  'kb.answer',
  // Переводы и качество (веха K5, задача 0; решение 20 плана K5): проверка качества Claude, черновик статьи с Claude,
  // проверка ссылок по версии и ночной обход. Обработчики добавляют потоки В и Г.
  'kb.quality',
  'kb.article_draft',
  'kb.release_draft',
  'kb.links',
  'maintenance.cleanup',
  // Сроки хранения данных клиентов (ТЗ 14.6; волна 7, T2): удаление вложений включено настройкой (миграция 0292).
  'retention.client_data',
  // Сигнал о действии администратора и сводка за неделю (план HDC2, 0.2; решение 0656).
  'ops.admin_action',
  'ops.admin_digest',
  'ops.heartbeat',
  'ops.watch',
  'outbox.dispatch',
  // Известные проблемы (веха M5c): машинный перевод публичного текста.
  'problems.broadcast',
  'problems.translate',
  'search.reconcile',
  // Полная переиндексация коллекций после смены словаря корней (проверка качества, Q18): отдельно от разбора очереди.
  'search.reindex',
  'search.sync',
  'tickets.minute',
  // Пересчёт сроков открытых обращений после правки графика и праздников (план HDR2, 0.3).
  'tickets.sla_recalc',
  'webhooks.dispatch',
] as const;
export type JobName = (typeof JOB_NAMES)[number];
export type JobData = Record<string, string | number | boolean | null>;

export const PGBOSS_SCHEMA = 'pgboss';

/** startAfterSeconds: отложенный старт (сторожевая проверка помощника через 60 секунд, план M5b, решение 5). */
/**
 * group: задачи одной группы фоновый процесс выполняет по одной (groupConcurrency pg-boss). Разбор событий канала
 * группирует по диалогу: сообщения одного чата разбираются по порядку (HDH1, Б5; решение 0600).
 */
export type JobOptions = { startAfterSeconds?: number; group?: string };

export interface JobQueue {
  send(name: JobName, data: JobData, opts?: JobOptions): Promise<void>;
}

/**
 * Настройки pg-boss под hub_app. Без миграций, без перестройки индексов и создания схемы: на это нужны права
 * владельца. Портал (sender) только ставит задачи; фоновый процесс (worker) ещё обслуживает очередь и расписания.
 */
export function bossOptions(connectionString: string, role: 'sender' | 'worker'): ConstructorOptions {
  const common: ConstructorOptions = {
    connectionString,
    schema: PGBOSS_SCHEMA,
    application_name: `hub-${role}`,
    migrate: false,
    createSchema: false,
    reindex: false,
  };
  return role === 'sender'
    ? { ...common, supervise: false, schedule: false, registerInstance: false, max: 2 }
    : { ...common, supervise: true, schedule: true, instanceName: 'worker', max: 5 };
}

/**
 * Поле данных задачи, по которому pg-boss держит одиночку (singletonKey), для каждой задачи явно (план HDC1, шаг 7;
 * разбор hdc К3). Раньше ключом становилось первое строковое поле из общего списка, и новое поле в данных молча меняло
 * защиту от повторов. Задачи вне таблицы ставятся без ключа.
 * Одна задача на файл или входящее письмо (exclusive); на решение одна ждущая и одна выполняемая (stately, kb.index).
 * Первая линия и разбор: одна ждущая и одна выполняемая на обращение (stately, план M5b, решения 5, 6). Проверка
 * качества и проверка ссылок (веха K5, решение 20): ключ по версии статьи. Расшифровка (веха C7): одна задача на строку.
 */
export const SINGLETON_FIELDS: Partial<Record<JobName, string>> = {
  'kb.quality': 'versionId',
  'kb.links': 'versionId',
  'attachment.scan': 'attachmentId',
  'ideas.scan': 'attachmentId',
  'channel.inbound': 'inboundId',
  'email.inbound': 'inboundId',
  'kb.scan': 'fileId',
  'kb.index': 'articleId',
  'kb.draft': 'articleId',
  'kb.translate': 'articleId',
  'kb.article_draft': 'articleId',
  'ideas.index': 'ideaId',
  'ideas.translate': 'ideaId',
  'ai.message_translation': 'translationId',
  'ai.reply_translation': 'translationId',
  'ai.thanks': 'messageId',
  'problems.broadcast': 'broadcastId',
  'ai.first_line': 'ticketId',
  'ai.triage': 'ticketId',
  // Сводка на строку запроса и кандидат на обращение (HDA1, решение 0564): без ключа stately держал одну задачу на всю
  // очередь и молча отбрасывал третью сводку; обход кандидатов ставил дубли.
  'ai.ticket_summary': 'summaryId',
  'ai.candidate': 'ticketId',
  // Тень свободного ответа одна на обращение (HDA2, М2): два ответа клиента подряд не дают двух заданий.
  'ai.free_answer': 'ticketId',
  'channel.transcribe': 'transcriptId',
};

/** Ключ одиночки задачи: строковое значение поля из SINGLETON_FIELDS или нет ключа. */
export function singletonKeyOf(name: JobName, data: JobData): string | undefined {
  const field = SINGLETON_FIELDS[name];
  const value = field ? data[field] : undefined;
  return typeof value === 'string' ? value : undefined;
}

/** Очередь поверх запущенного pg-boss. Ключ singletonKey: для одного объекта не больше одной задачи (политики exclusive и stately). */
export function createPgBossQueue(boss: PgBoss): JobQueue {
  return {
    async send(name, data, opts) {
      // Ключ по таблице SINGLETON_FIELDS. Ночной обход ссылок без версии идёт без ключа (short: не больше одного ждущего).
      const key = singletonKeyOf(name, data);
      await boss.send(name, data, { ...(key ? { singletonKey: key } : {}), ...(opts?.startAfterSeconds ? { startAfter: opts.startAfterSeconds } : {}), ...(opts?.group ? { group: { id: opts.group } } : {}) });
    },
  };
}

let override: JobQueue | null = null;
let configured: JobQueue | null = null;
let sender: Promise<{ boss: PgBoss; queue: JobQueue }> | null = null;

/** Очередь портала: свой небольшой pg-boss, запускается при первой постановке. */
function portalQueue() {
  sender ??= (async () => {
    const boss = new PgBoss(bossOptions(env.DATABASE_URL_APP, 'sender'));
    boss.on('error', (error) => console.error(`Очередь задач: ${error.message}`));
    await boss.start();
    return { boss, queue: createPgBossQueue(boss) };
  })().catch((error: unknown) => {
    sender = null;
    throw error;
  });
  return sender;
}

/** Ручной запрос перестройки и его аудит должны зафиксироваться одной транзакцией. */
export async function enqueueReindexTx(tx: Tx, collection: string): Promise<boolean> {
  const { boss } = await portalQueue();
  const id = await boss.send('search.reindex', { collections: collection }, { db: fromDrizzle(tx, sql) });
  return id !== null;
}

/** Ставит задачу с передачей сбоя вызывающему, если его операция должна сохранить возможность повтора. */
export async function enqueueRequired(name: JobName, data: JobData, opts?: JobOptions): Promise<void> {
  await (override ?? configured ?? (await portalQueue()).queue).send(name, data, opts);
}

/**
 * Ставит задачу. Ошибка постановки пишется в журнал процесса и не роняет запрос: зависшую загрузку
 * найдёт обход attachment.sweep раз в минуту. В журнал попадают только имя задачи и идентификатор.
 */
export async function enqueue(name: JobName, data: JobData, opts?: JobOptions): Promise<void> {
  try {
    await enqueueRequired(name, data, opts);
  } catch (error) {
    // Тот же журнал процесса, что у сбоев событий (план HDC1, шаг 7; К4): сигнал по сбоям постановки собирается одинаково.
    logEvent('error', 'job.enqueue_failed', { name, id: singletonKeyOf(name, data) ?? null, error: error instanceof Error ? error.name : 'ошибка' });
  }
}

/** Очередь процесса: фоновый процесс ставит задачи через свой pg-boss. */
export function setJobQueue(queue: JobQueue | null): void {
  configured = queue;
}

/** Тесты подменяют очередь (null возвращает настоящую). */
export function setJobQueueForTests(queue: JobQueue | null): void {
  override = queue;
}

/** Очередь в памяти для тестов. */
export class MemoryJobQueue implements JobQueue {
  readonly sent: { name: JobName; data: JobData; opts?: JobOptions }[] = [];

  async send(name: JobName, data: JobData, opts?: JobOptions): Promise<void> {
    this.sent.push({ name, data, opts });
  }
}
