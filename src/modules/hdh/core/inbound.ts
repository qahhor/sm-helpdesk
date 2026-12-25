import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { resolveLocale } from '@/i18n/resolve-locale';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, deleteInBatches, enqueue, peekRateLimit, rateKey, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES as TICKET_RATE_RULES } from '@/modules/hdt/api/rate-rules';
import { RATE_RULES } from '../api/rate-rules';
import { enqueueThreadTx, markThreadDeliveryTx, releaseWaitingTx, waitThreadReplyTx, wakeOutbox } from '@/modules/hdn/api/outbox';
import {
  appendChannelMessage,
  CHANNEL_FILES_MAX,
  channelFileType,
  type ChannelIntakeHooks,
  type ChannelTicketBrief,
  type IntakeFile,
  newChannelTicket,
  ownTicketBriefs,
  ticketBriefs,
} from '@/modules/hdt/api/channel-intake';
import { recordSolutionFeedback } from '@/modules/hdk/api/client';
import { recordSuggestNotHelped, recordSuggestTicket, suggestForClient } from '@/modules/hdk/api/suggest';
import { SUGGEST_QUERY_MAX } from '@/modules/hdk/pref';
import { aiFeedbackByChannel, aiPickByChannel } from '@/modules/hdt/api/ai-link';
import { createTicketForClient, isHdtError } from '@/modules/hdt/api';
import { type ForwardOption, forwardOptionsOfTelegram, searchForwardOptions, staffContextOfTelegram } from '@/modules/hdu/api/forward';
import type { StaffContext } from '@/modules/hdc/api';
import type { Impact } from '@/modules/hdt/pref';
import { type ChannelSender, channelVerified, groupAuthor, matchChannelPhone, resolveChannelSender, saveMessengerPhone } from '@/modules/hdu/api/channel-senders';
import { consumeWhatsAppLink } from '@/modules/hdu/api/whatsapp';
import { opsAlertHasTargets, sendOpsAlert } from '@/modules/hdn/api/ops';
import { aiHandoff } from '@/modules/hdt/api/ai';
import { organizationName } from '@/modules/hdu/api/recipients';
import { telegramReachable } from '@/modules/hdu/api/telegram';
import { replyRole } from '@/modules/hdu/api/recipients';
import type { ChannelAccount, ChannelAdapter, InboundEvent } from '../adapter';
import { adapterFor } from '../adapters';
import { type ChannelNotice, fileLostNote, type ForwardRecipient, menuCommandOf } from '../notice-text';
import { storedPbxEvent } from '../pbx-events';
import {
  ACTIVE_WITHIN_MS,
  CONTINUE_FOCUS_MS,
  continueStartArg,
  continueWhatsAppText,
  AI_PREFIX,
  ASK_TICKETS_MAX,
  CHANNEL_OF_KIND,
  CHOICE_PREFIX,
  COMMANDS,
  DEFLECT_PREFIX,
  DELIVERY_REF_ATTEMPTS,
  DELIVERY_REF_RETRY_MS,
  FORWARD_PREFIX,
  FORWARD_WAIT_MS,
  GUIDED_KINDS,
  IDENTITY_OF_KIND,
  IMPACT_PREFIX,
  INBOUND_KEEP_DAYS,
  INBOUND_MAX_ATTEMPTS,
  type InboundResult,
  MESSAGE_BODY_MAX,
  MESSAGING_KINDS,
  type MessagingKind,
  NEW_PROMPT_MS,
  SOURCE_OF_KIND,
  STALE_EVENT_MS,
  TITLE_MAX,
  WA_ALERT_PERCENTS,
  WA_RELEASE_MAX,
  WA_WAIT_MAX_DAYS,
} from '../pref';
import { channelAccounts, channelInbound, channelMessageRefs, channelThreads, ticketChannelLinks } from '../schema';
import { accountById } from './accounts';
import { applyPbxEvent } from './calls';
import { groupChangeAuditTx } from './groups';
import { keepRecording } from './recordings';
import { inboundGroup } from './receive';
import { askForWindow } from './outgoing';
import { monthOf, monthSpendTx, recordBillableTx, waLimit } from './usage';
import { usesEnvBot } from './telegram-bots';
import { isIdentityEvent, runIdentityEvent } from './telegram-identity';
import { profileOf } from './widgets';

// Модуль hdh, слой core: разбор входящего события канала (ТЗ 19.6, шаги 2-8; CH-12, CH-13, CH-14, CH-18, CH-20;
// план C0, решения 6-11, 16, 17). Вебхук только записал сырое событие; здесь фоновый процесс приводит его к общему
// виду, находит диалог и отправителя, выбирает обращение и передаёт сообщение модулю обращений. Отметка разбора
// ставится в той же транзакции, что пишет сообщение: повтор задачи ничего не дублирует.

type Row = typeof channelInbound.$inferSelect;
type Thread = typeof channelThreads.$inferSelect;
/** lastTry: повтора у этого разбора не будет (ночной разбор ожиданий): файл, который канал не отдал, не ждут. */
type Ctx = { system: SystemActor; row: Row; account: ChannelAccount & { kind: MessagingKind }; adapter: ChannelAdapter; ev: InboundEvent; thread: Thread; lastTry?: boolean };
type Sender = Exclude<ChannelSender, { state: 'none' }>;
type Locale = 'ru' | 'uz' | 'en';


/**
 * Сбой необязательного шага разбора (исход подсказки, передача сотруднику, подтверждение кнопки) не останавливает
 * разбор, но оставляет след в журнале (HDH1, К4; решение 0600).
 */
const quiet =
  <T = undefined>(code: string, fallback?: T) =>
  (error: unknown): T | undefined => {
    logEvent('warn', code, { error: error instanceof Error ? error.message : 'ошибка' });
    return fallback;
  };
const isMessaging = (kind: string): kind is MessagingKind => (MESSAGING_KINDS as readonly string[]).includes(kind);
const cut = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
};

// --- Приём ---


/**
 * Обход неразобранных событий (19.20 "сообщение не теряется"): строка без итога старше 5 минут снова получает задачу,
 * пока попыток меньше предела. Задача одна на событие (ключ inboundId), повтор ничего не дублирует.
 */
export async function requeueStaleInbound(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - 5 * 60_000);
  // Состояние доставки, ждущее ссылки на сообщение (веха CA, решение 0312): повтор через 30 секунд после приёма.
  const refBefore = new Date(now.getTime() - DELIVERY_REF_RETRY_MS);
  const rows = await withActor(system, (tx) =>
    tx
      .select({ inboundId: channelInbound.inboundId, accountId: channelInbound.accountId, kind: channelAccounts.kind, raw: channelInbound.raw })
      .from(channelInbound)
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelInbound.accountId))
      .where(
        and(
          isNull(channelInbound.processedOn),
          isNull(channelInbound.result),
          lt(channelInbound.attempts, INBOUND_MAX_ATTEMPTS + 1),
          or(lt(channelInbound.receivedOn, before), and(sql`${channelInbound.raw} ->> ${WAIT_REF} = 'true'`, lt(channelInbound.receivedOn, refBefore))),
        ),
      )
      .limit(200),
  );
  // Повтор идёт в группе своего диалога, как первая постановка (HDH1, Б5): у сообщения чат, у события АТС звонок.
  for (const row of rows) {
    const pbxCall = row.kind === 'pbx' ? storedPbxEvent(row.raw)?.callId : undefined;
    const group = isMessaging(row.kind)
      ? inboundGroup(row.accountId, adapterFor(row.kind)?.parse(row.raw)[0]?.threadExternalId)
      : inboundGroup(row.accountId, pbxCall ? `call:${pbxCall}` : null);
    await enqueue('channel.inbound', { inboundId: row.inboundId }, group ? { group } : undefined);
  }
  return rows.length;
}

// --- Разбор ---

export async function processInbound(system: SystemActor, inboundId: string): Promise<InboundResult | null> {
  const row = await withActor(system, async (tx) => {
    const current = (await tx.select().from(channelInbound).where(eq(channelInbound.inboundId, inboundId)).limit(1))[0];
    if (!current || current.processedOn || current.result === 'awaiting_choice') return current ?? null;
    await tx.update(channelInbound).set({ attempts: sql`least(${channelInbound.attempts} + 1, 20)` }).where(eq(channelInbound.inboundId, inboundId));
    return { ...current, attempts: current.attempts + 1 };
  });
  if (!row) return null;
  if (row.processedOn || row.result === 'awaiting_choice') return row.result;
  if (row.attempts > INBOUND_MAX_ATTEMPTS) return failRow(system, row);

  const account = await accountById(system, row.accountId);
  // События АТС (веха C6): свой путь, звонок не сообщение (ТЗ 19.15, интерфейс Telephony).
  if (account?.kind === 'pbx') {
    const result = await applyPbxEvent(system, account, row.raw, new Date(), row.receivedOn);
    // Веха C7: шифр ссылки на запись из сырого события в hdh_call_recordings и стирание из события одной транзакцией.
    await keepRecording(system, account, row);
    return finishRow(system, row, result);
  }
  const adapter = account && isMessaging(account.kind) ? adapterFor(account.kind) : null;
  const ev = adapter?.parse(row.raw)[0];
  if (!account || !adapter || !ev || !isMessaging(account.kind)) return finishRow(system, row, 'ignored');
  const messaging = { ...account, kind: account.kind };
  if (ev.kind === 'delivery') {
    const applied = await applyDelivery(system, row, messaging, ev);
    // Ссылки на сообщение ещё нет (19.20 "нарушенный порядок"; решение 0312): строка остаётся неразобранной с пометкой,
    // обход каналов разберёт её снова. Итог delivery: событие принято, применение отложено.
    if (!applied && row.attempts < DELIVERY_REF_ATTEMPTS) {
      await withActor(system, (tx) =>
        tx
          .update(channelInbound)
          .set({ raw: sql`${channelInbound.raw} || ${JSON.stringify({ [WAIT_REF]: true })}::jsonb` })
          .where(and(eq(channelInbound.inboundId, row.inboundId), isNull(channelInbound.processedOn))),
      );
      return 'delivery';
    }
    if (!applied) logEvent('info', 'channel.delivery_without_ref', { inboundId: row.inboundId, accountId: row.accountId, attempts: row.attempts });
    return finishRow(system, row, 'delivery');
  }
  // Событие старше суток по времени канала (C-T2): повтор старого события ничего не создаёт. Возраст считается к
  // моменту приёма, а не разбора: простой фонового процесса не делает принятые сообщения устаревшими (HDH1, Б2).
  if (row.receivedOn.getTime() - ev.occurredAt.getTime() > STALE_EVENT_MS) return finishRow(system, row, 'stale');
  // Привязка, вход и язык клиентского бота (веха C1, решение 3): прежний обработчик, даже если канал выключен для
  // переписки: запасной вход из бота (решение 94) не зависит от переписки.
  // Привязка и вход идут через основной бот портала (бот из окружения, решение 0340): уведомления потом шлёт он же.
  if (messaging.kind === 'telegram_bot' && usesEnvBot(messaging) && isIdentityEvent(ev)) return runIdentity(system, row, messaging, ev);
  const thread = await ensureThread(system, messaging.accountId, ev);
  // Человек снова пишет основному боту: уведомления в Telegram возобновляются вместе с диалогом (HDH1, Б7).
  if (messaging.kind === 'telegram_bot' && usesEnvBot(messaging) && thread.kind === 'private') await telegramReachable(ev.sender.externalId);
  const ctx: Ctx = { system, row, account: messaging, adapter, ev, thread };
  // Нажатие кнопки: снять ожидание у человека. Сбой не мешает разбору.
  if (ev.kind === 'button' && adapter.ack) await adapter.ack(messaging, ev).catch(quiet('channel.ack_failed'));

  // Группы проектов (веха C2): только явные действия, переписка вне обращений не хранится.
  if (thread.kind === 'group') return runGroup(ctx);
  // Выключенный канал (CH-20): событие записано, отправителю ссылка на портал не чаще раза в час, сообщения нет.
  if (account.status === 'disabled') {
    const tell = (await consumeRateLimit(`channel:disabled:${thread.threadId}`, RATE_RULES.channelDisabledNotice)).allowed;
    return finish(ctx, 'disabled', tell ? [{ notice: 'disabled' }] : []);
  }

  // Предел на отправителя (C-T9) до опознания и до любого ответа бота. Считает событие один раз: повтор задачи после
  // сбоя предел не расходует.
  if (await firstAttempt(row.inboundId)) {
    const limit = await consumeRateLimit(rateKey('channel:sender', `${messaging.accountId}:${ev.sender.externalId}`), RATE_RULES.channelPerSender);
    if (!limit.allowed) return finish(ctx, 'rate_limited');
  }
  // Сотрудник с привязанным Telegram пересылает сообщения клиентов (CH-29): путь клиента, в том числе номер, для
  // него не действует (проверка C1: номер сотрудника не записывается).
  if (messaging.kind === 'telegram_bot') {
    const staff = await staffContextOfTelegram(ev.sender.externalId);
    if (staff) return runStaff(ctx, staff);
  }
  // "Поделиться номером" (веха C1, CH-08, CH-15): до опознания, совпадение номера меняет привязку отправителя.
  if (ev.kind === 'contact') return runContact(ctx);
  // Код привязки из профиля (веха C5, план C5, решение 2): "SMARTUP <код>" со своего WhatsApp.
  if (messaging.kind === 'whatsapp_number' && ev.kind === 'text') {
    const found = WA_LINK_RE.exec((ev.text ?? '').trim());
    if (found?.[1]) return runWhatsAppLink(ctx, found[1], found[2] ? Number(found[2]) : null);
  }
  // WhatsApp сам называет номер отправителя (веха C5, ТЗ 19.8, CH-15): аккаунт без привязки сверяется с номерами
  // пользователей при каждом сообщении. Совпадение даёт только "опознан предварительно" (C-T4).
  if (messaging.kind === 'whatsapp_number' && ev.sender.phone) {
    const verified = await channelVerified('whatsapp', ev.sender.externalId);
    if (verified === null || verified === 'none')
      await matchChannelPhone({ kind: 'whatsapp', externalId: ev.sender.externalId, ...(ev.sender.displayName ? { displayName: ev.sender.displayName } : {}), phone: ev.sender.phone });
  }
  const found = await resolveChannelSender({
    kind: IDENTITY_OF_KIND[messaging.kind],
    externalId: ev.sender.externalId,
    ...(ev.sender.displayName ? { displayName: ev.sender.displayName } : {}),
  });
  if (thread.userId !== found.userId) await setThreadUser(system, thread.threadId, found.userId);
  // Клиент написал в WhatsApp: окно открылось, ждущие ответы этого диалога снова в очереди (веха C5, SC5, шаг 4).
  // Пишет уже другой человек (отвязка, номер сменил владельца) или доступа нет: ждущие ответы не уходят никогда.
  if (messaging.kind === 'whatsapp_number') {
    const same = found.state !== 'none' && (thread.userId === null || thread.userId === found.userId);
    const released = await withActor(system, (tx) => releaseWaitingTx(tx, thread.threadId, { max: same ? WA_RELEASE_MAX : 0, maxAgeDays: WA_WAIT_MAX_DAYS }));
    if (released > 0) await wakeOutbox();
  }
  if (found.state === 'none') {
    const tell = (await consumeRateLimit(`channel:no-access:${thread.threadId}`, RATE_RULES.channelDisabledNotice)).allowed;
    return finish(ctx, 'ignored', tell ? [{ notice: 'no_access' }] : []);
  }
  // Язык гостя: язык из настроек мессенджера (19.7), у пользователя портала язык профиля.
  const sender: Sender = found.locale === null && ev.sender.languageCode ? { ...found, locale: resolveLocale({ acceptLanguage: ev.sender.languageCode }) } : found;
  // Кнопка клавиатуры меню приходит текстом на языке человека: это команда (CH-22).
  const menu = ev.kind === 'text' && !ev.forwarded ? menuCommandOf(ev.text ?? '') : null;
  if (menu) ctx.ev = { ...ev, kind: 'command', command: { name: menu } };
  // "SMARTUP #<номер>" из кнопки портала (CR-12, решение 0526): то же, что /start t<номер> в Telegram.
  const waContinue = messaging.kind === 'whatsapp_number' && ev.kind === 'text' ? continueWhatsAppText(ev.text ?? '') : null;
  if (waContinue !== null) ctx.ev = { ...ev, kind: 'command', command: { name: 'start', arg: `t${waContinue}` } };
  if (ctx.ev.kind === 'command') return runCommand(ctx, sender);
  if (ev.kind === 'button') return runChoice(ctx, sender);
  return intoTicket(ctx, sender, null);
}

/**
 * Событие привязки клиентского бота (решение 3). Строка отмечается разобранной до вызова обработчика: повтор задачи
 * его не повторит. Аккаунт стал привязанным: бот показывает клавиатуру меню (CH-22).
 */
async function runIdentity(system: SystemActor, row: Row, account: Ctx['account'], ev: InboundEvent): Promise<InboundResult> {
  const claimed = await withActor(system, async (tx) => {
    // Код привязки из /start не остаётся в сыром событии на 30 дней (проверка C1, В5): обработчик получает его из памяти.
    const scrub = ev.command?.name === 'start' && ev.command.arg ? { raw: sql`jsonb_set(${channelInbound.raw}, '{message,text}', '"/start"'::jsonb, false)` } : {};
    const done = await tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result: 'command', ...scrub })
      .where(and(eq(channelInbound.inboundId, row.inboundId), isNull(channelInbound.processedOn)))
      .returning({ inboundId: channelInbound.inboundId });
    return done.length > 0;
  });
  if (!claimed) return 'command';
  const kind = IDENTITY_OF_KIND[account.kind];
  const before = await channelVerified(kind, ev.sender.externalId);
  // Код привязки и номер обращения одним параметром (CR-12, решение 0526): прежний обработчик получает только код.
  const cont = ev.command?.name === 'start' ? continueStartArg(ev.command.arg) : null;
  try {
    await runIdentityEvent(cont?.code ? withStartCode(row.raw, cont.code) : row.raw);
  } catch (error) {
    logEvent('error', 'channel.identity_failed', { accountId: account.accountId, error: error instanceof Error ? error.name : 'error' });
    // Код уже стёрт из события и повтор задачи действие не повторит: клиент получает просьбу повторить (HDH1, Б4).
    await noticeActionFailed(system, account, ev);
    return 'command';
  }
  const linkedNow = (await channelVerified(kind, ev.sender.externalId)) === 'linked';
  if (linkedNow && (before !== 'linked' || cont)) {
    const thread = await ensureThread(system, account.accountId, ev);
    const sender = await resolveChannelSender({ kind, externalId: ev.sender.externalId });
    if (thread.userId !== sender.userId) await setThreadUser(system, thread.threadId, sender.userId);
    // Сотрудник привязал Telegram для пересылки (CH-29): подсказка вместо меню клиента.
    const staff = await staffContextOfTelegram(ev.sender.externalId);
    if (before !== 'linked') await withActor(system, (tx) => enqueueNoticesTx(tx, { account, thread }, [{ notice: staff ? 'staff_help' : 'menu' }], sender.locale ?? 'ru'));
    if (cont && !staff && sender.state !== 'none') {
      const refused = await continueInThread(system, { account, thread: { ...thread, userId: sender.userId } }, sender, cont.number);
      if (refused.length > 0) await withActor(system, (tx) => enqueueNoticesTx(tx, { account, thread }, refused, sender.locale ?? 'ru'));
    }
    await wakeOutbox();
  }
  return 'command';
}

/**
 * Действие, отмеченное разобранным до вызова (привязка, код WhatsApp), не выполнилось из-за сбоя: бот просит
 * повторить, а не молчит (HDH1, Б4; решение 0600). Сбой самого сообщения только в журнал: событие уже закрыто.
 */
async function noticeActionFailed(system: SystemActor, account: Ctx['account'], ev: InboundEvent): Promise<void> {
  try {
    const thread = await ensureThread(system, account.accountId, ev);
    const sender = await resolveChannelSender({ kind: IDENTITY_OF_KIND[account.kind], externalId: ev.sender.externalId });
    await withActor(system, (tx) => enqueueNoticesTx(tx, { account, thread }, [{ notice: 'action_failed' }], sender.locale ?? 'ru'));
    await wakeOutbox();
  } catch (error) {
    logEvent('error', 'channel.action_failed_notice', { accountId: account.accountId, error: error instanceof Error ? error.name : 'error' });
  }
}

/** Сырое событие /start с одним кодом привязки, без номера обращения: так его ждёт прежний обработчик бота. */
function withStartCode(raw: unknown, code: string): unknown {
  const update = raw as { message?: Record<string, unknown> };
  return update.message ? { ...update, message: { ...update.message, text: `/start ${code}` } } : raw;
}

/**
 * Сообщение с кодом привязки WhatsApp: "SMARTUP" и код из профиля (43 знака base64url). После кода может стоять
 * номер обращения "#<номер>": привязка и продолжение обращения одним сообщением (CR-12, решение 0526).
 */
const WA_LINK_RE = /^SMARTUP\s+([A-Za-z0-9_-]{43})(?:\s+#([1-9][0-9]{0,8}))?$/i;

/**
 * Привязка WhatsApp кодом (веха C5, CH-16, C-T3). Код не остаётся в сыром событии на 30 дней; строка отмечается
 * разобранной до вызова, повтор задачи код не тратит повторно. Ответ на языке привязанного пользователя.
 */
async function runWhatsAppLink(ctx: Ctx, code: string, number: number | null): Promise<InboundResult> {
  const claimed = await withActor(ctx.system, async (tx) => {
    const done = await tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result: 'command', raw: sql`jsonb_set(${channelInbound.raw}, '{message,text,body}', '"SMARTUP"'::jsonb, false)` })
      .where(and(eq(channelInbound.inboundId, ctx.row.inboundId), isNull(channelInbound.processedOn)))
      .returning({ inboundId: channelInbound.inboundId });
    return done.length > 0;
  });
  if (!claimed) return 'command';
  let result: Awaited<ReturnType<typeof consumeWhatsAppLink>>;
  try {
    result = await consumeWhatsAppLink(code, { externalId: ctx.ev.sender.externalId, displayName: (ctx.ev.sender.displayName ?? '').slice(0, 100) });
  } catch (error) {
    logEvent('error', 'channel.whatsapp_link_failed', { accountId: ctx.account.accountId, error: error instanceof Error ? error.name : 'error' });
    await noticeActionFailed(ctx.system, ctx.account, ctx.ev);
    return 'command';
  }
  if (result.status === 'linked') {
    const sender = await resolveChannelSender({ kind: 'whatsapp', externalId: ctx.ev.sender.externalId });
    await withActor(ctx.system, async (tx) => {
      // У диалога был другой владелец (номер опознан или привязан за другим человеком): его ждущие окна ответы новому
      // владельцу не уходят, они есть в портале и в письме (проверка 08.12.2026).
      if (ctx.thread.userId !== null && ctx.thread.userId !== sender.userId) await releaseWaitingTx(tx, ctx.thread.threadId, { max: 0, maxAgeDays: 0 });
      if (ctx.thread.userId !== sender.userId) await tx.update(channelThreads).set({ userId: sender.userId }).where(and(eq(channelThreads.threadId, ctx.thread.threadId), eq(channelThreads.kind, 'private')));
      // Привязка у человека одна: личные диалоги его прежних номеров WhatsApp больше не его, их ждущие ответы не уйдут.
      const accounts = tx.select({ accountId: channelAccounts.accountId }).from(channelAccounts).where(eq(channelAccounts.kind, 'whatsapp_number'));
      const former = await tx
        .update(channelThreads)
        .set({ userId: null })
        .where(and(eq(channelThreads.userId, sender.userId), eq(channelThreads.kind, 'private'), inArray(channelThreads.accountId, accounts), ne(channelThreads.threadId, ctx.thread.threadId)))
        .returning({ threadId: channelThreads.threadId });
      for (const thread of former) await releaseWaitingTx(tx, thread.threadId, { max: 0, maxAgeDays: 0 });
    });
  }
  const notice: ChannelNotice = result.status === 'linked' ? { notice: 'wa_linked', name: result.userName } : { notice: result.status === 'taken' ? 'wa_link_taken' : 'wa_link_invalid' };
  await withActor(ctx.system, (tx) => enqueueNoticesTx(tx, { account: ctx.account, thread: ctx.thread }, [notice], result.status === 'linked' ? (result.locale ?? 'ru') : 'ru'));
  // Привязка с номером обращения (CR-12): обращение продолжается в этом диалоге.
  if (result.status === 'linked' && number !== null) {
    const sender = await resolveChannelSender({ kind: 'whatsapp', externalId: ctx.ev.sender.externalId });
    if (sender.state !== 'none') {
      const refused = await continueInThread(ctx.system, { account: ctx.account, thread: { ...ctx.thread, userId: sender.userId } }, sender, number);
      if (refused.length > 0) await withActor(ctx.system, (tx) => enqueueNoticesTx(tx, { account: ctx.account, thread: ctx.thread }, refused, sender.locale ?? 'ru'));
    }
  }
  await wakeOutbox();
  return 'command';
}

async function firstAttempt(inboundId: string): Promise<boolean> {
  return (await consumeRateLimit(`channel:event:${inboundId}`, RATE_RULES.channelEventOnce)).allowed;
}

// --- Диалог ---

async function ensureThread(system: SystemActor, accountId: string, ev: InboundEvent): Promise<Thread> {
  return withActor(system, async (tx) => {
    const [row] = await tx
      .insert(channelThreads)
      .values({ accountId, kind: ev.threadKind, externalId: ev.threadExternalId, lastInboundOn: inboundMoment(ev) })
      .onConflictDoUpdate({ target: [channelThreads.accountId, channelThreads.externalId], set: { lastInboundOn: sql`greatest(${channelThreads.lastInboundOn}, excluded.last_inbound_on)` } })
      .returning();
    if (!row) throw new Error('hdh: диалог не создан');
    // Отправитель снова пишет: канал снова доставляет в этот диалог (Telegram доставляет, только если бот не заблокирован).
    if (row.status === 'blocked') {
      await tx.update(channelThreads).set({ status: 'active', statusReason: null }).where(eq(channelThreads.threadId, row.threadId));
      // Возврат группы в действующие виден в журнале (аудит удобства 06.12.2026, А9).
      await groupChangeAuditTx(tx, row, 'active', 'inbound_message');
      return { ...row, status: 'active' as const, statusReason: null };
    }
    return row;
  });
}

/**
 * Последнее сообщение клиента по времени канала, не позже текущего: суточное окно WhatsApp (веха C5) идёт от
 * сообщения, а не от разбора, который мог задержаться. Порядок разбора событий не важен: берётся позднее.
 */
const inboundMoment = (ev: InboundEvent) => (Number.isNaN(ev.occurredAt.getTime()) ? sql`now()` : sql`least(now(), ${ev.occurredAt.toISOString()}::timestamptz)`);

async function setThreadUser(system: SystemActor, threadId: string, userId: string): Promise<void> {
  await withActor(system, (tx) => tx.update(channelThreads).set({ userId }).where(and(eq(channelThreads.threadId, threadId), eq(channelThreads.kind, 'private'))));
}

// --- Отметки и сообщения бота ---

/** replyTo: сообщение канала, на которое бот отвечает (веха C2: цепочка обращения в группе). */
async function enqueueNoticesTx(tx: Tx, ctx: Pick<Ctx, 'account' | 'thread'>, notices: ChannelNotice[], locale: Locale, ticketId?: string, replyTo?: string): Promise<void> {
  for (const notice of notices)
    await enqueueThreadTx(tx, {
      channel: CHANNEL_OF_KIND[ctx.account.kind],
      threadId: ctx.thread.threadId,
      template: 'channel_notice',
      payload: { ...(notice as unknown as Record<string, unknown>), ...(replyTo ? { replyTo } : {}) },
      locale,
      ...(ticketId ? { ticketId } : {}),
    });
}

const localeOf = (sender: { locale: Locale | null } | null): Locale => sender?.locale ?? 'ru';

/**
 * Сырое событие из группы Telegram, закрытое без сообщения обращения (устарело, не разобрано, попытки исчерпаны),
 * сокращается до номера события: чужая переписка группы не лежит в базе 30 дней (C-T7; проверка C2).
 */
const GROUP_RAW = sql`case when coalesce(${channelInbound.raw} #>> '{message,chat,type}', ${channelInbound.raw} #>> '{my_chat_member,chat,type}', ${channelInbound.raw} #>> '{callback_query,message,chat,type}', 'private') in ('group', 'supergroup', 'channel') then jsonb_build_object('update_id', ${channelInbound.raw} -> 'update_id') else ${channelInbound.raw} end`;

/**
 * Код привязки WhatsApp ("SMARTUP <код>", веха C5) не остаётся в сыром событии ни на каком пути: выключенный канал,
 * предел, старое событие. Остальные события как есть.
 */
const scrubWaCode = (raw: SQL) =>
  sql`case when ${raw} ->> 'wa' = 'message' and ${raw} #>> '{message,text,body}' ~* ${WA_LINK_SQL} then jsonb_set(${raw}, '{message,text,body}', '"SMARTUP"'::jsonb, false) else ${raw} end`;
const WA_LINK_SQL = '^\\s*SMARTUP\\s+[A-Za-z0-9_-]{43}(\\s+#[0-9]{1,9})?\\s*$';

async function finishRow(system: SystemActor, row: Row, result: InboundResult): Promise<InboundResult> {
  await withActor(system, (tx) =>
    tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result, ...(result === 'message' ? {} : { raw: scrubWaCode(GROUP_RAW) }) })
      .where(and(eq(channelInbound.inboundId, row.inboundId), isNull(channelInbound.processedOn))),
  );
  return result;
}

/**
 * Попытки разбора исчерпаны (ТЗ 19.20 "сообщение не теряется"): итог failed и сигнал дежурным, один раз на событие.
 * В сигнале только вид и число: ни текста, ни отправителя. Событие лежит в hdh_inbound 30 суток, его видно в журнале.
 */
async function failRow(system: SystemActor, row: Row): Promise<InboundResult> {
  const closed = await withActor(system, (tx) =>
    tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result: 'failed', raw: scrubWaCode(GROUP_RAW) })
      .where(and(eq(channelInbound.inboundId, row.inboundId), isNull(channelInbound.processedOn)))
      .returning({ inboundId: channelInbound.inboundId }),
  );
  if (closed.length > 0) {
    logEvent('error', 'channel.inbound_failed', { inboundId: row.inboundId, accountId: row.accountId });
    await sendOpsAlert({ code: 'channel_inbound_failed', count: 1 }, new Date());
  }
  return 'failed';
}

/** Итог без обращения: отметка и сообщения бота одной транзакцией. Событие уже разобрано: ничего. */
async function finish(
  ctx: Ctx,
  result: InboundResult,
  notices: ChannelNotice[] = [],
  sender: { locale: Locale | null } | null = null,
  alsoDone: string[] = [],
  alsoResult: InboundResult = 'ignored',
): Promise<InboundResult> {
  const wrote = await withActor(ctx.system, async (tx) => {
    const locked = (await tx.select({ processedOn: channelInbound.processedOn }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
    if (!locked || locked.processedOn) return false;
    await tx.update(channelInbound).set({ processedOn: sql`now()`, result, threadId: ctx.thread.threadId, raw: scrubWaCode(sql`${channelInbound.raw}`) }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
    if (alsoDone.length > 0)
      await tx
        .update(channelInbound)
        .set({ processedOn: sql`now()`, result: alsoResult, threadId: ctx.thread.threadId })
        .where(and(inArray(channelInbound.inboundId, alsoDone), isNull(channelInbound.processedOn)));
    await enqueueNoticesTx(tx, ctx, notices, localeOf(sender));
    return true;
  });
  if (wrote && notices.length > 0) await wakeOutbox();
  return result;
}

// --- Отметки доставки (CH-17) ---

/** Пометка в сыром событии: состояние доставки ждёт ссылки на сообщение (решение 0312). */
const WAIT_REF = 'waitRef';

/**
 * Состояние доставки к исходящему сообщению по ссылке (CH-17). Итог false: ссылки на сообщение ещё нет (порядок событий
 * нарушен, решение 0312) или сообщение не из обращения. Учёт платного сообщения идёт в любом случае один раз.
 */
async function applyDelivery(system: SystemActor, row: Row, account: ChannelAccount, ev: InboundEvent): Promise<boolean> {
  const delivery = ev.delivery;
  if (!delivery) return true;
  // Окно закрылось между отправкой и доставкой (WhatsApp 131047 в состоянии failed): ответ ждёт окна, как при отказе
  // в ответ на отправку, и клиенту уходит шаблон "есть ответ".
  const windowClosed = account.kind === 'whatsapp_number' && delivery.status === 'failed' && delivery.reason === '131047';
  const waiting = await withActor(system, async (tx) => {
    const ref = (
      await tx
        .select({ outboxId: channelMessageRefs.outboxId, threadId: channelThreads.threadId, lastInboundOn: channelThreads.lastInboundOn, userId: channelThreads.userId })
        .from(channelMessageRefs)
        .innerJoin(channelThreads, eq(channelThreads.threadId, channelMessageRefs.threadId))
        .where(
          and(
            eq(channelThreads.accountId, account.accountId),
            eq(channelThreads.externalId, ev.threadExternalId),
            eq(channelMessageRefs.externalMessageId, delivery.externalMessageId),
            eq(channelMessageRefs.direction, 'out'),
          ),
        )
        .limit(1)
    )[0];
    if (!ref?.outboxId) return 'no_ref' as const;
    const row = windowClosed ? await waitThreadReplyTx(tx, ref.outboxId) : null;
    if (row) return { row, thread: { threadId: ref.threadId, lastInboundOn: ref.lastInboundOn, userId: ref.userId } };
    await markThreadDeliveryTx(tx, ref.outboxId, delivery.status, delivery.reason);
    return null;
  });
  if (waiting && waiting !== 'no_ref') {
    await askForWindow(waiting.row, waiting.thread);
    await wakeOutbox();
  }
  // Платное доставленное сообщение WhatsApp (веха C5, CH-34): учёт и предупреждение администратору на 80% и 100%.
  // Только сообщения этого номера (чужие отсеяны при приёме). Событие доставки одно на сообщение (ключ приёма).
  if (account.kind === 'whatsapp_number' && delivery.status === 'delivered' && delivery.billable === true) {
    const now = new Date();
    await countBillable(system, row.inboundId, account.accountId, delivery.category ?? 'unknown', now);
    await alertSpend(system, account.accountId, now);
  }
  return waiting !== 'no_ref';
}

/**
 * Учёт платного сообщения один раз: признак billed на строке события ставится в той же транзакции, что прибавляет
 * счётчик (проверка 08.12.2026). Запись счётчика упала: признака нет, повтор задачи посчитает. Повтор после успеха
 * видит признак и не считает снова.
 */
async function countBillable(system: SystemActor, inboundId: string, accountId: string, category: string, now: Date): Promise<void> {
  await recordBillableTx(system, { accountId, category, now }, async (tx) => {
    const claimed = await tx
      .update(channelInbound)
      .set({ raw: sql`${channelInbound.raw} || '{"billed": true}'::jsonb` })
      .where(and(eq(channelInbound.inboundId, inboundId), sql`${channelInbound.raw} ->> 'billed' is distinct from 'true'`))
      .returning({ inboundId: channelInbound.inboundId });
    return claimed.length > 0;
  });
}

/**
 * Сигнал дежурным на порогах предела расходов: один раз за месяц на порог и значение предела (предел подняли и
 * достигли снова: сигнал новый). Отметка ставится после удачной отправки. Сигнал не ушёл ни одним способом, хотя
 * получатели заданы: ошибка, задача разбора повторится и отправит его (учёт при повторе не удваивается).
 */
async function alertSpend(system: SystemActor, accountId: string, now: Date): Promise<void> {
  const limit = await waLimit();
  if (limit === null) return;
  const spent = await monthSpendTx(system, accountId, now);
  const rule = { limit: 1, windowSec: 32 * 86_400 };
  for (const percent of WA_ALERT_PERCENTS) {
    if (spent < (limit * percent) / 100) continue;
    const mark = `wa-spend:${accountId}:${monthOf(now)}:${limit}:${percent}`;
    if (!(await peekRateLimit(mark, rule, now)).allowed) continue;
    const delivered = await sendOpsAlert({ code: 'whatsapp_spend', count: percent, key: `${percent}-${Math.round(limit * 100)}` }, now);
    if (delivered > 0) await consumeRateLimit(mark, rule, now);
    else if (await opsAlertHasTargets()) throw new Error(`hdh: сигнал о расходах WhatsApp (${percent}%) не отправлен`);
  }
}

// --- Выбор обращения (CH-12, ТЗ 19.6 и 19.15) ---

/** reply: ответ на сообщение обращения (правило 1). impact: влияние, выбранное кнопкой (веха C1, решение 7). */
type Route = { kind: 'ticket'; ticket: ChannelTicketBrief; reply?: true } | { kind: 'create'; impact?: Impact } | { kind: 'ask'; tickets: ChannelTicketBrief[] };

const isOpen = (t: ChannelTicketBrief) => t.status !== 'closed' && t.mergedIntoId === null;

/**
 * Обращение доступно отправителю: он автор, обращение открыто, и он всё ещё участник организации обращения
 * (как publisher у писем). Исключённый из организации не дописывает в её обращения через канал.
 */
async function ownOpen(tickets: ChannelTicketBrief[], userId: string): Promise<ChannelTicketBrief[]> {
  const mine = tickets.filter((t) => isOpen(t) && t.authorId === userId);
  const roles = new Map<string, boolean>();
  for (const orgId of new Set(mine.map((t) => t.orgId))) roles.set(orgId, (await replyRole(userId, orgId)) !== null);
  return mine.filter((t) => roles.get(t.orgId) === true);
}

/** Открытые обращения отправителя, которые ведутся в этом диалоге: новые изменения первыми. */
async function openTicketsOfThread(system: SystemActor, threadId: string, userId: string): Promise<ChannelTicketBrief[]> {
  const links = await withActor(system, (tx) =>
    tx
      .select({ ticketId: ticketChannelLinks.ticketId })
      .from(ticketChannelLinks)
      .where(and(eq(ticketChannelLinks.threadId, threadId), eq(ticketChannelLinks.isActive, true)))
      .orderBy(desc(ticketChannelLinks.createdOn))
      .limit(100),
  );
  const briefs = await ownOpen(await followMerged(system, await ticketBriefs(system, links.map((l) => l.ticketId))), userId);
  return briefs.sort((a, b) => b.modifiedOn.getTime() - a.modifiedOn.getTime());
}

/** Шагов по цепочке объединений: столько же держит модуль обращений при объединении. */
const MERGE_HOPS = 5;

/**
 * Объединённое обращение заменяется главным (HDH1, Б1; решение 0600): переписка в канале продолжается в нём, а не
 * в новом обращении. Связь диалога с главным обращением ставит запись сообщения (hooks.record), дальше ответы
 * сотрудника по главному уходят в этот диалог. Модуль обращений слоем ниже и сам связи каналов не переносит.
 */
async function followMerged(system: SystemActor, briefs: ChannelTicketBrief[]): Promise<ChannelTicketBrief[]> {
  const out = new Map<string, ChannelTicketBrief>();
  let current = briefs;
  for (let hop = 0; current.length > 0 && hop <= MERGE_HOPS; hop++) {
    const next: string[] = [];
    for (const brief of current) {
      if (brief.mergedIntoId === null) out.set(brief.ticketId, brief);
      else if (!out.has(brief.mergedIntoId)) next.push(brief.mergedIntoId);
    }
    current = next.length > 0 ? await ticketBriefs(system, [...new Set(next)]) : [];
  }
  return [...out.values()];
}

export async function resolveTicket(system: SystemActor, thread: Thread, ev: InboundEvent, userId: string): Promise<Route | { kind: 'ignore' }> {
  // 1. Ответ на сообщение обращения этого диалога: в это обращение, если оно открыто. Иначе дальше по правилам.
  if (ev.replyToExternalId) {
    const ref = (
      await withActor(system, (tx) =>
        tx
          .select({ ticketId: channelMessageRefs.ticketId })
          .from(channelMessageRefs)
          .where(and(eq(channelMessageRefs.threadId, thread.threadId), eq(channelMessageRefs.externalMessageId, ev.replyToExternalId as string)))
          .limit(1),
      )
    )[0];
    const ticket = ref ? (await ownOpen(await followMerged(system, await ticketBriefs(system, [ref.ticketId])), userId))[0] : undefined;
    if (ticket) return { kind: 'ticket', ticket, reply: true };
  }
  // 2. Группа: без явного действия ничего.
  if (thread.kind === 'group') return { kind: 'ignore' };
  // После /new или кнопки "Новое обращение": новое обращение (CH-22).
  if (wantsNew(thread)) return { kind: 'create' };
  const open = await openTicketsOfThread(system, thread.threadId, userId);
  // Обращение, выбранное кнопкой "Продолжить в Telegram/WhatsApp" (CR-12): сутки сообщения идут в него без вопроса.
  const focused = focusOf(thread);
  const chosen = focused ? open.find((t) => t.ticketId === focused) : undefined;
  if (chosen) return { kind: 'ticket', ticket: chosen };
  const only = open[0];
  // 3. Одно открытое с активностью за сутки: в него. 3а и 5: вопрос кнопками. 4: новое обращение.
  if (open.length === 1 && only && Date.now() - only.modifiedOn.getTime() <= ACTIVE_WITHIN_MS) return { kind: 'ticket', ticket: only };
  if (open.length === 0) return { kind: 'create' };
  return { kind: 'ask', tickets: open.slice(0, ASK_TICKETS_MAX) };
}

// --- Файлы (CH-18) ---

/** failedName: канал так и не отдал файл с этим именем, сообщение принимается без него (19.20). */
type Files = { files: IntakeFile[]; tooLargeMb: number | null; rejected: boolean; failedName?: string };

async function downloadFiles(ctx: Ctx): Promise<Files> {
  const file = ctx.ev.file;
  if (!file) return { files: [], tooLargeMb: null, rejected: false };
  const type = channelFileType(file.name, file.mime, 0);
  if (!type || CHANNEL_FILES_MAX < 1) return { files: [], tooLargeMb: null, rejected: true };
  const channelMax = ctx.adapter.capabilities.maxFileMb * 1024 * 1024;
  const limit = Math.min(channelMax, type.maxBytes);
  const tooLargeMb = Math.floor(limit / (1024 * 1024));
  if (file.size !== undefined && file.size > limit) return { files: [], tooLargeMb, rejected: false };
  let got: Awaited<ReturnType<ChannelAdapter['fetchFile']>>;
  try {
    got = await ctx.adapter.fetchFile(ctx.account, file.externalFileId, limit);
  } catch (error) {
    // Канал не отдал файл. Пока попытки есть, задача повторится. На последней попытке сообщение принимается без
    // файла: текст не теряется, в обращении видно, что файл был, клиента просят прислать его ещё раз.
    if (!ctx.lastTry && ctx.row.attempts < INBOUND_MAX_ATTEMPTS) throw error;
    logEvent('warn', 'channel.file_not_fetched', { accountId: ctx.account.accountId, inboundId: ctx.row.inboundId, error: error instanceof Error ? error.name : 'error' });
    return { files: [], tooLargeMb: null, rejected: false, failedName: type.fileName };
  }
  if (!got) return { files: [], tooLargeMb, rejected: false };
  return { files: [{ fileName: type.fileName, mime: type.mime, data: got.data }], tooLargeMb: null, rejected: false };
}

/**
 * Текст сообщения обращения: текст отправителя, иначе имена файлов. Файл не получен (failedName): после текста строка
 * об этом на языке обращения, чтобы сотрудник видел, что файл был; вместе не длиннее сообщения.
 */
function bodyOf(raw: string, got: Files, locale: Locale): { text: string; body: string } {
  const lost = got.failedName ? fileLostNote(locale, got.failedName) : '';
  const text = cut(raw, MESSAGE_BODY_MAX - (lost ? Array.from(lost).length + 2 : 0));
  return { text, body: [text, lost].filter(Boolean).join('\n\n') || got.files.map((f) => f.fileName).join(', ') };
}

// --- Сообщение в обращение ---

/**
 * Сообщение, которое ждало выбора обращения кнопкой: его строка и событие. last: последнее сообщение группы, вместе
 * с ним закрывается строка нажатой кнопки.
 */
type Pending = { row: Row; ev: InboundEvent; buttonRowId: string; last: boolean };

function hooks(ctx: Ctx, sender: { locale: Locale | null }, opts: { notices: (out: { number: number; dueOn?: Date | null }) => ChannelNotice[]; pending: Pending | null; replyTo?: string }): ChannelIntakeHooks {
  const target = opts.pending?.row ?? ctx.row;
  const ev = opts.pending?.ev ?? ctx.ev;
  return {
    async claim(tx) {
      const locked = (await tx.select({ processedOn: channelInbound.processedOn, result: channelInbound.result }).from(channelInbound).where(eq(channelInbound.inboundId, target.inboundId)).limit(1).for('update'))[0];
      if (!locked || locked.processedOn) return false;
      return opts.pending ? locked.result === 'awaiting_choice' : locked.result === null;
    },
    async record(tx, out) {
      await tx.update(channelInbound).set({ processedOn: sql`now()`, result: 'message', threadId: ctx.thread.threadId, ticketId: out.ticketId }).where(eq(channelInbound.inboundId, target.inboundId));
      if (opts.pending?.last)
        await tx
          .update(channelInbound)
          .set({ processedOn: sql`now()`, result: 'button', threadId: ctx.thread.threadId, ticketId: out.ticketId })
          .where(and(eq(channelInbound.inboundId, opts.pending.buttonRowId), isNull(channelInbound.processedOn)));
      // Новое обращение снимает отметку /new.
      if (out.messageId === null) await clearNewTx(tx, ctx.thread.threadId);
      await tx
        .insert(ticketChannelLinks)
        .values({ ticketId: out.ticketId, threadId: ctx.thread.threadId, rootExternalMessageId: out.messageId === null ? (ev.externalMessageId ?? null) : null })
        .onConflictDoUpdate({ target: [ticketChannelLinks.ticketId, ticketChannelLinks.threadId], set: { isActive: true } });
      if (ev.externalMessageId)
        await tx
          .insert(channelMessageRefs)
          .values({ threadId: ctx.thread.threadId, ticketId: out.ticketId, messageId: out.messageId, externalMessageId: ev.externalMessageId, direction: 'in' })
          .onConflictDoNothing({ target: [channelMessageRefs.threadId, channelMessageRefs.externalMessageId] });
      await enqueueNoticesTx(tx, ctx, opts.notices(out), localeOf(sender), out.ticketId, opts.replyTo);
    },
  };
}

/** Сообщения диалога, которые ждут выбора обращения, по порядку прихода. */
async function pendingOfThread(system: SystemActor, threadId: string): Promise<Row[]> {
  return withActor(system, (tx) =>
    tx
      .select()
      .from(channelInbound)
      .where(and(eq(channelInbound.threadId, threadId), eq(channelInbound.result, 'awaiting_choice'), isNull(channelInbound.processedOn)))
      .orderBy(asc(channelInbound.receivedOn), asc(channelInbound.inboundId))
      .limit(50),
  );
}

type Outcome = { result: InboundResult; ticket: ChannelTicketBrief | null };

async function intoTicket(ctx: Ctx, sender: Sender, pending: Pending | null, forced: Route | null = null): Promise<InboundResult> {
  return (await intoTicketOutcome(ctx, sender, pending, forced)).result;
}

async function intoTicketOutcome(ctx: Ctx, sender: Sender, pending: Pending | null, forced: Route | null): Promise<Outcome> {
  const ev = pending?.ev ?? ctx.ev;
  const route = forced ?? (await resolveTicket(ctx.system, ctx.thread, ev, sender.userId));
  if (route.kind === 'ignore') return { result: await finish(ctx, 'ignored'), ticket: null };
  // Новое сообщение, пока в диалоге ждут ответа кнопкой (выбор обращения, подсказка, влияние): присоединяется к
  // ожиданию без нового вопроса, кнопка разберёт все ждущие сообщения по порядку. Ответ на сообщение обращения идёт
  // в это обращение. Новое обращение у опознанного в Telegram начинается с подсказки (веха C1, решение 7).
  if (!pending && !forced && !(route.kind === 'ticket' && route.reply) && (ev.text?.trim() || ev.file)) {
    const waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
    const draft = route.kind === 'create' && guided(ctx) && sender.state !== 'guest';
    if (waiting.length > 0 || route.kind === 'ask' || draft) return { result: await awaitChoice(ctx, sender, route, waiting.length === 0), ticket: null };
  }
  const got = await downloadFiles(pending ? { ...ctx, ev } : ctx);
  const { text, body } = bodyOf((ev.text ?? '').trim(), got, localeOf(sender));
  const fileNotices = (number?: number): ChannelNotice[] =>
    got.failedName
      ? [{ notice: 'file_failed', ...(number ? { number } : {}) }]
      : got.tooLargeMb !== null
        ? [{ notice: 'file_too_large', mb: got.tooLargeMb, ...(number ? { number } : {}) }]
        : got.rejected
          ? [{ notice: 'file_rejected' }]
          : [];
  if (!body) {
    if (pending) {
      await closeRows(ctx, [pending.row.inboundId], 'ignored');
      return { result: 'ignored', ticket: null };
    }
    return { result: await finish(ctx, 'ignored', fileNotices(route.kind === 'ticket' ? route.ticket.number : undefined), sender), ticket: null };
  }

  // Выбор обращения кнопкой уже разобран выше; сюда приходит только из ожидания.
  if (route.kind === 'ask') return { result: 'awaiting_choice', ticket: null };

  const source = SOURCE_OF_KIND[ctx.account.kind];
  if (route.kind === 'ticket') {
    const done = await appendChannelMessage(
      ctx.system,
      { ticketId: route.ticket.ticketId, orgId: route.ticket.orgId, authorId: sender.userId, body, source, files: got.files },
      hooks(ctx, sender, { notices: (out) => fileNotices(out.number), pending }),
    );
    return { result: done ? 'message' : 'duplicate', ticket: route.ticket };
  }

  // Новое обращение. Предел на отправителя, как у писем (C-T9), считается один раз на событие.
  const event = pending?.row ?? ctx.row;
  if ((await firstAttempt(`${event.inboundId}:ticket`)) && !(await consumeRateLimit(rateKey('channel:ticket', `${ctx.account.accountId}:${ev.sender.externalId}`), RATE_RULES.channelTicketPerSender)).allowed) {
    if (pending) {
      await closeRows(ctx, [pending.row.inboundId], 'rate_limited');
      return { result: 'rate_limited', ticket: null };
    }
    return { result: await finish(ctx, 'rate_limited', [], sender), ticket: null };
  }
  const guest = sender.state === 'guest';
  // Неопознанному номер не чаще раза в час на отправителя (FR-EM-07), как у писем.
  const ack = !guest || (await consumeRateLimit(rateKey('channel:ack', `${ctx.account.accountId}:${ev.sender.externalId}`), TICKET_RATE_RULES.unidentifiedAckPerSender)).allowed;
  const title = cut((text || body).replace(/\s+/gu, ' ').trim(), TITLE_MAX) || body.slice(0, TITLE_MAX);
  // Профиль аккаунта (план EXT1-3): очередь нового обращения и запуск помощника первой линии.
  const profile = await profileOf(ctx.system, ctx.account.accountId);
  const created = await newChannelTicket(
    ctx.system,
    { orgId: sender.orgId, authorId: sender.userId, sender: sender.state, locale: localeOf(sender), title, body, source, files: got.files, ...(route.impact ? { impact: route.impact } : {}), queue: profile.queue, assistant: profile.aiEnabled },
    hooks(ctx, sender, {
      notices: (out) => [
        ...(ack ? [guest ? { notice: 'created_guest' as const, number: out.number } : { notice: 'created' as const, number: out.number, ...(out.dueOn ? { due: out.dueOn.toISOString() } : {}) }] : []),
        // Гостю мессенджера с клавиатурой: приглашение привязаться (19.7, веха C1).
        ...(ack && guest && ctx.adapter.capabilities.keyboard ? linkPrompt(ctx) : []),
        ...fileNotices(out.number),
      ],
      pending,
    }),
  );
  const ticket = created ? ((await ticketBriefs(ctx.system, [created.ticketId]))[0] ?? null) : null;
  return { result: created ? 'message' : 'duplicate', ticket };
}

const guided = (ctx: Ctx) => (GUIDED_KINDS as readonly string[]).includes(ctx.account.kind);

/** Клиент-отправитель как актор: команды, подсказка и кнопки идут от его имени. Нет действующего членства: null. */
async function clientOf(sender: Sender): Promise<ClientActor | null> {
  const role = await replyRole(sender.userId, sender.orgId);
  return role ? { type: 'client', userId: sender.userId, orgId: sender.orgId, orgRole: role } : null;
}

/**
 * Вопрос нового обращения (веха C1, решение 7; CH-23, SC1): подсказка решения из базы тем же сервисом, что форма
 * портала (сессия подсказки: строка ожидания), иначе сразу вопрос о влиянии. Поиск идёт от имени клиента.
 */
async function draftNotice(ctx: Ctx, sender: Sender, anchor: string, text: string): Promise<ChannelNotice> {
  const client = await clientOf(sender);
  if (client) {
    try {
      const found = await suggestForClient({ actor: client }, { text: cut(text.trim(), SUGGEST_QUERY_MAX), sessionId: anchor, locale: localeOf(sender) });
      const best = found.items[0];
      if (best && sender.state !== 'guest') return {
        notice: 'suggest', anchor, number: best.number, title: best.title,
        recipient: { userId: client.userId, orgId: client.orgId, role: client.orgRole, verified: sender.state },
      };
    } catch (error) {
      // Подсказка не нашлась (сбой поиска): вопрос о влиянии, обращение не теряется.
      logEvent('warn', 'channel.suggest_failed', { accountId: ctx.account.accountId, error: error instanceof Error ? error.name : 'error' });
    }
  }
  return { notice: 'impact', anchor };
}

/**
 * Сообщение ждёт ответа кнопкой строкой awaiting_choice (19.6, правила 3а и 5; веха C1, решение 7). first: в диалоге
 * ещё никто не ждёт, бот задаёт вопрос (к какому обращению, подсказка или влияние); иначе сообщение присоединяется.
 */
async function awaitChoice(ctx: Ctx, sender: Sender, route: Route, first: boolean): Promise<InboundResult> {
  const notice: ChannelNotice | null = !first
    ? null
    : route.kind === 'ask'
      ? { notice: 'ask', anchor: ctx.row.inboundId, tickets: route.tickets.map((t) => ({ number: t.number, title: t.title })) }
      : await draftNotice(ctx, sender, ctx.row.inboundId, ctx.ev.text ?? '');
  const wrote = await withActor(ctx.system, async (tx) => {
    const locked = (await tx.select({ processedOn: channelInbound.processedOn, result: channelInbound.result }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
    if (!locked || locked.processedOn || locked.result !== null) return false;
    await tx.update(channelInbound).set({ result: 'awaiting_choice', threadId: ctx.thread.threadId }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
    if (notice) await enqueueNoticesTx(tx, ctx, [notice], localeOf(sender));
    if (notice && notice.notice !== 'ask') await clearNewTx(tx, ctx.thread.threadId);
    return true;
  });
  if (wrote && notice) await wakeOutbox();
  return 'awaiting_choice';
}

/** Закрывает строки ожидания без сообщения (пустое, сверх предела): с итогом в строке, а не молча. */
async function closeRows(ctx: Ctx, ids: string[], result: InboundResult): Promise<void> {
  await withActor(ctx.system, (tx) =>
    tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result, threadId: ctx.thread.threadId })
      .where(and(inArray(channelInbound.inboundId, ids), isNull(channelInbound.processedOn))),
  );
}

// --- Кнопка выбора обращения ---

/** Данные кнопки: "t:<номер|new>:<строка вопроса>". Строка вопроса связывает нажатие с ожиданием этого диалога. */
function choiceOf(data: string): { choice: string; anchor: string | null } | null {
  const match = new RegExp(`^${CHOICE_PREFIX}(new|[0-9]{1,9})(?::([0-9a-f-]{36}))?$`).exec(data);
  return match ? { choice: match[1] as string, anchor: match[2] ?? null } : null;
}

/**
 * Нажатие кнопки разбирает все ждущие сообщения диалога по порядку (проверка C0: раньше разбиралось только последнее,
 * остальные терялись). Первое идёт в выбранное обращение или создаёт новое, следующие дописываются в него же. Кнопка
 * чужого или уже отвеченного вопроса отвечает "выбор устарел", строка кнопки закрывается в любом случае.
 */
async function runChoice(ctx: Ctx, sender: Sender): Promise<InboundResult> {
  const data = ctx.ev.button?.data ?? '';
  if (data.startsWith(AI_PREFIX)) return runAiButton(ctx, sender, data);
  if (data.startsWith(DEFLECT_PREFIX)) return runDeflect(ctx, sender, data);
  if (data.startsWith(IMPACT_PREFIX)) return runImpact(ctx, sender, data);
  const parsed = choiceOf(data);
  if (!parsed) return finish(ctx, 'ignored');
  const waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
  // Повтор задачи этой кнопки после сбоя посреди разбора: якорь уже стал сообщением обращения, остальные ждущие
  // сообщения дописываются в то же обращение.
  const resumed = parsed.anchor !== null && !waiting.some((r) => r.inboundId === parsed.anchor) ? await resumedTicket(ctx, sender, parsed.anchor) : null;
  if (!resumed && (waiting.length === 0 || (parsed.anchor !== null && !waiting.some((r) => r.inboundId === parsed.anchor)))) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
  let route: Route;
  if (resumed) route = { kind: 'ticket', ticket: resumed };
  else if (parsed.choice === 'new') {
    // "Новый вопрос" у опознанного в Telegram: сначала подсказка и влияние (веха C1, решение 7), ожидание остаётся.
    if (guided(ctx) && sender.state !== 'guest') {
      const first = waiting[0] as Row;
      const text = waiting.map((r) => ctx.adapter.parse(r.raw)[0]?.text ?? '').join('\n');
      const notice = await draftNotice(ctx, sender, first.inboundId, text);
      return finish(ctx, 'button', [notice], sender);
    }
    route = { kind: 'create' };
  } else {
    // Выбрать можно только своё открытое обращение этого диалога: те же правила, что у вопроса.
    const ticket = (await openTicketsOfThread(ctx.system, ctx.thread.threadId, sender.userId)).find((t) => t.number === Number(parsed.choice));
    if (!ticket) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
    route = { kind: 'ticket', ticket };
  }
  for (const [index, row] of waiting.entries()) {
    const ev = ctx.adapter.parse(row.raw)[0];
    if (!ev) {
      await closeRows(ctx, [row.inboundId], 'ignored');
      continue;
    }
    const outcome = await intoTicketOutcome(ctx, sender, { row, ev, buttonRowId: ctx.row.inboundId, last: index === waiting.length - 1 }, route);
    // Новое обращение создано первым сообщением: следующие ждущие дописываются в него.
    if (outcome.ticket && route.kind === 'create') route = { kind: 'ticket', ticket: outcome.ticket };
  }
  // Строка кнопки закрывается, даже если последнее сообщение уже разобрал другой процесс.
  await closeRows(ctx, [ctx.row.inboundId], 'button');
  return 'button';
}

// --- Подсказка, влияние и ответ AI-помощника кнопками (веха C1, решения 7 и 8; CH-23) ---

const DEFLECT_RE = new RegExp(`^${DEFLECT_PREFIX}(h|n):([0-9]{1,9}):([0-9a-f-]{36})$`);
const IMPACT_RE = new RegExp(`^${IMPACT_PREFIX}(blocker|major|minor|question):([0-9a-f-]{36})$`);
const AI_RE = new RegExp(`^${AI_PREFIX}(h|n|s|p0|p1):([0-9a-f-]{36})$`);

/** Ждущие сообщения диалога, если нажатая кнопка относится к текущему ожиданию; иначе null ("выбор устарел"). */
async function waitingFor(ctx: Ctx, anchor: string): Promise<Row[] | null> {
  const waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
  return waiting.some((r) => r.inboundId === anchor) ? waiting : null;
}

/**
 * Обращение, в которое эта же кнопка уже начала разбирать ждущие сообщения (проверка 08.12.2026): строка вопроса
 * стала сообщением обращения после того, как пришло это нажатие. Так бывает только при повторе задачи после сбоя
 * посреди разбора (или у двойного нажатия на тот же вопрос): оставшиеся ждущие сообщения диалога идут в то же
 * обращение, а не ждут ночного разбора. Старая кнопка давно отвеченного вопроса сюда не попадает: её вопрос разобран
 * раньше нажатия. Обращение по-прежнему своё и открытое, иначе null.
 */
async function resumedTicket(ctx: Ctx, sender: Sender, anchor: string): Promise<ChannelTicketBrief | null> {
  const row = (
    await withActor(ctx.system, (tx) =>
      tx
        .select({ ticketId: channelInbound.ticketId })
        .from(channelInbound)
        .where(
          and(
            eq(channelInbound.inboundId, anchor),
            eq(channelInbound.threadId, ctx.thread.threadId),
            eq(channelInbound.result, 'message'),
            isNotNull(channelInbound.ticketId),
            gte(channelInbound.processedOn, ctx.row.receivedOn),
          ),
        )
        .limit(1),
    )
  )[0];
  if (!row?.ticketId) return null;
  return (await ownOpen(await ticketBriefs(ctx.system, [row.ticketId]), sender.userId))[0] ?? null;
}

/**
 * "Помогло" под подсказкой: обращение не создаётся, исход подсказки и отметка решения пишутся тем же сервисом, что
 * кнопки портала. "Не помогло": исход not_helped и вопрос о влиянии с той же строкой ожидания.
 */
async function runDeflect(ctx: Ctx, sender: Sender, data: string): Promise<InboundResult> {
  const match = DEFLECT_RE.exec(data);
  if (!match) return finish(ctx, 'ignored');
  const [, choice, number, anchor] = match as unknown as [string, 'h' | 'n', string, string];
  const waiting = await waitingFor(ctx, anchor);
  const client = waiting ? await clientOf(sender) : null;
  if (!waiting || !client) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
  if (choice === 'n') {
    await recordSuggestNotHelped({ actor: client }, { sessionId: anchor }).catch(quiet('channel.suggest_outcome_failed'));
    return finish(ctx, 'button', [{ notice: 'impact', anchor }], sender);
  }
  await recordSolutionFeedback({ actor: client }, { number: Number(number), outcome: 'helped', sessionId: anchor }).catch(quiet('channel.suggest_outcome_failed'));
  return finish(ctx, 'button', [{ notice: 'deflected' }], sender, waiting.map((r) => r.inboundId), 'deflected');
}

/** Влияние выбрано: все ждущие сообщения становятся одним новым обращением с приоритетом по влиянию (CH-23, SC1). */
async function runImpact(ctx: Ctx, sender: Sender, data: string): Promise<InboundResult> {
  const match = IMPACT_RE.exec(data);
  if (!match) return finish(ctx, 'ignored');
  const [, impact, anchor] = match as unknown as [string, Impact, string];
  let waiting = await waitingFor(ctx, anchor);
  // Повтор задачи после сбоя посреди разбора: обращение уже создано первым сообщением, остальные дописываются в него.
  const resumed = waiting ? null : await resumedTicket(ctx, sender, anchor);
  if (resumed) waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
  if (!waiting) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
  let route: Route = resumed ? { kind: 'ticket', ticket: resumed } : { kind: 'create', impact };
  let createdId: string | null = resumed?.ticketId ?? null;
  for (const [index, row] of waiting.entries()) {
    const ev = ctx.adapter.parse(row.raw)[0];
    if (!ev) {
      await closeRows(ctx, [row.inboundId], 'ignored');
      continue;
    }
    const outcome = await intoTicketOutcome(ctx, sender, { row, ev, buttonRowId: ctx.row.inboundId, last: index === waiting.length - 1 }, route);
    if (outcome.ticket && route.kind === 'create') {
      createdId = outcome.ticket.ticketId;
      route = { kind: 'ticket', ticket: outcome.ticket };
    }
  }
  await closeRows(ctx, [ctx.row.inboundId], 'button');
  // Обращение создано после показа подсказки: исход сессии подсказки ticket_created, как в портале.
  const client = createdId ? await clientOf(sender) : null;
  if (client && createdId) await recordSuggestTicket({ actor: client }, { sessionId: anchor, ticketId: createdId }).catch(quiet('channel.suggest_outcome_failed'));
  return 'button';
}

/** Кнопка под ответом AI-помощника: та же функция, что кнопки портала, от имени получателя (CH-23). */
async function runAiButton(ctx: Ctx, sender: Sender, data: string): Promise<InboundResult> {
  const match = AI_RE.exec(data);
  if (!match) return finish(ctx, 'ignored');
  const [, code, messageId] = match as unknown as [string, 'h' | 'n' | 's' | 'p0' | 'p1', string];
  if (sender.state === 'guest') return finish(ctx, 'button', [{ notice: 'ai_result', result: 'invalid' }], sender);
  // Вариант уточняющего вопроса (веха C4, CH-44): ответ решением уйдёт в диалог тем же путём, что ответ Теза.
  if (code === 'p0' || code === 'p1') {
    const picked = await aiPickByChannel(sender.userId, messageId, code === 'p0' ? 0 : 1);
    return picked.ok ? finish(ctx, 'button') : finish(ctx, 'button', [{ notice: 'ai_result', result: picked.code === 'already_done' ? 'already' : 'invalid' }], sender);
  }
  const result = await aiFeedbackByChannel(sender.userId, messageId, code === 'h' ? 'helped' : code === 'n' ? 'not_helped' : 'need_staff');
  const shown = result.ok ? (result.choice === 'helped' ? 'helped' : result.choice === 'not_helped' ? 'not_helped' : 'need_staff') : result.code === 'already_done' ? 'already' : 'invalid';
  return finish(ctx, 'button', [{ notice: 'ai_result', result: shown }], sender);
}

/**
 * Ожидания без ответа дольше суток (клиент не нажал кнопку): сообщения диалога становятся новым обращением, а не
 * пропадают через 30 дней вместе с сырыми событиями. Ночная задача.
 */
export async function resolveStalePending(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - ACTIVE_WITHIN_MS);
  const threads = await withActor(system, (tx) =>
    tx
      .selectDistinct({ threadId: channelInbound.threadId })
      .from(channelInbound)
      .where(and(eq(channelInbound.result, 'awaiting_choice'), isNull(channelInbound.processedOn), lt(channelInbound.receivedOn, before)))
      .limit(100),
  );
  let resolved = 0;
  for (const { threadId } of threads) {
    if (!threadId) continue;
    const waiting = await pendingOfThread(system, threadId);
    const first = waiting[0];
    if (!first) continue;
    const account = await accountById(system, first.accountId);
    const adapter = account && isMessaging(account.kind) ? adapterFor(account.kind) : null;
    const thread = (await withActor(system, (tx) => tx.select().from(channelThreads).where(eq(channelThreads.threadId, threadId)).limit(1)))[0];
    const ev = adapter?.parse(first.raw)[0];
    if (!account || !adapter || !thread || !ev || !isMessaging(account.kind)) continue;
    const ctx: Ctx = { system, row: first, account: { ...account, kind: account.kind }, adapter, ev, thread, lastTry: true };
    const found = await resolveChannelSender({ kind: IDENTITY_OF_KIND[account.kind], externalId: ev.sender.externalId });
    if (found.state === 'none') {
      await closeRows(ctx, waiting.map((r) => r.inboundId), 'ignored');
      continue;
    }
    let route: Route = { kind: 'create' };
    for (const [index, row] of waiting.entries()) {
      const rowEv = adapter.parse(row.raw)[0];
      if (!rowEv) continue;
      const outcome = await intoTicketOutcome(ctx, found, { row, ev: rowEv, buttonRowId: row.inboundId, last: index === waiting.length - 1 }, route);
      if (outcome.ticket && route.kind === 'create') route = { kind: 'ticket', ticket: outcome.ticket };
      resolved += 1;
    }
  }
  return resolved;
}

// --- Точные команды без модели (19.10; C-I3, C-I4) ---

function numberOf(arg: string | undefined): number | null {
  const match = /^(?:SUP-?)?([0-9]{1,9})$/i.exec((arg ?? '').trim());
  return match ? Number(match[1]) : null;
}

/**
 * Контакт отправителя (веха C1, CH-08, CH-15; решение 5). Чужой контакт номера не даёт (C-T4). Привязанный
 * пользователь сохраняет номер в учётной записи. Неопознанный: номер совпал с номером действующего клиента, аккаунт
 * получает привязку phone_match (создаёт обращения в его организации, видит только свои); иначе остаётся гостем.
 */
async function runContact(ctx: Ctx): Promise<InboundResult> {
  // Номер из контакта не хранится в сыром событии (проверка C1, В5): он нужен только для сверки ниже.
  await withActor(ctx.system, (tx) => tx.update(channelInbound).set({ raw: sql`${channelInbound.raw} #- '{message,contact,phone_number}'` }).where(eq(channelInbound.inboundId, ctx.row.inboundId)));
  const kind = IDENTITY_OF_KIND[ctx.account.kind];
  const { externalId, displayName, phone, languageCode } = ctx.ev.sender;
  const asked = { locale: languageCode ? resolveLocale({ acceptLanguage: languageCode }) : null };
  if (!phone) return finish(ctx, 'command', [{ notice: 'phone_not_own' }], asked);
  if ((await channelVerified(kind, externalId)) === 'linked') {
    const sender = await resolveChannelSender({ kind, externalId });
    const saved = await saveMessengerPhone(sender.userId, phone);
    return finish(ctx, 'command', [{ notice: saved === 'taken' ? 'phone_taken' : 'phone_saved' }], sender.locale ? sender : asked);
  }
  const matched = await matchChannelPhone({ kind, externalId, ...(displayName ? { displayName } : {}), phone });
  const sender = await resolveChannelSender({ kind, externalId, ...(displayName ? { displayName } : {}) });
  if (ctx.thread.userId !== sender.userId) await setThreadUser(ctx.system, ctx.thread.threadId, sender.userId);
  return finish(ctx, 'command', [{ notice: matched.state === 'matched' ? 'phone_matched' : 'phone_unknown' }], sender.locale ? sender : asked);
}

// --- Группы проектов (веха C2; CH-02, CH-24, CH-25, CH-27, CH-55; план C2, решения 1-5) ---

/** Язык бота в группе: выбирается на экране каналов, по умолчанию русский. */
const groupLocale = (thread: Thread): { locale: Locale } => {
  const lang = (thread.settings as { lang?: unknown }).lang;
  return { locale: lang === 'uz' || lang === 'en' ? lang : 'ru' };
};

/**
 * Сырое событие группы, не ставшее сообщением обращения, сокращается до номера события (CH-27, C-T7 строже ТЗ):
 * чужая переписка группы не лежит в базе 30 дней.
 */
async function scrubRawTx(tx: Tx, inboundId: string): Promise<void> {
  await tx.update(channelInbound).set({ raw: sql`jsonb_build_object('update_id', ${channelInbound.raw} -> 'update_id')` }).where(eq(channelInbound.inboundId, inboundId));
}

/** Итог события группы без сообщения обращения: отметка, сокращение сырого события и сообщения бота в группу. */
async function finishGroup(ctx: Ctx, result: InboundResult, notices: ChannelNotice[] = [], replyTo?: string): Promise<InboundResult> {
  const wrote = await withActor(ctx.system, async (tx) => {
    const locked = (await tx.select({ processedOn: channelInbound.processedOn }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
    if (!locked || locked.processedOn) return false;
    await tx.update(channelInbound).set({ processedOn: sql`now()`, result, threadId: ctx.thread.threadId }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
    await scrubRawTx(tx, ctx.row.inboundId);
    await enqueueNoticesTx(tx, ctx, notices, groupLocale(ctx.thread).locale, undefined, replyTo);
    return true;
  });
  if (wrote && notices.length > 0) await wakeOutbox();
  return result;
}

/** Текст сообщения без упоминания бота. */
const withoutMention = (text: string, botName: string) => text.replace(new RegExp(`@${botName}\\b`, 'giu'), '').replace(/\s+/gu, ' ').trim();

async function runGroup(ctx: Ctx): Promise<InboundResult> {
  const ev = ctx.ev;
  if (ev.kind === 'membership') return groupMembership(ctx);
  if (ev.kind === 'migrate') return groupMigrate(ctx);
  if (ctx.account.status === 'disabled') return finishGroup(ctx, 'disabled');
  const botName = String(ctx.account.config.username ?? '').toLowerCase();
  const mentioned = botName !== '' && (ev.mentions ?? []).includes(botName);
  if (ev.kind === 'command' && ev.command?.name === 'connect') return groupConnect(ctx);
  const ticketCommand = ev.kind === 'command' && ev.command?.name === 'ticket';
  const replyTicket = !ticketCommand && ev.replyToExternalId ? await groupTicketOfReply(ctx, ev.replyToExternalId) : null;
  // Явное действие (CH-25): команда, упоминание бота или ответ на сообщение обращения этой группы. Остальное не хранится.
  if (!ticketCommand && !mentioned && !replyTicket) return finishGroup(ctx, 'ignored');
  if (await firstAttempt(ctx.row.inboundId)) {
    const limit = await consumeRateLimit(rateKey('channel:sender', `${ctx.account.accountId}:${ev.sender.externalId}`), RATE_RULES.channelPerSender);
    if (!limit.allowed) return finishGroup(ctx, 'rate_limited');
  }
  const orgId = ctx.thread.orgId;
  if (!orgId) {
    const tell = (await consumeRateLimit(`channel:group-unbound:${ctx.thread.threadId}`, RATE_RULES.channelDisabledNotice)).allowed;
    return finishGroup(ctx, 'ignored', tell ? [{ notice: 'group_unbound' }] : []);
  }
  if (replyTicket) {
    // Ответ на сообщение бота по обращению этой группы: в обращение, от любого участника группы (CH-27).
    const author = await groupAuthor({ orgId, externalId: ev.sender.externalId, ...(ev.sender.displayName ? { displayName: ev.sender.displayName } : {}) });
    if (author === 'staff' || author === 'unconfirmed') return finishGroup(ctx, 'ignored');
    const got = await downloadFiles(ctx);
    const lang = groupLocale(ctx.thread);
    const { body } = bodyOf(withoutMention(ev.text ?? '', botName), got, lang.locale);
    if (!body) return finishGroup(ctx, 'ignored');
    const done = await appendChannelMessage(
      ctx.system,
      { ticketId: replyTicket.ticketId, orgId: replyTicket.orgId, authorId: author.userId, body, source: SOURCE_OF_KIND[ctx.account.kind], files: got.files, assistant: false },
      hooks(ctx, lang, { notices: () => [], pending: null }),
    );
    // AI-помощник в группе отвечает один раз (19.7.7): ответ клиента в цепочке передаёт обращение сотруднику.
    if (done && (await groupAiPosted(ctx, replyTicket.ticketId))) await aiHandoff({ type: 'system', job: 'channel.group' }, { ticketId: replyTicket.ticketId, reason: 'reply_limit', questionIds: [] }).catch(quiet('channel.group_handoff_failed', false));
    return done ? 'message' : 'duplicate';
  }
  // Новое обращение: /ticket в ответ на сообщение (автор и текст исходного сообщения) или упоминание бота.
  const source = ticketCommand ? ev.replied : { externalMessageId: ev.externalMessageId ?? ev.externalEventId, sender: { ...ev.sender, isBot: false }, text: ev.text, file: ev.file };
  if (!source) return finishGroup(ctx, 'command', [{ notice: 'group_ticket_how' }], ev.externalMessageId);
  if (source.sender.isBot) return finishGroup(ctx, 'command', [{ notice: 'group_not_client' }], ev.externalMessageId);
  // Исходное сообщение уже стало обращением (второй /ticket на то же сообщение): номер прежнего, нового нет (проверка C2).
  const already = await groupTicketOfMessage(ctx, source.externalMessageId);
  if (already) return finishGroup(ctx, 'command', [{ notice: 'group_exists', number: already }], ev.externalMessageId);
  const author = await groupAuthor({ orgId, externalId: source.sender.externalId, ...(source.sender.displayName ? { displayName: source.sender.displayName } : {}) });
  if (author === 'staff') return finishGroup(ctx, 'command', [{ notice: 'group_not_client' }], ev.externalMessageId);
  if (author === 'unconfirmed') return finishGroup(ctx, 'command', [{ notice: 'group_unconfirmed' }], ev.externalMessageId);
  if ((await firstAttempt(`${ctx.row.inboundId}:ticket`)) && !(await consumeRateLimit(rateKey('channel:ticket', `${ctx.account.accountId}:${ev.sender.externalId}`), RATE_RULES.channelTicketPerSender)).allowed)
    return finishGroup(ctx, 'rate_limited');
  const rootCtx: Ctx = { ...ctx, ev: { ...ev, externalMessageId: source.externalMessageId, ...(source.file ? { file: source.file } : {}) } };
  if (!source.file) delete (rootCtx.ev as { file?: unknown }).file;
  const got = await downloadFiles(rootCtx);
  const lang = groupLocale(ctx.thread);
  const { text, body } = bodyOf(withoutMention(source.text ?? '', botName), got, lang.locale);
  if (!body) return finishGroup(ctx, 'command', [{ notice: 'group_ticket_how' }], ev.externalMessageId);
  const title = cut((text || body).replace(/\s+/gu, ' ').trim(), TITLE_MAX) || body.slice(0, TITLE_MAX);
  const profile = await profileOf(ctx.system, ctx.account.accountId);
  const created = await newChannelTicket(
    ctx.system,
    { orgId, authorId: author.userId, sender: 'group', locale: lang.locale, title, body, source: SOURCE_OF_KIND[ctx.account.kind], files: got.files, ...(author.unconfirmed ? { unconfirmed: true } : {}), queue: profile.queue, assistant: profile.aiEnabled },
    hooks(rootCtx, lang, { notices: (out) => [{ notice: 'group_created', number: out.number }], pending: null, replyTo: source.externalMessageId }),
  );
  return created ? 'message' : 'duplicate';
}

/** Ответ AI-помощника уже ушёл в эту группу: следующий ответ клиента передаёт обращение сотруднику (19.7.7). */
async function groupAiPosted(ctx: Ctx, ticketId: string): Promise<boolean> {
  const link = (await withActor(ctx.system, (tx) => tx.select({ at: ticketChannelLinks.aiPostedOn }).from(ticketChannelLinks).where(and(eq(ticketChannelLinks.ticketId, ticketId), eq(ticketChannelLinks.threadId, ctx.thread.threadId))).limit(1)))[0];
  return Boolean(link?.at);
}

/** Номер обращения, которым уже стало сообщение группы (ссылка на сообщение в этом диалоге). */
async function groupTicketOfMessage(ctx: Ctx, externalMessageId: string): Promise<number | null> {
  const ref = (
    await withActor(ctx.system, (tx) =>
      tx
        .select({ ticketId: channelMessageRefs.ticketId })
        .from(channelMessageRefs)
        .where(and(eq(channelMessageRefs.threadId, ctx.thread.threadId), eq(channelMessageRefs.externalMessageId, externalMessageId)))
        .limit(1),
    )
  )[0];
  if (!ref) return null;
  return (await ticketBriefs(ctx.system, [ref.ticketId]))[0]?.number ?? null;
}

/** Открытое обращение этой группы, на сообщение которого ответили (правило 1 в группе). */
async function groupTicketOfReply(ctx: Ctx, replyTo: string): Promise<ChannelTicketBrief | null> {
  const ref = (
    await withActor(ctx.system, (tx) =>
      tx
        .select({ ticketId: channelMessageRefs.ticketId })
        .from(channelMessageRefs)
        .innerJoin(ticketChannelLinks, and(eq(ticketChannelLinks.ticketId, channelMessageRefs.ticketId), eq(ticketChannelLinks.threadId, channelMessageRefs.threadId), eq(ticketChannelLinks.isActive, true)))
        .where(and(eq(channelMessageRefs.threadId, ctx.thread.threadId), eq(channelMessageRefs.externalMessageId, replyTo)))
        .limit(1),
    )
  )[0];
  if (!ref) return null;
  const ticket = (await ticketBriefs(ctx.system, [ref.ticketId]))[0];
  return ticket && isOpen(ticket) && ticket.orgId === ctx.thread.orgId && ticket.visibility === 'org' ? ticket : null;
}

/** Бота добавили в группу, удалили или изменили его права (план C2, решение 1; CH-55). */
async function groupMembership(ctx: Ctx): Promise<InboundResult> {
  const status = ctx.ev.membership?.status ?? '';
  const gone = status === 'left' || status === 'kicked';
  const to = gone ? 'closed' : 'active';
  await withActor(ctx.system, async (tx) => {
    await tx
      .update(channelThreads)
      .set({
        status: to,
        statusReason: gone ? 'bot_removed' : null,
        ...(ctx.ev.chatTitle ? { settings: sql`${channelThreads.settings} || ${JSON.stringify({ title: ctx.ev.chatTitle, botAdmin: status === 'administrator' })}::jsonb` } : {}),
      })
      .where(eq(channelThreads.threadId, ctx.thread.threadId));
    // Бота удалили: обращения группы больше не получают сообщений из неё.
    if (gone) await tx.update(ticketChannelLinks).set({ isActive: false }).where(eq(ticketChannelLinks.threadId, ctx.thread.threadId));
    // Закрытие группы и возврат бота видны в журнале той же транзакцией (аудит удобства 06.12.2026, А9).
    await groupChangeAuditTx(tx, ctx.thread, to, gone ? 'bot_removed' : 'bot_added');
  });
  if (gone) return finishGroup(ctx, 'command');
  // Бота вернули в привязанную группу: бот снова объявляет организацию, привязка не оживает молча (проверка C2).
  const orgName = ctx.thread.orgId && status !== 'administrator' ? await organizationName(ctx.thread.orgId) : null;
  const notices: ChannelNotice[] = status === 'administrator' ? [{ notice: 'group_admin' }] : ctx.thread.orgId ? [{ notice: 'group_linked', org: orgName ?? '' }] : [{ notice: 'group_hello' }];
  return finishGroup({ ...ctx, thread: { ...ctx.thread, status: 'active' } }, 'command', notices);
}

/** Группа стала супергруппой: диалог переходит на новый идентификатор вместе с привязкой и настройками. */
async function groupMigrate(ctx: Ctx): Promise<InboundResult> {
  const to = ctx.ev.migrateTo;
  if (!to) return finishGroup(ctx, 'ignored');
  // Изменение привязки и запись журнала аудита в одной транзакции (правило CLAUDE.md; аудит удобства 06.12.2026, А8).
  await withActor(ctx.system, async (tx) => {
    const audit = () =>
      ctx.thread.orgId
        ? writeAudit(tx, { action: 'channel.group_changed', objectType: 'channel_thread', objectId: ctx.thread.threadId, orgId: ctx.thread.orgId, diff: { migratedTo: to } })
        : Promise.resolve();
    const existing = (await tx.select({ threadId: channelThreads.threadId }).from(channelThreads).where(and(eq(channelThreads.accountId, ctx.account.accountId), eq(channelThreads.externalId, to))).limit(1))[0];
    if (!existing) {
      await tx.update(channelThreads).set({ externalId: to }).where(eq(channelThreads.threadId, ctx.thread.threadId));
      await audit();
      return;
    }
    // Новая супергруппа уже прислала событие: привязка и настройки переходят к её диалогу, прежний закрывается.
    await tx.update(channelThreads).set({ orgId: ctx.thread.orgId, linkedBy: ctx.thread.linkedBy, settings: ctx.thread.settings }).where(eq(channelThreads.threadId, existing.threadId));
    await tx.update(ticketChannelLinks).set({ threadId: existing.threadId }).where(eq(ticketChannelLinks.threadId, ctx.thread.threadId));
    await tx.update(channelMessageRefs).set({ threadId: existing.threadId }).where(eq(channelMessageRefs.threadId, ctx.thread.threadId));
    await tx.update(channelThreads).set({ status: 'closed', statusReason: 'migrated' }).where(eq(channelThreads.threadId, ctx.thread.threadId));
    await audit();
  });
  return finishGroup(ctx, 'command');
}

/**
 * /connect в группе (CH-24): только сотрудник с привязанным Telegram (C1). Бот пишет ему в личный диалог ссылку на
 * экран каналов, где группу привязывает care или admin. Остальным участникам команда без ответа.
 */
async function groupConnect(ctx: Ctx): Promise<InboundResult> {
  const staff = await staffContextOfTelegram(ctx.ev.sender.externalId);
  // Привязывают care и admin (C-I9): остальным сотрудникам ссылка открыла бы закрытый экран.
  if (!staff || (staff.actor.staffRole !== 'care' && staff.actor.staffRole !== 'admin')) return finishGroup(ctx, 'ignored');
  const own = await ensureThread(ctx.system, ctx.account.accountId, { ...ctx.ev, threadKind: 'private', threadExternalId: ctx.ev.sender.externalId });
  const title = String((ctx.thread.settings as { title?: unknown }).title ?? ctx.ev.chatTitle ?? '');
  const lang = staffLocale(ctx.ev);
  await withActor(ctx.system, (tx) => enqueueNoticesTx(tx, { account: ctx.account, thread: own }, [{ notice: 'group_connect', title, threadId: ctx.thread.threadId }], lang.locale));
  return finishGroup(ctx, 'command', [{ notice: 'group_connect_sent' }], ctx.ev.externalMessageId);
}

// --- Пересылка от сотрудника (веха C1, CH-29; план C1, решение 12) ---

/**
 * anchor: строка пересланного сообщения. list: строка, которая показала текущий список вариантов; её несут кнопки.
 * Новый поиск даёт новый list: кнопки прежнего списка не применяются к новому (проверка C1, К1).
 * При перепривязке Telegram, смене роли или отсутствии исходного сотрудника продолжать выбор нельзя.
 */
type ForwardState = { recipient: ForwardRecipient; anchor: string; list: string; options: ForwardOption[]; until: string };
const FORWARD_RE = new RegExp(`^${FORWARD_PREFIX}([0-4]|g):([0-9a-f-]{36})$`);

const forwardOf = (thread: Thread, staff: StaffContext): ForwardState | null => {
  const value = (thread.settings as { forward?: ForwardState }).forward;
  if (value?.recipient?.userId !== staff.actor.userId || value.recipient.role !== staff.actor.staffRole) return null;
  return typeof value.anchor === 'string' && typeof value.list === 'string' && Array.isArray(value.options) && Date.parse(value.until) > Date.now() ? value : null;
};

async function setForwardTx(tx: Tx, threadId: string, state: ForwardState | null): Promise<void> {
  await tx
    .update(channelThreads)
    .set({ settings: state ? sql`${channelThreads.settings} || ${JSON.stringify({ forward: state })}::jsonb` : sql`${channelThreads.settings} - 'forward'` })
    .where(eq(channelThreads.threadId, threadId));
}

const staffLocale = (ev: InboundEvent): { locale: Locale } => ({ locale: ev.sender.languageCode ? resolveLocale({ acceptLanguage: ev.sender.languageCode }) : 'ru' });

/**
 * Сообщение сотрудника боту. Пересланное сообщение клиента ждёт выбора клиента строкой awaiting_choice: бот предлагает
 * клиента по аккаунту Telegram автора или просит написать часть имени человека или организации. Текст во время
 * ожидания это поиск. Кнопка создаёт обращение от имени клиента тем же кодом, что форма сотрудника.
 */
async function runStaff(ctx: Ctx, staff: StaffContext): Promise<InboundResult> {
  const lang = staffLocale(ctx.ev);
  if (ctx.ev.kind === 'button') {
    const data = ctx.ev.button?.data ?? '';
    return data.startsWith(FORWARD_PREFIX) ? runForwardChoice(ctx, staff, data) : finish(ctx, 'ignored');
  }
  if (ctx.ev.forwarded) {
    const text = (ctx.ev.text ?? '').trim();
    if (!text) return finish(ctx, 'command', [{ notice: 'forward_empty' }], lang);
    const author = ctx.ev.forwarded.externalUserId;
    const options = author ? await forwardOptionsOfTelegram(staff, author) : [];
    const recipient = { userId: staff.actor.userId, role: staff.actor.staffRole };
    const state: ForwardState = { recipient, anchor: ctx.row.inboundId, list: ctx.row.inboundId, options, until: new Date(Date.now() + FORWARD_WAIT_MS).toISOString() };
    const wrote = await withActor(ctx.system, async (tx) => {
      const locked = (await tx.select({ processedOn: channelInbound.processedOn, result: channelInbound.result }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
      if (!locked || locked.processedOn || locked.result !== null) return false;
      await tx.update(channelInbound).set({ result: 'awaiting_choice', threadId: ctx.thread.threadId }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
      await setForwardTx(tx, ctx.thread.threadId, state);
      await enqueueNoticesTx(tx, ctx, [forwardNotice(state, Boolean(author), ctx.ev.forwarded?.name ?? null)], lang.locale);
      return true;
    });
    if (wrote) await wakeOutbox();
    return 'awaiting_choice';
  }
  const pending = forwardOf(ctx.thread, staff);
  if (pending && ctx.ev.kind === 'text' && ctx.ev.text?.trim()) {
    const options = await searchForwardOptions(staff, ctx.ev.text);
    const anchorRow = (await withActor(ctx.system, (tx) => tx.select().from(channelInbound).where(eq(channelInbound.inboundId, pending.anchor)).limit(1)))[0];
    const guest = Boolean(anchorRow && ctx.adapter.parse(anchorRow.raw)[0]?.forwarded?.externalUserId);
    const state: ForwardState = { ...pending, list: ctx.row.inboundId, options };
    await withActor(ctx.system, (tx) => setForwardTx(tx, ctx.thread.threadId, state));
    return finish(ctx, 'command', [options.length > 0 ? forwardNotice(state, guest, null) : { notice: 'forward_nothing', recipient: state.recipient, anchor: state.list, guest }], lang);
  }
  return finish(ctx, 'command', [{ notice: 'staff_help' }], lang);
}

function forwardNotice(state: ForwardState, guest: boolean, name: string | null): ChannelNotice {
  const { recipient } = state;
  if (state.options.length === 0) return { notice: 'forward_search', recipient, anchor: state.list, guest, ...(name ? { name } : {}) };
  return { notice: 'forward_choose', recipient, anchor: state.list, guest, options: state.options.map((o) => ({ person: o.person, org: o.org })) };
}

/** Кнопка выбора клиента для пересланного сообщения. */
async function runForwardChoice(ctx: Ctx, staff: StaffContext, data: string): Promise<InboundResult> {
  const lang = staffLocale(ctx.ev);
  const match = FORWARD_RE.exec(data);
  const pending = forwardOf(ctx.thread, staff);
  if (!match || !pending || pending.list !== match[2]) return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
  const anchorRow = (await withActor(ctx.system, (tx) => tx.select().from(channelInbound).where(eq(channelInbound.inboundId, pending.anchor)).limit(1)))[0];
  const forwarded = anchorRow && anchorRow.result === 'awaiting_choice' && !anchorRow.processedOn ? ctx.adapter.parse(anchorRow.raw)[0] : undefined;
  const text = cut((forwarded?.text ?? '').trim(), MESSAGE_BODY_MAX);
  if (!anchorRow || !forwarded || !text) return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
  const done = async (ticketId: string | null, notices: ChannelNotice[], result: InboundResult = ticketId ? 'message' : 'ignored') => {
    await withActor(ctx.system, async (tx) => {
      await tx.update(channelInbound).set({ processedOn: sql`now()`, result, ticketId }).where(and(eq(channelInbound.inboundId, anchorRow.inboundId), isNull(channelInbound.processedOn)));
      await setForwardTx(tx, ctx.thread.threadId, null);
    });
    return finish(ctx, 'button', notices, lang);
  };
  if (match[1] === 'g') {
    // "Не нашёл": обращение в "Неопознанных" от гостя с именем из Telegram (ответ владельца 0262, пункт 3).
    const author = forwarded.forwarded?.externalUserId;
    if (!author) return finish(ctx, 'button', [{ notice: 'forward_hidden' }], lang);
    const guest = await resolveChannelSender({ kind: 'telegram', externalId: author, ...(forwarded.forwarded?.name ? { displayName: forwarded.forwarded.name } : {}) });
    if (guest.state !== 'guest') return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
    const title = cut(text.replace(/\s+/gu, ' ').trim(), TITLE_MAX) || text.slice(0, TITLE_MAX);
    let createdNumber: number | null = null;
    let createdId: string | null = null;
    // Обращение не связывается с диалогом сотрудника: ответы по нему не уходят в его Telegram.
    await newChannelTicket(
      ctx.system,
      { orgId: guest.orgId, authorId: guest.userId, sender: 'guest', locale: lang.locale, title, body: text, source: 'staff', files: [] },
      {
        async claim(tx) {
          const locked = (await tx.select({ processedOn: channelInbound.processedOn }).from(channelInbound).where(eq(channelInbound.inboundId, anchorRow.inboundId)).limit(1).for('update'))[0];
          return Boolean(locked && !locked.processedOn);
        },
        async record(tx, out) {
          // Отметка в той же транзакции, что обращение: повтор задачи второго обращения не создаст.
          await tx.update(channelInbound).set({ processedOn: sql`now()`, result: 'message', ticketId: out.ticketId }).where(eq(channelInbound.inboundId, anchorRow.inboundId));
          createdNumber = out.number;
          createdId = out.ticketId;
        },
      },
    );
    if (createdNumber === null) return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
    return done(createdId, [{ notice: 'forward_created_guest', recipient: pending.recipient, number: createdNumber }]);
  }
  const option = pending.options[Number(match[1])];
  if (!option) return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
  // Строка пересланного сообщения отмечается до создания: повтор задачи не создаст второго обращения.
  const claimed = await withActor(ctx.system, async (tx) =>
    (await tx.update(channelInbound).set({ processedOn: sql`now()`, result: 'message' }).where(and(eq(channelInbound.inboundId, anchorRow.inboundId), isNull(channelInbound.processedOn))).returning({ id: channelInbound.inboundId })).length > 0,
  );
  if (!claimed) return finish(ctx, 'button', [{ notice: 'forward_expired' }], lang);
  try {
    const created = await createTicketForClient(staff, { orgId: option.orgId, authorId: option.userId, description: text, type: 'question', impact: 'minor', locale: lang.locale, intakeChannel: 'telegram' });
    // Строка события отмечается без ссылки на обращение: номер обращения бот сообщает сотруднику.
    return done(null, [{ notice: 'forward_created', recipient: pending.recipient, number: created.number, person: option.person }], 'message');
  } catch (error) {
    if (!isHdtError(error)) {
      // Сбой не по правилам обращений (база, сеть): отметка пересланного снимается, повтор задачи кнопки создаст
      // обращение, а не ответит "выбор устарел" (HDH1, Б4).
      await withActor(ctx.system, (tx) => tx.update(channelInbound).set({ processedOn: null, result: 'awaiting_choice' }).where(and(eq(channelInbound.inboundId, anchorRow.inboundId), isNull(channelInbound.ticketId))));
      throw error;
    }
    await withActor(ctx.system, (tx) => tx.update(channelInbound).set({ result: 'failed' }).where(eq(channelInbound.inboundId, anchorRow.inboundId)));
    return done(null, [{ notice: 'forward_failed' }], 'failed');
  }
}

/** Приглашение привязаться для гостя (веха C1, решение 6): ссылка на профиль портала и, если канал умеет, кнопка номера. */
function linkPrompt(ctx: Ctx): ChannelNotice[] {
  return [{ notice: 'link_prompt' }, ...(ctx.adapter.capabilities.keyboard ? [{ notice: 'phone_prompt' } as const] : [])];
}

/**
 * /new и кнопка "Новое обращение" (CH-22): следующее сообщение в течение 30 минут начинает новое обращение, даже если
 * открытые есть. Отметка в настройках диалога, снимается созданием обращения или началом подсказки.
 */
async function startNew(ctx: Ctx, sender: Sender): Promise<InboundResult> {
  const until = new Date(Date.now() + NEW_PROMPT_MS).toISOString();
  await withActor(ctx.system, (tx) =>
    tx.update(channelThreads).set({ settings: sql`${channelThreads.settings} || ${JSON.stringify({ newUntil: until })}::jsonb` }).where(eq(channelThreads.threadId, ctx.thread.threadId)),
  );
  return finish(ctx, 'command', [{ notice: 'new_prompt' }], sender);
}

/** Обращение, выбранное кнопкой портала (CR-12), пока выбор действует. */
const focusOf = (thread: Thread): string | null => {
  const focus = (thread.settings as { focus?: { ticketId?: unknown; until?: unknown } }).focus;
  return focus && typeof focus.ticketId === 'string' && typeof focus.until === 'string' && Date.parse(focus.until) > Date.now() ? focus.ticketId : null;
};

/**
 * "Продолжить в Telegram или WhatsApp" (CR-12, решение 0526): обращение по номеру связывается с личным диалогом и
 * сутки получает сообщения диалога без вопроса "к какому обращению". Только полностью привязанный аккаунт автора
 * открытого обращения с правом ответа: номер не секрет, опознанный по номеру и гость обращения портала не получают
 * (C-T4). Связь, выбор и сообщение бота одной транзакцией. Итог: пусто при успехе, иначе сообщение об отказе.
 */
async function continueInThread(system: SystemActor, c: Pick<Ctx, 'account' | 'thread'>, sender: Sender, number: number): Promise<ChannelNotice[]> {
  if (sender.state !== 'linked' || c.thread.kind !== 'private') return [{ notice: 'not_found' }];
  const role = await replyRole(sender.userId, sender.orgId);
  if (!role) return [{ notice: 'no_access' }];
  const client: ClientActor = { type: 'client', userId: sender.userId, orgId: sender.orgId, orgRole: role };
  const ticket = (await ownOpen(await ownTicketBriefs(client, { number, limit: 1 }), sender.userId))[0];
  if (!ticket) return [{ notice: 'not_found' }];
  const focus = { ticketId: ticket.ticketId, until: new Date(Date.now() + CONTINUE_FOCUS_MS).toISOString() };
  await withActor(system, async (tx) => {
    await tx
      .insert(ticketChannelLinks)
      .values({ ticketId: ticket.ticketId, threadId: c.thread.threadId })
      .onConflictDoUpdate({ target: [ticketChannelLinks.ticketId, ticketChannelLinks.threadId], set: { isActive: true } });
    await tx
      .update(channelThreads)
      .set({ settings: sql`(${channelThreads.settings} - 'newUntil') || ${JSON.stringify({ focus })}::jsonb` })
      .where(eq(channelThreads.threadId, c.thread.threadId));
    await enqueueNoticesTx(tx, c, [{ notice: 'continued', number: ticket.number, title: ticket.title }], localeOf(sender), ticket.ticketId);
  });
  await wakeOutbox();
  return [];
}

/** Отметка "следующее сообщение начинает новое обращение" действует. */
const wantsNew = (thread: Thread) => {
  const until = (thread.settings as { newUntil?: unknown }).newUntil;
  return typeof until === 'string' && Date.parse(until) > Date.now();
};

async function clearNewTx(tx: Tx, threadId: string): Promise<void> {
  // Новое обращение снимает и выбор обращения кнопкой портала (CR-12): следующие сообщения идут в новое.
  await tx.update(channelThreads).set({ settings: sql`${channelThreads.settings} - 'newUntil' - 'focus'` }).where(eq(channelThreads.threadId, threadId));
}

async function runCommand(ctx: Ctx, sender: Sender): Promise<InboundResult> {
  const name = ctx.ev.command?.name ?? '';
  // Неизвестная команда: справка с перечнем команд (CH-22).
  if (!(COMMANDS as readonly string[]).includes(name) || name === 'help') return finish(ctx, 'command', [{ notice: 'help' }], sender);
  // /start без кода: первое открытие бота. Привязанному меню, гостю приглашение привязаться (19.7).
  const cont = name === 'start' ? continueStartArg(ctx.ev.command?.arg) : null;
  if (cont && cont.code === null) {
    if (sender.state === 'guest') return finish(ctx, 'command', linkPrompt(ctx), sender);
    return finish(ctx, 'command', await continueInThread(ctx.system, ctx, sender, cont.number), sender);
  }
  if (name === 'start') return finish(ctx, 'command', sender.state === 'guest' ? linkPrompt(ctx) : [{ notice: 'menu' }], sender);
  if (name === 'new') return startNew(ctx, sender);
  const role = await replyRole(sender.userId, sender.orgId);
  if (!role) return finish(ctx, 'command', [{ notice: 'no_access' }], sender);
  // Команда выполняется от имени отправителя: политика базы и условие автора вместе. Опознанный по номеру и гость
  // видят только свои обращения (C-I3); чужой номер отвечает так же, как несуществующий (C-I4).
  const client: ClientActor = { type: 'client', userId: sender.userId, orgId: sender.orgId, orgRole: role };
  // Опознанный по номеру видит только обращения, созданные в этом диалоге (C-T4: совпадение номера даёт только
  // создание обращений; проверка C1, В7). Обращения, созданные в портале, ему не показываются.
  const visible = async (briefs: ChannelTicketBrief[]): Promise<ChannelTicketBrief[]> => {
    if (sender.state !== 'phone_match' || briefs.length === 0) return briefs;
    const links = await withActor(ctx.system, (tx) =>
      tx
        .select({ ticketId: ticketChannelLinks.ticketId })
        .from(ticketChannelLinks)
        .where(and(eq(ticketChannelLinks.threadId, ctx.thread.threadId), inArray(ticketChannelLinks.ticketId, briefs.map((b) => b.ticketId)))),
    );
    const linked = new Set(links.map((l) => l.ticketId));
    return briefs.filter((b) => linked.has(b.ticketId));
  };
  if (name === 'my') {
    const own = await visible(await ownTicketBriefs(client, { limit: 10 }));
    return finish(ctx, 'command', [{ notice: 'my', tickets: own.map((t) => ({ number: t.number, title: t.title, status: t.status })) }], sender);
  }
  const number = numberOf(ctx.ev.command?.arg);
  const found = number === null ? undefined : (await visible(await ownTicketBriefs(client, { number, limit: 1 })))[0];
  return finish(ctx, 'command', [found ? { notice: 'status', number: found.number, title: found.title, status: found.status } : { notice: 'not_found' }], sender);
}

// --- Очистка (C-T7) ---

/** Сырые события каналов старше срока, пачками (решение 0516). */
export async function cleanupInbound(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - INBOUND_KEEP_DAYS * 86_400_000);
  return deleteInBatches(system, { table: channelInbound, id: channelInbound.inboundId, where: lt(channelInbound.receivedOn, before) });
}

