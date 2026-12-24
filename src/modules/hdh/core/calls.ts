import 'server-only';
import { createTranslator } from 'next-intl';
import { randomUUID } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { and, asc, desc, eq, gte, isNotNull, isNull, like, lt, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { formatDateTime } from '@/i18n/format';
import { maskedNumber } from '@/lib/masked-number';
import { writeAudit } from '@/modules/hdc/api';
import { activeTicketOfAuthor, addCallSummaryTx, addCallTx, addMissedCall, addOutgoingCall, type CallEventPayload, callJournalTicketsTx, newMissedCallTicket, ticketForCallTx } from '@/modules/hdt/api/calls';
import { staffRoster } from '@/modules/hdu/api/automation';
import { phoneOwner, resolveChannelSender } from '@/modules/hdu/api/channel-senders';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import type { ChannelAccount } from '../adapter';
import { HdhError } from '../error';
import { type PbxEvent, storedPbxEvent } from '../pbx-events';
import { type InboundResult, MISSED_ACTIVE_HOURS, MISSED_MERGE_MIN, MISSED_MIN_RING_S, ORIGINATE_MATCH_S } from '../pref';
import { calls, channelAccounts, staffExtensions } from '../schema';
import { pbxApiFor } from './pbx-client';
import { profileOf } from './widgets';
import { channelMessages } from '../messages';

// Модуль hdh, слой core: звонки АТС (веха C6; ТЗ 19.11, CH-06, CH-46, CH-47, CH-48, CH-51; план C6, решения 2-8;
// решение 0271). Событие АТС уже записано один раз (приём каналов, CH-13); здесь оно меняет строку звонка:
// начался, звонит сотруднику, ответили, пропущен, завершён. Новый звонок подтверждается обратным запросом к АТС;
// АТС без такой проверки: только если адреса АТС заданы в настройках аккаунта (ответ владельца 0271, п. 3).
// Пропущенный входящий ложится событием в недавнее обращение или создаёт обращение "Пропущенный звонок".

const STALE_MS = 86_400_000;
// Обход зависших звонков: АТС не прислала завершение. Пороги те же, что держат карточку звонка у сотрудника
// (currentCallOf): звонок без ответа дольше 10 минут считается пропущенным, разговор дольше 4 часов завершённым.
const STUCK_RINGING_MIN = 10;
const STUCK_ANSWERED_HOURS = 4;
const STUCK_BATCH = 200;

/** Номер для экрана не целиком: код страны, код оператора и две последние цифры (+998 90 *** ** 17). */
export { maskedNumber };

/** Адреса АТС из настроек аккаунта: события принимаются только с них (пусто: без проверки адреса). */
export function allowedIpsOf(account: Pick<ChannelAccount, 'config'>): string[] {
  const value = account.config.allowedIps;
  return Array.isArray(value) ? value.filter((ip): ip is string => typeof ip === 'string' && isIP(ip) !== 0) : [];
}

/** Адрес из списка АТС. Сравнение адресов, а не строк: IPv6 в другой записи и IPv4 внутри IPv6 (::ffff:) совпадают. */
export function ipAllowed(ip: string, allowed: string[]): boolean {
  const list = new BlockList();
  for (const a of allowed) list.addAddress(a, isIP(a) === 6 ? 'ipv6' : 'ipv4');
  const mapped = /^::ffff:([0-9.]+)$/i.exec(ip)?.[1];
  const value = mapped ?? ip;
  const family = isIP(value);
  return family !== 0 && list.check(value, family === 6 ? 'ipv6' : 'ipv4');
}

const domainOf = (account: Pick<ChannelAccount, 'config'>) => (typeof account.config.domain === 'string' ? account.config.domain : '');

/** Новый звонок настоящий: обратная проверка в АТС, иначе только при заданных адресах АТС. */
async function confirmed(account: ChannelAccount, callId: string): Promise<boolean> {
  const api = await pbxApiFor(account);
  const answer = api.enabled ? await api.confirmCall(domainOf(account), callId) : null;
  if (answer !== null) return answer;
  return allowedIpsOf(account).length > 0;
}

/** Сотрудник по внутреннему номеру этой АТС: у разных АТС номера независимы (решение 0340). */
async function staffOfExtension(system: SystemActor, accountId: string, extension: string | null): Promise<string | null> {
  if (!extension) return null;
  const [row] = await withActor(system, (tx) =>
    tx
      .select({ userId: staffExtensions.userId })
      .from(staffExtensions)
      .where(and(eq(staffExtensions.accountId, accountId), eq(staffExtensions.extension, extension)))
      .limit(1),
  );
  if (!row) return null;
  // Отключённому сотруднику звонок не привязывается: его внутренний номер ждёт снятия или передачи.
  return (await staffRoster()).some((person) => person.userId === row.userId) ? row.userId : null;
}

type CallRow = typeof calls.$inferSelect;

/**
 * Событие АТС на строку звонка. Итог разбора строки приёма: message (применено), ignored (не наш или не подтверждён),
 * stale (АТС прислала событие позже суток после звонка), disabled (АТС выключена). Возраст считается от приёма строки
 * (receivedOn), а не от разбора: простой фонового процесса не делает принятые вовремя события устаревшими (решение
 * 0600, п. 2; проверка HDH1 16.12).
 */
export async function applyPbxEvent(system: SystemActor, account: ChannelAccount, raw: unknown, now: Date = new Date(), receivedOn: Date = now): Promise<InboundResult> {
  const ev = storedPbxEvent(raw);
  if (!ev) return 'ignored';
  if (account.status !== 'active') return 'disabled';
  if (receivedOn.getTime() - ev.at * 1000 > STALE_MS) return 'stale';
  const at = new Date(Math.min(ev.at * 1000, now.getTime()));
  let call = await findCall(system, account.accountId, ev.callId);
  if (!call) {
    call = await adoptOriginated(system, account.accountId, ev);
    if (!call) {
      if (!(await confirmed(account, ev.callId))) return 'ignored';
      call = await insertCall(system, account.accountId, ev, at);
    }
  }
  const staffUserId = await staffOfExtension(system, account.accountId, ev.extension);
  await applyToCall(system, call.callId, ev, at, staffUserId);
  return 'message';
}

/**
 * Переход строки звонка и его последствия: обращение пропущенного, событие звонка из обращения. Общий путь для
 * событий АТС и для обхода зависших звонков. durationUnknown: завершение без события АТС, длительность разговора
 * неизвестна и не выдумывается.
 */
async function applyToCall(system: SystemActor, callId: string, ev: PbxEvent, at: Date, staffUserId: string | null, opts: { durationUnknown?: boolean } = {}): Promise<void> {
  const change = await withActor(system, async (tx) => {
    const [row] = await tx.select().from(calls).where(eq(calls.callId, callId)).limit(1).for('update');
    if (!row) return null;
    const next = transition(row, ev, at, staffUserId);
    if (next && opts.durationUnknown && next.set.status === 'ended') next.set.durationS = null;
    if (next) await tx.update(calls).set(next.set).where(eq(calls.callId, row.callId));
    return { before: row.status, row: { ...row, ...(next?.set ?? {}) } as CallRow };
  });
  if (!change) return;
  const row = change.row;
  // Пропущенный входящий (CH-48): сброшенный раньше 5 секунд обращения не создаёт (ответ владельца 0271, п. 1).
  // Проверяется по строке, а не по переходу: повтор задачи после сбоя (обращение не создалось) доделывает работу.
  if (row.status === 'missed' && row.direction === 'in' && row.clientNumber && !row.ticketId && ringSeconds(row) >= MISSED_MIN_RING_S) await onMissed(system, row, row.endedOn ?? at);
  // Звонок из обращения завершился (CH-51): событие "звонок" в обращении, один раз на переходе.
  const ended = row.status === 'missed' || row.status === 'ended';
  if (ended && change.before !== row.status && row.direction === 'out' && row.ticketId && row.outcome === 'ticket')
    await addOutgoingCall(system, { ticketId: row.ticketId, actorId: row.staffUserId, payload: payloadOf(row),
      startedOn: row.startedOn, answeredOn: row.answeredOn, requestedOn: row.boundOn });
}

/**
 * Обход зависших звонков (раз в минуту вместе с обходом событий каналов): звонок без ответа старше 10 минут
 * становится пропущенным, разговор старше 4 часов завершённым. Тем же переходом, что у событий АТС: пропущенный
 * входящий получает обращение со сроком перезвона и уведомление, завершённый можно разобрать.
 */
export async function closeStuckCalls(system: SystemActor, now: Date): Promise<number> {
  const ringingBefore = new Date(now.getTime() - STUCK_RINGING_MIN * 60_000);
  const answeredBefore = new Date(now.getTime() - STUCK_ANSWERED_HOURS * 3_600_000);
  const rows = await withActor(system, (tx) =>
    tx
      .select({ callId: calls.callId, externalCallId: calls.externalCallId, direction: calls.direction, clientNumber: calls.clientNumber, status: calls.status })
      .from(calls)
      .where(or(and(eq(calls.status, 'ringing'), lt(calls.startedOn, ringingBefore)), and(eq(calls.status, 'answered'), lt(calls.startedOn, answeredBefore))))
      .orderBy(asc(calls.startedOn))
      .limit(STUCK_BATCH),
  );
  const at = Math.floor(now.getTime() / 1000);
  for (const row of rows) {
    const ev: PbxEvent = { kind: row.status === 'ringing' ? 'missed' : 'end', callId: row.externalCallId, direction: row.direction, clientNumber: row.clientNumber, extension: null, at, callS: null, dialogS: null };
    await applyToCall(system, row.callId, ev, now, null, { durationUnknown: true });
  }
  return rows.length;
}

/** Сколько звонил звонок до конца: от начала по АТС до завершения. */
const ringSeconds = (row: CallRow) => (row.endedOn ? Math.round((row.endedOn.getTime() - row.startedOn.getTime()) / 1000) : 0);

/**
 * Переход строки звонка по событию. События могут прийти не по порядку (повтор задачи): начало звонка сдвигается к
 * самому раннему известному моменту, завершение с длительностью разговора означает ответ, а не пропуск.
 */
function transition(row: CallRow, ev: PbxEvent, at: Date, staffUserId: string | null): { set: Partial<CallRow> } | null {
  const staff = ev.extension ? { extension: ev.extension, staffUserId } : {};
  const final = row.status === 'missed' || row.status === 'ended';
  // Начало по АТС: событие "начался" или завершение с полной длительностью звонка.
  const begin = ev.kind === 'start' ? at : ev.kind === 'end' && ev.callS !== null ? new Date(at.getTime() - ev.callS * 1000) : null;
  const earlier = begin && begin < row.startedOn ? { startedOn: begin } : {};
  switch (ev.kind) {
    case 'start': {
      const set = { ...earlier, ...(row.direction === 'out' && ev.extension && !row.extension ? staff : {}) };
      return Object.keys(set).length > 0 ? { set } : null;
    }
    case 'ringing':
      return row.status === 'ringing' && ev.extension ? { set: staff } : null;
    case 'answered':
      // При обратной доставке конец уже записан. Дозаполняем только отсутствующего
      // исполнителя по ответу внутри звонка. Запоздалый ответ не меняет итог или известного сотрудника.
      if (row.status === 'ended' && !row.staffUserId && staffUserId && ev.extension &&
          row.direction === ev.direction && row.clientNumber === ev.clientNumber &&
          (!row.extension || row.extension === ev.extension) && row.endedOn && at >= row.startedOn && at <= row.endedOn) {
        return { set: staff };
      }
      // Ответ и перевод на другого сотрудника: разговор идёт у того, кто ответил последним.
      return final ? null : { set: { status: 'answered', answeredOn: row.answeredOn ?? at, ...staff } };
    case 'missed':
      return row.status === 'ringing' ? { set: { status: 'missed', endedOn: at } } : null;
    case 'end': {
      if (row.status === 'ended') return null;
      // Был разговор (длительность разговора больше нуля): звонок отвечен, даже если событие ответа ещё не разобрано
      // или его разбор сочёл звонок пропущенным.
      const talked = row.status === 'answered' || (ev.dialogS !== null && ev.dialogS > 0);
      if (!talked) return row.status === 'missed' ? (Object.keys(earlier).length > 0 ? { set: earlier } : null) : { set: { status: 'missed', endedOn: at, durationS: 0, ...earlier } };
      const answeredOn = row.answeredOn ?? new Date(at.getTime() - (ev.dialogS ?? 0) * 1000);
      return {
        set: { status: 'ended', endedOn: at, answeredOn, durationS: ev.dialogS ?? Math.max(0, Math.round((at.getTime() - answeredOn.getTime()) / 1000)), ...earlier },
      };
    }
  }
}

async function findCall(system: SystemActor, accountId: string, externalCallId: string): Promise<CallRow | null> {
  const [row] = await withActor(system, (tx) => tx.select().from(calls).where(and(eq(calls.accountId, accountId), eq(calls.externalCallId, externalCallId))).limit(1));
  return row ?? null;
}

/** Звонок из обращения (CH-51): первое событие исходящего с тем же внутренним номером и номером клиента. */
async function adoptOriginated(system: SystemActor, accountId: string, ev: PbxEvent): Promise<CallRow | null> {
  if (ev.direction !== 'out' || !ev.extension || !ev.clientNumber) return null;
  return withActor(system, async (tx) => {
    const [pending] = await tx
      .select({ callId: calls.callId })
      .from(calls)
      .where(
        and(
          eq(calls.accountId, accountId),
          like(calls.externalCallId, 'pending:%'),
          // Только строка, которая ждёт звонка: после отказа АТС она закрыта, и событие даёт отдельный звонок.
          eq(calls.status, 'ringing'),
          eq(calls.extension, ev.extension as string),
          eq(calls.clientNumber, ev.clientNumber as string),
          gte(calls.createdOn, sql`now() - make_interval(secs => ${ORIGINATE_MATCH_S})`),
        ),
      )
      .orderBy(desc(calls.createdOn))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!pending) return null;
    const [row] = await tx.update(calls).set({ externalCallId: ev.callId }).where(eq(calls.callId, pending.callId)).returning();
    return row ?? null;
  });
}

async function insertCall(system: SystemActor, accountId: string, ev: PbxEvent, at: Date): Promise<CallRow> {
  // Подсказка по номеру (CH-46, C-T4): пользователь и организация, личность не подтверждена.
  const owner = ev.clientNumber ? await phoneOwner(ev.clientNumber) : null;
  return withActor(system, async (tx) => {
    await tx
      .insert(calls)
      .values({ accountId, externalCallId: ev.callId, direction: ev.direction, clientNumber: ev.clientNumber, startedOn: at, status: 'ringing', userId: owner?.userId ?? null, orgId: owner?.orgId ?? null })
      .onConflictDoNothing({ target: [calls.accountId, calls.externalCallId] });
    const [row] = await tx.select().from(calls).where(and(eq(calls.accountId, accountId), eq(calls.externalCallId, ev.callId))).limit(1);
    if (!row) throw new Error('hdh: звонок не записан');
    return row;
  });
}

const payloadOf = (row: Pick<CallRow, 'direction' | 'durationS' | 'extension'>): CallEventPayload => ({ direction: row.direction, durationS: row.durationS, extension: row.extension });

/**
 * Пропущенный входящий (CH-48; ответ владельца 0271, п. 1). Повтор с того же номера за час: событием в то же
 * обращение. Опознанный клиент с открытым обращением, которое менялось за сутки: событием в него и уведомление
 * исполнителю. Иначе новое обращение "Пропущенный звонок" со сроком перезвона.
 *
 * Один звонок даёт одно обращение и одно событие: транзакция, которая пишет событие или создаёт обращение, сначала
 * блокирует строку звонка и проверяет, что обращения у него ещё нет, и в ней же записывает обращение звонку.
 * Параллельный разбор двух событий одного звонка и повтор задачи после сбоя второго обращения не создают.
 */
async function onMissed(system: SystemActor, row: CallRow, at: Date): Promise<void> {
  const number = row.clientNumber as string;
  const payload = payloadOf(row);
  const state = { taken: false };
  const link = {
    claim: async (tx: Tx) => {
      const [current] = await tx.select({ ticketId: calls.ticketId, outcome: calls.outcome }).from(calls).where(eq(calls.callId, row.callId)).limit(1).for('update');
      state.taken = !current || current.ticketId !== null || current.outcome !== null;
      return !state.taken;
    },
    attach: async (tx: Tx, ticketId: string) => {
      await tx.update(calls).set({ ticketId }).where(eq(calls.callId, row.callId));
    },
  };
  const recentOf = (tx: Tx) =>
    tx
      .select({ ticketId: calls.ticketId })
      .from(calls)
      .where(
        and(
          eq(calls.clientNumber, number),
          eq(calls.status, 'missed'),
          isNotNull(calls.ticketId),
          ne(calls.callId, row.callId),
          gte(calls.startedOn, new Date(at.getTime() - MISSED_MERGE_MIN * 60_000)),
        ),
      )
      .orderBy(desc(calls.startedOn))
      .limit(1);
  const [recent] = await withActor(system, recentOf);
  if (recent?.ticketId && ((await addMissedCall(system, { ticketId: recent.ticketId, payload, link })) || state.taken)) return;
  if (row.userId && row.orgId) {
    const active = await activeTicketOfAuthor(system, { authorId: row.userId, orgId: row.orgId, since: new Date(at.getTime() - MISSED_ACTIVE_HOURS * 3_600_000) });
    if (active && ((await addMissedCall(system, { ticketId: active.ticketId, payload, link })) || state.taken)) return;
  }
  // Неизвестный номер: гость "Неопознанных" вида call (миграция 0281), номер ничего не подтверждает (C-T4).
  const author = row.userId && row.orgId ? { orgId: row.orgId, authorId: row.userId, locale: null } : await guestOf(number);
  const locale = author.locale ?? 'ru';
  const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.calls' });
  // Разбор идёт по 4 задачи, а звонки одного номера в разных группах (группа задачи: звонок). Два пропущенных с одного
  // номера, разобранные одновременно, оба не видели обращения друг друга и создавали два. Создание обращения берёт
  // замок номера и под ним заново ищет свежий пропущенный с обращением: нашёлся, значит звонок идёт событием в него
  // (проверка HDH1 16.12). Номер в замке только хешем: в таблицу задач он не попадает.
  const lead: { ticketId: string | null } = { ticketId: null };
  const create = {
    claim: async (tx: Tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hdh.missed:${number}`}, 0))`);
      if (!(await link.claim(tx))) return false;
      const [other] = await recentOf(tx);
      lead.ticketId = other?.ticketId ?? null;
      return lead.ticketId === null;
    },
    attach: link.attach,
  };
  const created = await newMissedCallTicket(system, {
    orgId: author.orgId,
    authorId: author.authorId,
    unconfirmed: author.orgId !== SERVICE_ORG_ID,
    locale,
    title: t('missedTitle'),
    body: t('missedBody', { time: formatDateTime(at, locale) }),
    at,
    payload,
    link: create,
    queue: (await profileOf(system, row.accountId)).queue,
  });
  if (!created && !state.taken && lead.ticketId) await addMissedCall(system, { ticketId: lead.ticketId, payload, link });
}

async function guestOf(number: string): Promise<{ orgId: string; authorId: string; locale: 'ru' | 'uz' | 'en' | null }> {
  // Имя гостя: номер частично (решение 0271, отступление 5). Целиком номер остаётся только внешним идентификатором.
  const sender = await resolveChannelSender({ kind: 'call', externalId: number, displayName: maskedNumber(number) ?? undefined });
  if (sender.state === 'none') throw new Error('hdh: гость звонка без организации');
  return { orgId: sender.orgId, authorId: sender.userId, locale: sender.locale };
}

// --- Сотрудник: карточка, разбор, список ---

/**
 * Звонок для карточки (CH-46): звонит (не дольше 10 минут) или идёт разговор (не дольше 4 часов) на внутреннем номере
 * сотрудника, либо завершён за 30 минут и не разобран; звонок из обращения ждёт итога. Строка, у которой АТС не
 * прислала завершения, карточку дольше этого не держит.
 */
export async function currentCallOf(actor: StaffActor): Promise<CallRow | null> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select()
      .from(calls)
      .where(
        and(
          eq(calls.staffUserId, actor.userId),
          or(
            and(eq(calls.status, 'ringing'), gte(calls.startedOn, sql`now() - make_interval(mins => ${STUCK_RINGING_MIN})`)),
            and(eq(calls.status, 'answered'), gte(calls.startedOn, sql`now() - make_interval(hours => ${STUCK_ANSWERED_HOURS})`)),
            and(
              eq(calls.status, 'ended'),
              gte(calls.endedOn, sql`now() - interval '30 minutes'`),
              or(and(isNull(calls.outcome), isNull(calls.ticketId)), and(eq(calls.outcome, 'ticket'), isNull(calls.summary))),
            ),
          ),
        ),
      )
      .orderBy(desc(calls.startedOn))
      .limit(1),
  );
  return row ?? null;
}

export async function callById(actor: StaffActor, callId: string): Promise<CallRow | null> {
  const [row] = await withActor(actor, (tx) => tx.select().from(calls).where(eq(calls.callId, callId)).limit(1));
  return row ?? null;
}

/**
 * Разбор звонка сотрудником (CH-47) после разговора: к обращению (событие и итог заметкой) или "не клиент". У звонка,
 * который уже привязан (звонок из обращения), можно один раз дописать итог. Разобранный звонок второй раз не
 * разбирается. В одной транзакции сотрудника с событием обращения и журналом аудита.
 */
export async function bindCallTx(actor: StaffActor, input: { callId: string; ticketNumber: number | null; notClient: boolean; summary: string | null }): Promise<{ number: number | null }> {
  return withActor(actor, async (tx) => {
    const [row] = await tx.select().from(calls).where(eq(calls.callId, input.callId)).limit(1).for('update');
    if (!row) throw new HdhError('not_found');
    // Во время звонка и разговора разбора нет: длительность ещё неизвестна (ТЗ 19.14 "после разговора").
    if (row.status === 'ringing' || row.status === 'answered') throw new HdhError('call_in_progress');
    if (row.outcome === 'ticket' && row.ticketId && row.summary === null && input.summary && !input.notClient) {
      // Пока оператор сверял тему, коллега мог связать звонок с другим обращением.
      if (input.ticketNumber !== null && (await ticketForCallTx(tx, input.ticketNumber))?.ticketId !== row.ticketId)
        throw new HdhError('already_bound');
      await addCallSummaryTx(tx, actor, { ticketId: row.ticketId, summary: input.summary });
      await tx.update(calls).set({ summary: input.summary, boundBy: actor.userId }).where(eq(calls.callId, row.callId));
      return { number: input.ticketNumber };
    }
    if (row.outcome !== null || row.ticketId !== null) throw new HdhError('already_bound');
    const stamp = { boundBy: actor.userId, boundOn: new Date(), summary: input.summary };
    if (input.notClient) {
      await tx.update(calls).set({ outcome: 'not_client', ...stamp }).where(eq(calls.callId, row.callId));
      await writeAudit(tx, { action: 'call.not_client', objectType: 'call', objectId: row.callId });
      return { number: null };
    }
    if (input.ticketNumber === null) throw new HdhError('invalid_input');
    const ticket = await ticketForCallTx(tx, input.ticketNumber);
    if (!ticket) throw new HdhError('not_found');
    await addCallTx(tx, actor, { ticketId: ticket.ticketId, orgId: ticket.orgId, payload: payloadOf(row), summary: input.summary,
      startedOn: row.startedOn, answeredOn: row.answeredOn });
    await tx.update(calls).set({ outcome: 'ticket', ticketId: ticket.ticketId, ...stamp }).where(eq(calls.callId, row.callId));
    return { number: input.ticketNumber };
  });
}

export type CallFilter = 'all' | 'missed' | 'unbound' | 'mine' | 'callback';

type JournalQuery = {
  filter: CallFilter; days: number; page: number; size: number;
  q: string; direction: 'in' | 'out' | 'all';
};

/** Одна выборка по правилам видимости сотрудника. Счётчики и страницы используют одинаковые условия. */
export async function listCallsOf(actor: StaffActor, input: JournalQuery) {
  return withActor(actor, async (tx) => {
    const ticket = callJournalTicketsTx(tx);
    const missed = and(eq(calls.direction, 'in'), eq(calls.status, 'missed'))!;
    const pending = and(missed, eq(ticket.waiting, true))!;
    const unbound = and(isNull(calls.outcome), isNull(calls.ticketId), eq(calls.status, 'ended'))!;
    const mine = eq(calls.staffUserId, actor.userId);
    const term = input.q.replace(/^(SUP-|#)/i, '');
    const number = Number(term);
    // Номер клиента можно искать только по двум видимым последним цифрам. Скрытая часть не участвует в поиске.
    const match = term ? or(
      number > 0 && number <= 2_147_483_647 ? eq(ticket.number, number) : undefined,
      input.q === term ? eq(calls.extension, term) : undefined,
      input.q === term && term.length === 2
        ? sql`length(regexp_replace(${calls.clientNumber}, '[^0-9]', '', 'g')) >= 9 and right(regexp_replace(${calls.clientNumber}, '[^0-9]', '', 'g'), 2) = ${term}`
        : undefined,
    ) ?? sql`false` : undefined;
    const where = and(
      gte(calls.startedOn, sql`now() - make_interval(days => ${input.days})`),
      input.direction !== 'all' ? eq(calls.direction, input.direction) : undefined,
      match,
    );
    const [counts] = await tx.select({
      all: sql<number>`count(*)::int`,
      missed: sql<number>`(count(*) filter (where ${missed}))::int`,
      mine: sql<number>`(count(*) filter (where ${mine}))::int`,
      unbound: sql<number>`(count(*) filter (where ${unbound}))::int`,
      callback: sql<number>`(count(distinct ${ticket.ticketId}) filter (where ${pending}))::int`,
    }).from(calls).leftJoin(ticket, eq(calls.ticketId, ticket.ticketId)).where(where);

    // Несколько пропущенных могут относиться к одному делу. В «Перезвонить» берём последний звонок этого дела.
    const callback = input.filter === 'callback';
    const group = { missed, mine, unbound, callback: pending, all: undefined }[input.filter];
    const list = tx.select({
      callId: calls.callId, startedOn: calls.startedOn, direction: calls.direction, status: calls.status,
      clientNumber: calls.clientNumber, extension: calls.extension, durationS: calls.durationS, outcome: calls.outcome,
      staffUserId: calls.staffUserId, ticketNumber: ticket.number, dueOn: ticket.dueOn, waiting: ticket.waiting,
      responded: ticket.responded,
      linked: sql<boolean>`${calls.ticketId} is not null`.as('linked'),
      needsSummary: sql<boolean>`${calls.outcome} = 'ticket' and ${calls.summary} is null and ${calls.status} = 'ended'`.as('needs_summary'),
      position: (callback
        ? sql<number>`row_number() over (partition by ${ticket.ticketId} order by ${calls.startedOn} desc, ${calls.callId} desc)`
        : sql<number>`1`).as('call_position'),
    }).from(calls).leftJoin(ticket, eq(calls.ticketId, ticket.ticketId)).where(and(where, group)).as('journal');
    const order = callback ? [asc(list.dueOn), desc(list.startedOn), desc(list.callId)] : [desc(list.startedOn), desc(list.callId)];
    const rows = await tx.select().from(list).where(eq(list.position, 1)).orderBy(...order)
      .limit(input.size + 1).offset((input.page - 1) * input.size);
    return { rows, counts: counts! };
  });
}

// --- Звонок из обращения (CH-51) ---

/** Внутренний номер сотрудника: на заданной АТС, иначе на основной (или самой ранней), где номер есть. */
export async function extensionOf(actor: StaffActor, userId: string, accountId?: string): Promise<string | null> {
  return (await extensionTargetOf(actor, userId, accountId ? { accountId } : {}))?.extension ?? null;
}

/**
 * АТС и внутренний номер сотрудника для звонка из обращения (CH-51, решение 0340): основная АТС, если номер есть на
 * ней, иначе самая ранняя. originate: только АТС, которая включена и где разрешён звонок из портала.
 */
export async function extensionTargetOf(actor: StaffActor, userId: string, opts: { accountId?: string; originate?: boolean } = {}): Promise<{ accountId: string; extension: string } | null> {
  const where = [eq(staffExtensions.userId, userId)];
  if (opts.accountId) where.push(eq(staffExtensions.accountId, opts.accountId));
  if (opts.originate) where.push(eq(channelAccounts.status, 'active'), sql`(${channelAccounts.config} ->> 'originate')::boolean is true`);
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ accountId: staffExtensions.accountId, extension: staffExtensions.extension })
      .from(staffExtensions)
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, staffExtensions.accountId))
      .where(and(...where))
      .orderBy(desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn))
      .limit(1),
  );
  return row ?? null;
}

/** Номер клиента обращения для звонка: последний звонок этого обращения. */
export async function lastCallNumberOf(actor: StaffActor, ticketId: string): Promise<string | null> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ number: calls.clientNumber })
      .from(calls)
      .where(and(eq(calls.ticketId, ticketId), isNotNull(calls.clientNumber)))
      .orderBy(desc(calls.startedOn))
      .limit(1),
  );
  return row?.number ?? null;
}

/**
 * Запрос звонка из обращения: строка звонка с обращением и сотрудником ставится до запроса к АТС (первое событие
 * АТС присоединится к ней), разбор уже сделан: звонок привязан к обращению сам.
 */
export async function startOriginated(system: SystemActor, input: { accountId: string; staffUserId: string; extension: string; number: string; ticketId: string }): Promise<string | null> {
  return withActor(system, async (tx) => {
    // Двойное нажатие или вторая вкладка (HDH1, Б8; решение 0600): пока прежний звонок сотрудника ждёт события АТС,
    // второй не начинается. Блокировка по сотруднику держит проверку и вставку вместе.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hdh-originate:${input.staffUserId}`}, 0))`);
    const [busy] = await tx
      .select({ callId: calls.callId })
      .from(calls)
      .where(
        and(
          eq(calls.staffUserId, input.staffUserId),
          like(calls.externalCallId, 'pending:%'),
          eq(calls.status, 'ringing'),
          gte(calls.createdOn, sql`now() - make_interval(secs => ${ORIGINATE_MATCH_S})`),
        ),
      )
      .limit(1);
    if (busy) return null;
    const [row] = await tx
      .insert(calls)
      .values({
      accountId: input.accountId,
      externalCallId: `pending:${randomUUID()}`,
      direction: 'out',
      clientNumber: input.number,
      extension: input.extension,
      staffUserId: input.staffUserId,
      ticketId: input.ticketId,
      status: 'ringing',
      outcome: 'ticket',
      boundBy: input.staffUserId,
      boundOn: new Date(),
      startedOn: new Date(),
    })
      .returning({ callId: calls.callId });
    if (!row) throw new Error('hdh: звонок из обращения не записан');
    return row.callId;
  });
}

/** АТС отказала в звонке из обращения: строка закрывается без разговора. */
export async function failOriginated(system: SystemActor, callId: string): Promise<void> {
  await withActor(system, (tx) => tx.update(calls).set({ status: 'ended', endedOn: new Date(), durationS: 0 }).where(and(eq(calls.callId, callId), eq(calls.status, 'ringing'))));
}
