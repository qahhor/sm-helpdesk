import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { type ContactDirectory, contacts, deleteInBatches, enqueue, mailAccessAllowed, threadSender } from '@/modules/hdc/api';
import { replyAddress, replyConfigOf } from '../inbound/reply-address';
import { type MailData, type MailPayload, type MailTemplate, renderMail } from '../mail/render';
import { type DeliveryEvent, type EmailProvider, getEmailProvider } from '../provider';
import { MailError } from '../resend';
import { outbox, suppressions } from '../schema';
import { getAppPushSender } from '../app-push';
import { getTelegramBot, TelegramError } from '../telegram';
import { recordThreadTx } from './inbound';
import { unreadCountOfTx } from './notifications';
import { oncallEmails, shownSupportAddress } from './mail-settings';
import { isTelegramPayload, telegramNoticeText } from './telegram-text';

// Модуль hdn, слой core: очередь исходящих (FR-NT-09, решения 1-3 вехи M4).
// Строка ставится в транзакции действия (enqueueTx). Отправка в три шага: короткая транзакция захватывает пачку
// строк (FOR UPDATE SKIP LOCKED, попытка +1, срок захвата 5 минут), письмо уходит вне транзакции с ключом
// идемпотентности строки, итог пишется отдельной транзакцией. Процесс упал после отправки: строка вернётся после
// срока захвата, а сервис не отправит повтор с тем же ключом.

/** Паузы перед повторами после сбоя, минут. После шестой неудачи строка получает failed. */
export const OUTBOX_RETRY_MINUTES = [1, 5, 15, 60, 240] as const;
export const OUTBOX_MAX_ATTEMPTS = OUTBOX_RETRY_MINUTES.length + 1;
const LEASE_MS = 5 * 60_000;
const BATCH = 50;
const MINUTE = 60_000;
/** Письма клиенту об обращении: на них отвечают, ответ попадает в обращение. */
const CLIENT_REPLY_TEMPLATES = new Set(['ticket_created', 'ticket_reply', 'ticket_status', 'ticket_resolved', 'waiting_reminder', 'unidentified_ack', 'problem_update']);

export type OutboxItem = {
  /** app: событие push в приложении Smartup через сервер Smartup (план MOB1). */
  channel: 'email' | 'telegram' | 'app';
  recipient: { kind: 'user'; userId: string } | { kind: 'oncall' };
  template: MailTemplate;
  /** Данные шаблона. Ссылка, начинающаяся с "/", получает адрес портала и язык получателя при отправке. */
  payload: MailPayload;
  ticketId?: string;
  messageId?: string;
  /** Язык обращения: письмо уходит на языке получателя, а если он не выбран, на этом. */
  locale?: Locale;
  /** Путь настроек уведомлений для отключаемого письма ("/settings" или "/agent/account"). */
  settingsPath?: string;
  /**
   * Письмо запасное к строке Telegram с этим идентификатором (решение 0036, пункт 3): ждёт TELEGRAM_FALLBACK_MINUTES
   * и уходит, только если строка Telegram не отправлена.
   */
  fallbackFor?: string;
  /** Организация обращения у строки app: по ней в момент отправки находится сервер Smartup (план MOB1). */
  orgId?: string;
};

/** Сколько минут запасное письмо ждёт сообщения в Telegram. */
export const TELEGRAM_FALLBACK_MINUTES = 5;

/** Сообщение в служебный чат дежурных (решение 8). null: чат не настроен, сообщение пропускается. */
export type OncallSender = { send(text: string): Promise<void> };

export async function enqueueTx(tx: Tx, item: OutboxItem): Promise<string> {
  if (item.payload.template !== item.template) throw new Error('очередь: шаблон не совпадает с данными');
  // Идентификатор задаёт приложение: под клиентом строка очереди не читается, RETURNING ей недоступен.
  const outboxId = randomUUID();
  if (item.channel === 'app' && (item.recipient.kind !== 'user' || !item.orgId || !item.ticketId)) throw new Error('очередь: событие приложения без человека, организации или обращения');
  // В строке Telegram и приложения текст ответа сотрудника не хранится: в сообщение он не идёт (FR-NT-15, решение 2
  // вехи M4b; план MOB1). Строке приложения нужна организация обращения: по ней находится сервер Smartup.
  const short = item.channel === 'telegram' || item.channel === 'app';
  const stripped = short && 'body' in item.payload ? { ...item.payload, body: '' } : item.payload;
  const payload = item.channel === 'app' ? { ...stripped, orgId: item.orgId } : stripped;
  await tx.insert(outbox).values({
    outboxId,
    channel: item.channel,
    recipientKind: item.recipient.kind,
    recipientUserId: item.recipient.kind === 'user' ? item.recipient.userId : null,
    template: item.template,
    locale: item.locale ?? null,
    settingsPath: item.settingsPath ?? null,
    payload: payload as unknown as Record<string, unknown>,
    ticketId: item.ticketId ?? null,
    messageId: item.messageId ?? null,
    ...(item.fallbackFor
      ? { fallbackFor: item.fallbackFor, nextAttemptOn: sql`now() + make_interval(mins => ${TELEGRAM_FALLBACK_MINUTES})` }
      : {}),
  });
  return outboxId;
}

/** Будит отправку после фиксации. Сбой постановки не бросает: строку подберёт задача раз в минуту. */
export async function wakeOutbox(): Promise<void> {
  await enqueue('outbox.dispatch', {});
}

/**
 * Сообщение в диалог канала (веха C0, план C0, решение 12): ответ сотрудника (channel_reply, текст из сообщения
 * обращения при отправке) или сообщение бота (channel_notice: номер обращения, вопрос с кнопками, отказ). Ставится в
 * транзакции действия. Строки одного диалога уходят по порядку (claimBatch).
 */
export type ThreadItem = {
  channel: 'telegram' | 'whatsapp' | 'webchat' | 'test';
  threadId: string;
  template: 'channel_reply' | 'channel_notice';
  payload: Record<string, unknown>;
  ticketId?: string;
  messageId?: string;
  locale?: Locale;
};

/** Есть ли в диалоге сообщение бота этого вида по обращению после момента since (WhatsApp: шаблон "есть ответ"). */
export async function threadNoticeSinceTx(tx: Tx, input: { threadId: string; ticketId: string; notice: string; since: Date | null }): Promise<boolean> {
  const rows = await tx
    .select({ outboxId: outbox.outboxId })
    .from(outbox)
    .where(
      and(
        eq(outbox.threadId, input.threadId),
        eq(outbox.ticketId, input.ticketId),
        eq(outbox.template, 'channel_notice'),
        sql`${outbox.payload} ->> 'notice' = ${input.notice}`,
        ...(input.since ? [gt(outbox.createdOn, input.since)] : []),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Окно канала снова открыто (WhatsApp: клиент написал, веха C5, SC5): ждущие ответы диалога возвращаются в очередь по
 * порядку, не больше max последних и не старше maxAgeDays; остальные пропускаются (они есть в портале и в письме).
 * max 0: все ждущие пропускаются (написал уже другой человек, отвязка). Возвращает число выпущенных.
 */
export async function releaseWaitingTx(tx: Tx, threadId: string, opts: { max: number; maxAgeDays: number }): Promise<number> {
  const waiting = await tx
    .select({ outboxId: outbox.outboxId, createdOn: outbox.createdOn })
    .from(outbox)
    .where(and(eq(outbox.threadId, threadId), eq(outbox.status, 'waiting')))
    .orderBy(asc(outbox.createdOn), asc(outbox.outboxId))
    .limit(200);
  if (waiting.length === 0) return 0;
  const border = Date.now() - opts.maxAgeDays * 86_400_000;
  const fresh = waiting.filter((w) => w.createdOn.getTime() >= border);
  const release = opts.max > 0 ? fresh.slice(-opts.max).map((w) => w.outboxId) : [];
  const drop = waiting.map((w) => w.outboxId).filter((id) => !release.includes(id));
  if (release.length > 0) await tx.update(outbox).set({ status: 'queued', nextAttemptOn: sql`now()`, lastError: null }).where(inArray(outbox.outboxId, release));
  if (drop.length > 0) await tx.update(outbox).set({ status: 'skipped', lastError: 'window_expired' }).where(inArray(outbox.outboxId, drop));
  return release.length;
}

export async function enqueueThreadTx(tx: Tx, item: ThreadItem): Promise<string> {
  // Идентификатор задаёт база (uuidv7, растёт в пределах сеанса): строки одной транзакции с одинаковым created_on уходят
  // в порядке постановки, "создано обращение" раньше "файл слишком большой" (проверка C0). Строку ставят только
  // сотрудник и система, им RETURNING доступен.
  const [row] = await tx
    .insert(outbox)
    .values({
    channel: item.channel,
    recipientKind: 'thread',
    threadId: item.threadId,
    template: item.template,
    locale: item.locale ?? null,
    payload: { ...item.payload, template: item.template },
    ticketId: item.ticketId ?? null,
    messageId: item.messageId ?? null,
    })
    .returning({ outboxId: outbox.outboxId });
  if (!row) throw new Error('очередь: строка диалога не поставлена');
  return row.outboxId;
}

/** Одна постановка для всей подписки. Версия уже прошла проверку формата в редакторе релиза. */
export async function enqueueReleaseMailTx(tx: Tx, recipients: string[], releaseId: string, version: string): Promise<void> {
  if (!recipients.length) return;
  const mail: MailPayload = { template: 'release_published', releaseId, version, url: `/help/releases/${version}` };
  await tx.execute(sql`insert into ${outbox} (channel, recipient_kind, recipient_user_id, template, settings_path, payload)
    select 'email', 'user', u::uuid, 'release_published', '/help/releases', ${JSON.stringify(mail)}::jsonb
    from jsonb_array_elements_text(${JSON.stringify(recipients)}::jsonb) as addresses(u)`);
}

type Row = typeof outbox.$inferSelect;
/** messageId: наш Message-ID первого письма строки, для цепочки ответов (решение 20). */
type Outcome =
  | { kind: 'sent'; externalId: string; recipient: string; messageId?: string }
  | { kind: 'skipped' }
  | { kind: 'error'; error: string }
  /** Канал просит подождать: попытка не тратится (19.7). */
  | { kind: 'retry'; retryAfterMs: number }
  /** Канал больше не доставит в диалог: без повторов, причина видна сотруднику. */
  | { kind: 'blocked'; reason: string }
  /** Ответ ждёт окна канала (WhatsApp, веха C5): строка в waiting, запасное письмо уходит как к недоставленной. */
  | { kind: 'wait' };

/** Код ошибки без адреса, темы и текста письма (проверка main, Q16). */
function errorCode(error: unknown): string {
  if (error instanceof MailError || error instanceof TelegramError) return error.status === null ? 'нет ответа' : `код ${error.status}`;
  return error instanceof Error ? error.name : 'ошибка';
}

/** Ссылки вида "/tickets/1042" получают адрес портала и язык получателя. */
function absolute(payload: Record<string, unknown>, hubUrl: string, locale: Locale): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) out[key] = (key === 'url' || key.endsWith('Url')) && typeof value === 'string' && value.startsWith('/') ? `${hubUrl}/${locale}${value}` : value;
  return out;
}

/**
 * Сообщение клиенту в Telegram основным ботом портала (план M4b, решения 1, 2 и 5). Чат и язык берутся в момент
 * отправки: отвязал или заблокировал бота, строка пропускается. Ответ 403 значит, что человек заблокировал бота:
 * привязка получает отметку, повторов нет. Остальные сбои (429, нет ответа) уходят в обычные повторы очереди.
 */
async function deliverTelegram(row: Row, run: RunMemo): Promise<Outcome> {
  const bot = getTelegramBot();
  const payload = row.payload as unknown as MailPayload;
  if (!bot.enabled || !row.recipientUserId || !isTelegramPayload(payload)) return { kind: 'skipped' };
  const chat = await run.telegramChat(row.recipientUserId);
  if (!chat) return { kind: 'skipped' };
  const notice = telegramNoticeText(payload, chat.locale ?? row.locale ?? 'ru', getEnv().HUB_URL);
  try {
    await bot.sendMessage(chat.chatId, notice.text, { linkButton: notice.button, ...(notice.choices ? { choices: notice.choices } : {}) });
  } catch (error) {
    if (!(error instanceof TelegramError) || error.status !== 403) throw error;
    await contacts().markTelegramBlocked(chat.chatId);
    return { kind: 'skipped' };
  }
  return { kind: 'sent', externalId: `telegram-${row.outboxId}`, recipient: 'telegram' };
}

/**
 * Событие push в приложении Smartup (план MOB1, решение 0410): на адрес сервера Smartup организации, человек назван
 * своей учётной записью там. Сервер, адрес и секрет берутся в момент отправки: убрали адрес или учётную запись,
 * строка пропускается. 404 и 410: у человека нет устройства, пропуск. Сбой связи, 429 и 5xx: обычные повторы.
 */
const OUTBOX_ACTOR = { type: 'system', job: 'outbox.dispatch' } as const;

async function deliverApp(row: Row, run: RunMemo): Promise<Outcome> {
  const payload = row.payload as unknown as MailPayload & { orgId?: unknown };
  if (!row.recipientUserId || typeof payload.orgId !== 'string' || !isTelegramPayload(payload)) return { kind: 'skipped' };
  const target = await contacts().appPushTarget(row.recipientUserId, payload.orgId);
  if (!target) return { kind: 'skipped' };
  const locale = (row.locale ?? 'ru') as Locale;
  const hubUrl = getEnv().HUB_URL;
  const notice = telegramNoticeText(payload, locale, hubUrl);
  const [title = '', body = ''] = notice.text.split('\n');
  const now = new Date();
  const result = await getAppPushSender().send({
    url: target.pushUrl,
    secret: target.secret,
    now,
    event: {
      id: row.outboxId,
      event: 'ticket.notice',
      server: target.serverCode,
      subject: target.subject,
      kind: payload.template,
      ticket: { number: payload.number, title: title.replace(/^SUP-\d+ · /, '') },
      text: { title, body },
      locale,
      unread: await run.unread(row.recipientUserId),
      // Страница обращения в приложении: токен контекста приложение добавляет само (#ctx=...).
      url: `${hubUrl}/${locale}/m/report?mode=ticket&n=${payload.number}`,
      sentAt: now.toISOString(),
    },
  });
  if (result.kind === 'sent') return { kind: 'sent', externalId: `app-${row.outboxId}`, recipient: 'app' };
  if (result.kind === 'no_device') return { kind: 'skipped' };
  if (result.kind === 'retry') return { kind: 'error', error: result.status === null ? 'нет ответа' : `код ${result.status}` };
  return { kind: 'blocked', reason: `код ${result.status}` };
}

/** Строка диалога канала: отправляет модуль каналов через интерфейс hdc (веха C0). */
async function deliverThread(row: Row): Promise<Outcome> {
  if (!row.threadId) return { kind: 'skipped' };
  const result = await threadSender().send({
    outboxId: row.outboxId,
    threadId: row.threadId,
    ticketId: row.ticketId,
    messageId: row.messageId,
    template: row.template,
    payload: row.payload,
    locale: row.locale ?? null,
  });
  if (result.kind === 'sent') return { kind: 'sent', externalId: result.externalId, recipient: row.channel };
  return result;
}

/** Одно чтение на запуск: значение запоминается вместе с ожиданием, одновременные отправки ждут один запрос. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => {
    if (!value) {
      const loading = load();
      value = loading;
      // Отказ не запоминается: иначе одно неудачное чтение провело бы через ошибку всю очередь запуска.
      loading.catch(() => {
        if (value === loading) value = undefined;
      });
    }
    return value;
  };
}

/** То же по ключу: адрес и чат получателя читаются один раз на запуск, сколько бы писем ему ни шло. */
function oncePerKey<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const values = new Map<string, Promise<T>>();
  return (key) => {
    let value = values.get(key);
    if (!value) {
      const loading = load(key);
      values.set(key, (value = loading));
      loading.catch(() => {
        if (values.get(key) === loading) values.delete(key);
      });
    }
    return value;
  };
}

/**
 * Память одного запуска отправки (аудит 23.11.2026, находка P7): настройки и адреса получателей раньше читались
 * на каждое письмо. Живёт один запуск, не дольше бюджета времени: изменение адреса или настройки подхватит следующий.
 */
type RunMemo = {
  mailRecipient: ContactDirectory['mailRecipient'];
  telegramChat: ContactDirectory['telegramChat'];
  supportAddress: () => Promise<string | null>;
  oncallEmails: () => Promise<string[]>;
  oncall: () => Promise<OncallSender | null>;
  /** Число непрочитанных уведомлений портала для значка приложения (план MOB1): после отметок этого запуска. */
  unread: (userId: string) => Promise<number>;
  /** Адрес в списке подавления (план HDN1, Е): читается один раз на адрес за запуск, как адрес получателя. */
  suppressed: (address: string) => Promise<boolean>;
};

function runMemo(oncall: OncallSender | null | undefined): RunMemo {
  return {
    mailRecipient: oncePerKey((userId) => contacts().mailRecipient(userId)),
    telegramChat: oncePerKey((userId) => contacts().telegramChat(userId)),
    supportAddress: once(shownSupportAddress),
    oncallEmails: once(oncallEmails),
    // Бот и чат дежурных берутся из настроек в момент отправки (решение 8), только если такие строки есть.
    oncall: once(async () => (oncall !== undefined ? oncall : (await import('./oncall')).oncallSender())),
    // Не запоминается: несколько событий одному человеку в запуске несут растущее число.
    unread: (userId) => unreadCountOfTx(OUTBOX_ACTOR, userId),
    suppressed: oncePerKey(isSuppressed),
  };
}

async function deliver(row: Row, provider: EmailProvider, run: RunMemo): Promise<Outcome> {
  const env = getEnv();
  // Письмо ждало в очереди: получатель мог потерять доступ к тому, о чём оно (W15, строка A2.2). Правило даёт модуль
  // объекта через hdc; шаблон без проверки идёт как раньше. Отказ это пропуск строки, а не ошибка с повтором.
  if (row.recipientKind === 'thread') return deliverThread(row);
  if (row.recipientKind === 'user' && row.recipientUserId) {
    const allowed = await mailAccessAllowed({ template: row.template, userId: row.recipientUserId, payload: row.payload, ticketId: row.ticketId, messageId: row.messageId });
    if (!allowed) return { kind: 'skipped' };
  }
  if (row.channel === 'telegram' && row.recipientKind === 'user') return deliverTelegram(row, run);
  if (row.channel === 'app') return deliverApp(row, run);
  if (row.channel === 'telegram') {
    const oncall = await run.oncall();
    if (!oncall) return { kind: 'skipped' };
    const { oncallTelegramText } = await import('./oncall-text');
    await oncall.send(oncallTelegramText(row.payload, env.HUB_URL));
    return { kind: 'sent', externalId: `telegram-${row.outboxId}`, recipient: 'oncall' };
  }
  let targets: { address: string; locale: Locale }[];
  if (row.recipientKind === 'user' && row.recipientUserId) {
    const to = await run.mailRecipient(row.recipientUserId);
    targets = to ? [{ address: to.address, locale: to.locale ?? row.locale ?? 'ru' }] : [];
  } else targets = (await run.oncallEmails()).map((address) => ({ address, locale: row.locale ?? 'ru' }));
  if (targets.length === 0) return { kind: 'skipped' };
  // Адреса, которые не принимают письма (план HDN1, Е): письмо на них не уходит. Все адреса строки в списке: строка
  // в ошибках доставки с причиной suppressed, без повторов; сотрудник видит у сообщения "письмо не доставлено".
  const blocked = await Promise.all(targets.map((t) => run.suppressed(t.address.toLowerCase())));
  if (blocked.some(Boolean)) targets = targets.filter((_, i) => !blocked[i]);
  if (targets.length === 0) return { kind: 'blocked', reason: 'suppressed' };
  const supportAddress = await run.supportAddress();
  const reply = replyConfigOf(env);
  const domain = reply?.domain ?? env.HUB_DOMAIN;
  // Ответ на письмо об обращении попадает в обращение: адрес подписан для пары обращение и получатель (FR-NT-06).
  const number = typeof row.payload.number === 'number' ? row.payload.number : null;
  const replyTo =
    reply && number && row.ticketId && row.recipientKind === 'user' && row.recipientUserId && CLIENT_REPLY_TEMPLATES.has(row.template)
      ? replyAddress(number, row.recipientUserId, reply)
      : undefined;
  let externalId = '';
  // Ошибка одного адреса не останавливает остальные (M4, мелкое 4): строка уйдёт в повтор, уже отправленные адреса
  // сервис не повторит по тому же ключу.
  let failure: unknown = null;
  for (const [index, target] of targets.entries()) {
    try {
      const data = {
        ...absolute(row.payload, env.HUB_URL, target.locale),
        hubUrl: env.HUB_URL,
        supportAddress,
        settingsUrl: row.settingsPath ? `${env.HUB_URL}/${target.locale}${row.settingsPath}` : null,
      } as unknown as MailData;
      // Ссылка "Отписаться" в почтовой программе (план HDN1, часть Ж; RFC 2369): письму пользователю - страница его
      // настроек уведомлений (своя у письма, иначе профиль). Письмам дежурным и проверочным заголовок не нужен.
      // Отписка в одно нажатие без входа (RFC 8058) не сделана: она меняет настройку не из сессии (вопрос владельцу).
      const unsubscribe = row.recipientKind === 'user' ? `<${env.HUB_URL}/${target.locale}${row.settingsPath ?? (row.template.startsWith('staff_') ? '/agent/account' : '/settings')}>` : null;
      const mail = await renderMail(row.template as MailTemplate, target.locale, data);
      const key = index === 0 ? row.outboxId : `${row.outboxId}-${index}`;
      const result = await provider.send(
        {
          to: target.address,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          ...(replyTo ? { replyTo } : {}),
          headers: {
            // Наши письма не ждут автоответов (решение 17), у письма свой Message-ID для цепочки (решение 20).
            'Auto-Submitted': 'auto-generated',
            'X-Auto-Response-Suppress': 'All',
            'Message-ID': `<${key}@${domain}>`,
            ...(unsubscribe ? { 'List-Unsubscribe': unsubscribe } : {}),
          },
        },
        key,
      );
      if (index === 0) externalId = result.providerId;
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return { kind: 'sent', externalId, recipient: targets.map((t) => t.address).join(', ').slice(0, 320), messageId: `<${row.outboxId}@${domain}>` };
}

/** Окно счёта сбоев отправки для наблюдения и сигнала дежурным. */
export const OUTBOX_FAILED_WINDOW_MS = 60 * 60_000;

/**
 * Сбой отправки самого портала: строка исчерпала повторы и не ушла (sent_on пуст). Отказ почтового сервера у уже
 * отправленного письма сюда не входит: его видно на обращении отметкой "Письмо не доставлено" (ТЗ 13.8).
 */
// Письмо на адрес из списка подавления (план HDN1, Е) не сбой портала: сигнал дежурным о нём не растёт.
const dispatchFailed = (since: Date) => and(eq(outbox.status, 'failed'), isNull(outbox.sentOn), gt(outbox.modifiedOn, since), sql`${outbox.lastError} is distinct from 'suppressed'`);

/**
 * Состояние очереди для наблюдения (аудит 23.11.2026, O1): сколько строк ждёт, сколько не отправлено за последний час
 * и сколько секунд ждёт самая старая строка, срок отправки которой уже наступил. Пауза перед повтором задержкой не
 * считается; старые сбои из счёта уходят, иначе событие предупреждало бы вечно (итоговая проверка W0, I2).
 */
export async function outboxState(actor: SystemActor, now: Date): Promise<{ queued: number; failed: number; lagSec: number }> {
  const since = new Date(now.getTime() - OUTBOX_FAILED_WINDOW_MS);
  const rows = await withActor(actor, (tx) =>
    tx
      .select({
        queued: sql<number>`count(*) filter (where ${outbox.status} = 'queued')::int`,
        failed: sql<number>`count(*) filter (where ${outbox.status} = 'failed')::int`,
        oldest: sql<string | null>`min(${outbox.nextAttemptOn}) filter (where ${outbox.status} = 'queued' and ${outbox.nextAttemptOn} <= ${now})::text`,
      })
      .from(outbox)
      .where(or(eq(outbox.status, 'queued'), dispatchFailed(since))),
  );
  const row = rows[0];
  const lagSec = row?.oldest ? Math.max(0, Math.round((now.getTime() - new Date(row.oldest).getTime()) / 1000)) : 0;
  return { queued: row?.queued ?? 0, failed: row?.failed ?? 0, lagSec };
}

/** Сообщения, отправка которых исчерпала повторы, с этого времени. */
export async function outboxFailedSince(actor: SystemActor, since: Date): Promise<number> {
  const rows = await withActor(actor, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(outbox).where(dispatchFailed(since)));
  return rows[0]?.n ?? 0;
}

/** Строка, к которой письмо запасное (Telegram или диалог канала), уже ушла. */
async function primaryDelivered(actor: SystemActor, outboxId: string): Promise<boolean> {
  const rows = await withActor(actor, (tx) => tx.select({ status: outbox.status }).from(outbox).where(eq(outbox.outboxId, outboxId)).limit(1));
  const status = rows[0]?.status;
  return status === 'sent' || status === 'delivered' || status === 'read';
}

/** Одновременных отправок в одном запуске. Больше не нужно: почтовый сервис ограничивает частоту запросов. */
const DISPATCH_CONCURRENCY = 4;
/** Бюджет времени запуска: задача по расписанию идёт раз в минуту, следующий запуск не должен догнать этот. */
const DISPATCH_BUDGET_MS = 50_000;

/** stopped: процесс останавливается; запуск прекращает работу между строками и возвращает нетронутые в очередь. */
export type DispatchOptions = { budgetMs?: number; concurrency?: number; clock?: () => number; stopped?: () => boolean };

/**
 * Отправляет очередь: берёт пачку, шлёт несколько писем одновременно и повторяет, пока очередь не опустеет или не
 * кончится бюджет времени (аудит 23.11.2026, находка P7: раньше одна пачка в 50 писем на запуск, 3000 в час).
 * Строки, взятые в пачку, но не начатые до конца бюджета, возвращаются в очередь без потраченной попытки и без
 * отсрочки: срок захвата иначе держал бы их 5 минут (M4, мелкое 2).
 */
export async function dispatchOutbox(
  actor: SystemActor,
  now: Date,
  provider?: EmailProvider,
  oncall?: OncallSender | null,
  opts: DispatchOptions = {},
): Promise<{ sent: number; failed: number; skipped: number }> {
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? DISPATCH_BUDGET_MS);
  const concurrency = Math.max(1, opts.concurrency ?? DISPATCH_CONCURRENCY);
  // Время вышло или процесс останавливается: новые строки не начинаются.
  const done = () => clock() >= deadline || opts.stopped?.() === true;
  const result = { sent: 0, failed: 0, skipped: 0 };
  const run = runMemo(oncall);
  let email: EmailProvider | undefined = provider;

  while (!done()) {
    // Срок попытки сравнивается с текущим временем, а не с началом запуска: запуск идёт до 50 секунд, и строка,
    // записанная после его начала (ответ в канал во время волны писем), иначе ждала бы конца запуска (проверка
    // 08.12.2026). Время запуска из будущего (повторы в тестах) остаётся как есть.
    const claimed = await claimBatch(actor, now, new Date(Math.max(now.getTime(), Date.now())));
    if (claimed.length === 0) break;
    email ??= await getEmailProvider();
    const mailer = email;
    const untouched: string[] = [];
    // Общая очередь прохода: каждый из исполнителей берёт следующую строку, пока есть время.
    const drain = async (waiting: Row[]) => {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, waiting.length) }, async () => {
          for (let row = waiting.shift(); row; row = waiting.shift()) {
            if (done()) untouched.push(row.outboxId);
            else await sendRow(actor, now, row, mailer, run, result);
          }
        }),
      );
    };
    // Запасные письма идут вторым проходом: к этому времени итог сообщения Telegram из той же пачки уже записан,
    // и письмо не уходит вместе с ним (итоговая проверка волны 2).
    await drain(claimed.filter((row) => !row.fallbackFor));
    await drain(claimed.filter((row) => row.fallbackFor));
    if (untouched.length > 0) {
      await withActor(actor, (tx) =>
        tx
          .update(outbox)
          .set({ attempts: sql`${outbox.attempts} - 1`, nextAttemptOn: now })
          .where(and(inArray(outbox.outboxId, untouched), eq(outbox.status, 'queued'))),
      );
      break;
    }
  }
  return result;
}

/**
 * Захват пачки: строки помечаются попыткой и сроком захвата, другой запуск их не возьмёт. Срок попытки сравнивается с
 * концом миллисекунды eligibleAt: время в базе точнее, и строка, записанная в ту же миллисекунду, иначе ждала бы
 * следующего запуска. Строки диалогов каналов берутся первыми (проверка 08.12.2026): клиент ждёт ответа бота или
 * сотрудника в мессенджере, а волна писем сотрудникам (нарушение сроков сотни обращений в начале рабочего дня) иначе
 * держала их по сроку попытки дольше 30 секунд.
 */
async function claimBatch(actor: SystemActor, now: Date, eligibleAt: Date): Promise<Row[]> {
  return withActor(actor, async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.status, 'queued'),
          // Срок попытки новая строка получает по часам базы (now() при записи), а часы приложения могут отставать от
          // них на миллисекунды: другой узел, а на Windows Date.now() идёт с шагом системного таймера. По отстающим
          // часам только что записанная строка была бы "из будущего" и ждала следующего запуска, поэтому "сейчас"
          // берётся и по часам базы (план HO1, часть Д; тест hdn-outbox-clock).
          sql`${outbox.nextAttemptOn} < greatest(${new Date(eligibleAt.getTime() + 1).toISOString()}::timestamptz, clock_timestamp())`,
          // Диалог канала (веха C0, решение 12): строка не берётся, пока в её диалоге ждёт более ранняя (в том числе
          // захваченная другим запуском или ждущая повтора). Так сообщения одного диалога не уходят вперемешку.
          sql`(${outbox.threadId} is null or not exists (
            select 1 from hdn_outbox earlier
            where earlier.thread_id = ${outbox.threadId} and earlier.status = 'queued'
              and (earlier.created_on, earlier.outbox_id) < (${outbox.createdOn}, ${outbox.outboxId})))`,
        ),
      )
      .orderBy(sql`${outbox.threadId} is null`, asc(outbox.nextAttemptOn))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return [];
    await tx
      .update(outbox)
      .set({ attempts: sql`${outbox.attempts} + 1`, nextAttemptOn: new Date(now.getTime() + LEASE_MS) })
      .where(inArray(outbox.outboxId, rows.map((r) => r.outboxId)));
    return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
  });
}

/** Отправка одной строки и запись итога. Ошибка остаётся в строке: остальные письма пачки идут дальше. */
async function sendRow(actor: SystemActor, now: Date, row: Row, email: EmailProvider, run: RunMemo, result: { sent: number; failed: number; skipped: number }): Promise<void> {
  let outcome: Outcome;
  try {
    // Запасное письмо не нужно, если сообщение в Telegram уже ушло.
    outcome = row.fallbackFor && (await primaryDelivered(actor, row.fallbackFor)) ? { kind: 'skipped' } : await deliver(row, email, run);
  } catch (error) {
    outcome = { kind: 'error', error: errorCode(error) };
  }
  // Итог пишется только в строку, которая ещё ждёт: если срок захвата истёк и строку отметил другой процесс,
  // его запись не перетирается (M4, мелкое 2).
  const queuedRow = and(eq(outbox.outboxId, row.outboxId), eq(outbox.status, 'queued'));
  await withActor(actor, async (tx) => {
    if (outcome.kind === 'sent') {
      result.sent++;
      const marked = await tx
        .update(outbox)
        // Не раньше записи строки: строку, записанную после начала запуска, запуск тоже отправляет.
        .set({ status: 'sent', externalId: outcome.externalId, recipient: outcome.recipient, sentOn: row.createdOn > now ? row.createdOn : now, lastError: null })
        .where(queuedRow)
        .returning({ outboxId: outbox.outboxId });
      // Ответ на наше письмо без адреса ответа найдёт обращение по In-Reply-To (решение 20, итоговая проверка M4).
      if (marked.length > 0 && row.ticketId && outcome.messageId) await recordThreadTx(tx, { ticketId: row.ticketId, messageId: outcome.messageId, direction: 'out' });
    } else if (outcome.kind === 'skipped') {
      result.skipped++;
      await tx.update(outbox).set({ status: 'skipped' }).where(queuedRow);
    } else if (outcome.kind === 'retry') {
      // Канал просит подождать ("слишком часто"): попытка возвращается, строка ждёт указанное время (19.7).
      const pause = Math.min(Math.max(outcome.retryAfterMs, 1000), 60 * MINUTE);
      await tx
        .update(outbox)
        .set({ attempts: sql`greatest(${outbox.attempts} - 1, 0)`, lastError: 'retry_after', nextAttemptOn: new Date(now.getTime() + pause) })
        .where(queuedRow);
    } else if (outcome.kind === 'wait') {
      result.skipped++;
      await tx.update(outbox).set({ status: 'waiting', attempts: sql`greatest(${outbox.attempts} - 1, 0)`, lastError: 'window_closed' }).where(queuedRow);
    } else if (outcome.kind === 'blocked') {
      result.failed++;
      await tx.update(outbox).set({ status: 'failed', lastError: outcome.reason.slice(0, 500) }).where(queuedRow);
    } else if (row.attempts >= OUTBOX_MAX_ATTEMPTS) {
      result.failed++;
      await tx.update(outbox).set({ status: 'failed', lastError: outcome.error }).where(queuedRow);
    } else {
      const pause = OUTBOX_RETRY_MINUTES[row.attempts - 1] ?? OUTBOX_RETRY_MINUTES[OUTBOX_RETRY_MINUTES.length - 1];
      await tx
        .update(outbox)
        .set({ lastError: outcome.error, nextAttemptOn: new Date(now.getTime() + pause * MINUTE) })
        .where(queuedRow);
    }
  });
}

/** Адрес (строчными буквами) в списке подавления. Один запрос по первичному ключу. */
async function isSuppressed(address: string): Promise<boolean> {
  const rows = await withActor(OUTBOX_ACTOR, (tx) => tx.select({ address: suppressions.address }).from(suppressions).where(eq(suppressions.address, address)).limit(1));
  return rows.length > 0;
}

/**
 * Адрес письма в список подавления. Адрес берётся из строки очереди: у письма пользователю он один. Письмо дежурным с
 * несколькими адресами в список не ставится: событие не говорит, какой адрес вернул письмо, а адреса дежурных задаёт
 * администратор. Повторное событие обновляет причину и текст.
 */
async function suppressTx(tx: Tx, event: DeliveryEvent): Promise<void> {
  const [row] = await tx.select({ outboxId: outbox.outboxId, recipient: outbox.recipient, kind: outbox.recipientKind }).from(outbox).where(eq(outbox.externalId, event.emailId)).limit(1);
  const address = row?.recipient?.trim().toLowerCase();
  if (!row || row.kind !== 'user' || !address || address.includes(',') || !address.includes('@') || address.length > 320) return;
  const values = { reason: event.status === 'complained' ? ('complaint' as const) : ('bounce' as const), detail: event.reason?.slice(0, 500) ?? null, sourceOutboxId: row.outboxId };
  await tx.insert(suppressions).values({ address, ...values }).onConflictDoUpdate({ target: suppressions.address, set: values });
}

/** События доставки (решение 21): статус строки по идентификатору письма у сервиса. */
export async function recordDelivery(actor: SystemActor, event: DeliveryEvent): Promise<void> {
  await withActor(actor, async (tx) => {
    const byId = eq(outbox.externalId, event.emailId);
    switch (event.status) {
      case 'sent':
        return;
      case 'delivered':
        await tx.update(outbox).set({ status: 'delivered' }).where(and(byId, inArray(outbox.status, ['queued', 'sent'])));
        return;
      case 'delayed':
        await tx.update(outbox).set({ lastError: 'delayed' }).where(and(byId, eq(outbox.status, 'sent')));
        return;
      default:
        // Постоянная недоставка и жалоба: адрес в список подавления (план HDN1, Е). Временная недоставка нет.
        if (event.status === 'complained' || (event.status === 'bounced' && event.permanent === true)) await suppressTx(tx, event);
        await tx
          .update(outbox)
          .set({ status: 'failed', lastError: `${event.status}${event.reason ? `: ${event.reason}` : ''}`.slice(0, 500) })
          // Повторное событие об уже не доставленном письме строку не трогает (итоговая проверка W0, I3).
          .where(and(byId, ne(outbox.status, 'failed')));
    }
  });
}


/**
 * Сообщения сотрудника, письмо о которых не доставлено (решение 21 вехи M4): отметка "Письмо не доставлено" в рабочем
 * месте. Читает сотрудник под своим актором: строки очереди клиенту не видны.
 */
export async function undeliveredMessages(actor: StaffActor, messageIds: string[]): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await withActor(actor, (tx) =>
    tx
      .selectDistinct({ messageId: outbox.messageId })
      .from(outbox)
      .where(and(inArray(outbox.messageId, messageIds.slice(0, 500)), eq(outbox.status, 'failed'), eq(outbox.channel, 'email'))),
  );
  return new Set(rows.map((r) => r.messageId).filter((id): id is string => id !== null));
}

/**
 * Отметка доставки сообщения канала (CH-17; план C0, решение 13): sent, delivered, read или failed. Состояние не идёт
 * назад: прочитанное не станет доставленным, ошибка не перетирает доставленное. Строку находит модуль каналов по
 * ссылке на сообщение канала. true: состояние изменилось.
 */
export async function markThreadDeliveryTx(tx: Tx, outboxId: string, status: 'sent' | 'delivered' | 'read' | 'failed', reason?: string): Promise<boolean> {
  const allowedFrom: Record<typeof status, ('queued' | 'sent' | 'delivered')[]> = {
    sent: ['queued'],
    delivered: ['queued', 'sent'],
    read: ['queued', 'sent', 'delivered'],
    failed: ['queued', 'sent'],
  };
  const changed = await tx
    .update(outbox)
    .set({ status, ...(status === 'failed' ? { lastError: (reason ?? 'failed').slice(0, 500) } : {}) })
    .where(and(eq(outbox.outboxId, outboxId), eq(outbox.recipientKind, 'thread'), inArray(outbox.status, allowedFrom[status])))
    .returning({ outboxId: outbox.outboxId });
  return changed.length > 0;
}

/**
 * Канал сообщил о закрытом окне уже после отправки (WhatsApp: состояние failed с кодом 131047, веха C5): ответ
 * сотрудника снова ждёт окна, а не считается неудачным. Строка не ответ или уже доставлена: null.
 */
export async function waitThreadReplyTx(tx: Tx, outboxId: string): Promise<{ ticketId: string | null; messageId: string | null; locale: string | null } | null> {
  const [row] = await tx
    .update(outbox)
    .set({ status: 'waiting', lastError: 'window_closed' })
    .where(and(eq(outbox.outboxId, outboxId), eq(outbox.recipientKind, 'thread'), eq(outbox.template, 'channel_reply'), inArray(outbox.status, ['queued', 'sent'])))
    .returning({ ticketId: outbox.ticketId, messageId: outbox.messageId, locale: outbox.locale });
  return row ?? null;
}

/**
 * Состояние доставки ответа в канал по обращению сменилось после since (CH-17): отправлено, доставлено, прочитано, не
 * доставлено, ждёт окна. Для проверки запасного опроса страницы сотрудника (решение 0280): отметка доставки меняет только
 * строку очереди, без сообщения и события. Строка, которая ещё ждёт отправки (захват и повтор меняют её), не в счёт.
 */
export async function threadDeliveryChangedSinceTx(tx: Tx, ticketId: string, since: Date): Promise<boolean> {
  const rows = await tx
    .select({ outboxId: outbox.outboxId })
    .from(outbox)
    .where(and(eq(outbox.ticketId, ticketId), eq(outbox.recipientKind, 'thread'), ne(outbox.status, 'queued'), gt(outbox.modifiedOn, since)))
    .limit(1);
  return rows.length > 0;
}

/** Состояние доставки ответов в канал по сообщениям обращения (CH-17): для ленты сотрудника, под его актором. */
export async function threadDeliveryStates(actor: StaffActor, messageIds: string[]): Promise<Map<string, { channel: string; status: string; error: string | null }>> {
  if (messageIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ messageId: outbox.messageId, channel: outbox.channel, status: outbox.status, error: outbox.lastError, createdOn: outbox.createdOn })
      .from(outbox)
      .where(and(inArray(outbox.messageId, messageIds.slice(0, 500)), eq(outbox.recipientKind, 'thread')))
      .orderBy(asc(outbox.createdOn)),
  );
  const out = new Map<string, { channel: string; status: string; error: string | null }>();
  for (const row of rows) if (row.messageId) out.set(row.messageId, { channel: row.channel, status: row.status, error: row.status === 'failed' || row.status === 'queued' ? row.error : null });
  return out;
}

/** Отправленные строки очереди хранятся столько суток: в них текст письма (аудит 23.11.2026, находка P6). */
export const OUTBOX_KEEP_DAYS = 30;

/**
 * Ночная очистка: завершённые строки старше срока (отправленные, доставленные, прочитанные, не отправленные,
 * пропущенные; план MR8, решение 0503, миграция 0501). Ждущие (queued, waiting) остаются. Пачками (решение 0516).
 */
export async function cleanupOutboxTx(actor: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - OUTBOX_KEEP_DAYS * 86_400_000);
  return deleteInBatches(actor, { table: outbox, id: outbox.outboxId, where: and(inArray(outbox.status, ['sent', 'delivered', 'read', 'failed', 'skipped']), lt(outbox.createdOn, before)) });
}
