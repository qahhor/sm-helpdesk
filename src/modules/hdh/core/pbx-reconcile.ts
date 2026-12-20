import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNull, isNotNull } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit } from '@/modules/hdc/api';
import { pbxEventKey } from '../pbx-events';
import { pbxProviderOf } from '../pbx-providers';
import { pbxApiFor } from './pbx-client';
import { calls, channelAccounts } from '../schema';
import { inboundGroup, insertInboundOnce } from './receive';
import { withRecording } from './recordings';

// Модуль hdh, слой core: сверка журнала звонков АТС после сбоя (веха C7, поток Д, пункт 2; ТЗ 19.20 "Обрыв и
// восстановление потока"; решение 0277). Пока портал лежит, АТС звонки ведёт, а события на вебхук теряются.
// После восстановления портал берёт у АТС журнал звонков за окно от последнего принятого события АТС до текущего
// момента (не больше суток) и записывает звонки без завершения в hdh_calls, в общий приём каналов тем же событием
// завершения и с тем же ключом, что вебхук (CH-10, CH-13). Разбирает их фоновый процесс тем же путём, что событие
// АТС: пропущенный входящий получает обращение со сроком перезвона. Повтор сверки ничего не дублирует: ключ события.
// Лёгкий файл без разбора событий: его берёт команда консоли hub telephony:reconcile (сборка без библиотеки входа).

/** Окно сверки не больше суток: событие АТС старше суток разбор и так отбрасывает (stale). */
export const RECONCILE_WINDOW_MS = 86_400_000;
/**
 * Тишина АТС, после которой обход сверяет журнал: 15 минут, порог оповещения клиентов о недоступности телефонии
 * (docs/runbooks/channel-down.md, раздел 3). В рабочее время звонки идут чаще, а пропущенный звонок, найденный через
 * 15 минут, ещё успевает к сроку перезвона. Тем же сроком ограничена частота сверки обходом.
 */
export const RECONCILE_SILENCE_MS = 15 * 60_000;
/** Звонков за одну сверку не больше: сутки звонков линии поддержки с запасом. */
const RECONCILE_MAX = 2000;

const RATE = { limit: 1, windowSec: RECONCILE_SILENCE_MS / 1000 };

/**
 * done: журнал сверен; skipped: АТС не подключена или выключена; unsupported: АТС не отдаёт журнал (нет ключа или
 * метод не сверен); failed: АТС ответила ошибкой; invalid: неверное окно команды; quiet: обход, сверка в этом окне
 * уже была или АТС не молчала.
 */
export type ReconcileStatus = 'done' | 'skipped' | 'unsupported' | 'failed' | 'invalid' | 'quiet';
export type ReconcileResult = { status: ReconcileStatus; found: number; added: number; from: Date | null; to: Date | null };

const empty = (status: ReconcileStatus, from: Date | null = null, to: Date | null = null): ReconcileResult => ({ status, found: 0, added: 0, from, to });

type PbxRow = { accountId: string; kind: 'pbx'; secretRef: string | null; status: string; config: Record<string, unknown>; lastInboundOn: Date | null };

/** Все АТС портала (решение 0340: их может быть несколько), основная первой. */
async function pbxAccountRows(system: SystemActor, accountId?: string): Promise<PbxRow[]> {
  const rows = await withActor(system, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId, secretRef: channelAccounts.secretRef, status: channelAccounts.status, config: channelAccounts.config, lastInboundOn: channelAccounts.lastInboundOn })
      .from(channelAccounts)
      .where(accountId ? and(eq(channelAccounts.kind, 'pbx'), eq(channelAccounts.accountId, accountId)) : eq(channelAccounts.kind, 'pbx'))
      .orderBy(desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn)),
  );
  return rows.map((r) => ({ ...r, kind: 'pbx' as const }));
}

/** Итог по нескольким АТС: done, если сверена хоть одна; иначе итог первой (основной). Числа складываются. */
function combine(results: ReconcileResult[]): ReconcileResult {
  if (results.length === 0) return empty('skipped');
  if (results.length === 1) return results[0] as ReconcileResult;
  const done = results.filter((r) => r.status === 'done');
  const base = done[0] ?? (results[0] as ReconcileResult);
  return { ...base, found: results.reduce((n, r) => n + r.found, 0), added: results.reduce((n, r) => n + r.added, 0) };
}

/**
 * Сверка журнала звонков. hours: окно команды консоли от текущего момента (1-24 часа), когда события АТС после сбоя
 * уже пошли и последнее принятое событие не показывает начало сбоя. accountId: одна АТС, иначе каждая включённая.
 */
export async function reconcilePbxCalls(system: SystemActor, now: Date, opts: { hours?: number; accountId?: string } = {}): Promise<ReconcileResult> {
  if (opts.hours !== undefined && (!Number.isInteger(opts.hours) || opts.hours < 1 || opts.hours * 3_600_000 > RECONCILE_WINDOW_MS)) return empty('invalid');
  const accounts = await pbxAccountRows(system, opts.accountId);
  const results: ReconcileResult[] = [];
  for (const account of accounts) results.push(await reconcileOne(system, account, now, opts.hours));
  return combine(results);
}

async function reconcileOne(system: SystemActor, account: PbxRow, now: Date, hours: number | undefined): Promise<ReconcileResult> {
  if (account.status !== 'active') return empty('skipped');
  const earliest = now.getTime() - RECONCILE_WINDOW_MS;
  const start = hours !== undefined ? now.getTime() - hours * 3_600_000 : Math.max(account.lastInboundOn?.getTime() ?? earliest, earliest);
  // После начала звонка могли прийти другие события. Журнал отбирает по началу, а не по концу.
  const [open] = hours === undefined
    ? await withActor(system, (tx) =>
        tx.select({ start: calls.startedOn }).from(calls)
          .where(and(eq(calls.accountId, account.accountId), isNull(calls.endedOn), gte(calls.startedOn, new Date(earliest))))
          .orderBy(asc(calls.startedOn)).limit(1),
      )
    : [];
  const from = new Date(Math.min(start, open?.start.getTime() ?? start, now.getTime()));
  const provider = pbxProviderOf(account.config);
  const api = await pbxApiFor(account);
  if (!provider || !api.enabled) return empty('unsupported', from, now);
  const domain = typeof account.config.domain === 'string' ? account.config.domain : '';
  const answer = await api.callHistory(domain, { from, to: now });
  if (!answer.ok) {
    logEvent(answer.reason === 'failed' ? 'warn' : 'info', 'channel.pbx_reconcile', { accountId: account.accountId, status: answer.reason });
    return empty(answer.reason, from, now);
  }
  const nowS = Math.floor(now.getTime() / 1000);
  // Разбор тем же путём, что вебхук; звонок старше суток не записывается, даже если АТС окно не учла.
  const events = answer.calls.slice(0, RECONCILE_MAX).flatMap((record) => {
    const ev = provider.eventOfRecord(record, nowS);
    return ev && ev.at * 1000 >= earliest ? [{ record, ev }] : [];
  });
  const ids = [...new Set(events.map((x) => x.ev.callId))];
  const known = new Set(
    ids.length === 0
      ? []
      : (
          await withActor(system, (tx) =>
            tx
              .select({ id: calls.externalCallId })
              .from(calls)
              .where(and(eq(calls.accountId, account.accountId), isNotNull(calls.endedOn), inArray(calls.externalCallId, ids))),
          )
        ).map((r) => r.id),
  );
  let added = 0;
  for (const { record, ev } of events) {
    if (known.has(ev.callId)) continue;
    // Ссылка на запись из журнала: как у вебхука, только шифром и только при включённой записи.
    const stored = await withRecording(account.accountId, ev, record);
    if (await insertInboundOnce(system, account.accountId, pbxEventKey(ev), stored, new Date(ev.at * 1000), inboundGroup(account.accountId, `call:${ev.callId}`))) added += 1;
  }
  // Номера в журнал не попадают: только аккаунт, окно и числа.
  logEvent(added > 0 ? 'warn' : 'info', 'channel.pbx_reconcile', { accountId: account.accountId, status: 'done', found: answer.calls.length, added, from: from.toISOString() });
  return { status: 'done', found: answer.calls.length, added, from, to: now };
}

/**
 * Обход фонового процесса (раз в минуту): сверка каждой АТС, от которой не было событий дольше 15 минут, не чаще раза
 * в 15 минут на АТС. Без ключа API и до сверки метода АТС итог unsupported без сетевых запросов.
 */
export async function reconcileAfterSilence(system: SystemActor, now: Date): Promise<ReconcileResult> {
  const results: ReconcileResult[] = [];
  for (const account of await pbxAccountRows(system)) {
    if (account.status !== 'active') {
      results.push(empty('skipped'));
      continue;
    }
    if (account.lastInboundOn && now.getTime() - account.lastInboundOn.getTime() < RECONCILE_SILENCE_MS) {
      results.push(empty('quiet'));
      continue;
    }
    if (!(await consumeRateLimit(`pbx:reconcile:${account.accountId}`, RATE, now)).allowed) {
      results.push(empty('quiet'));
      continue;
    }
    results.push(await reconcileOne(system, account, now, undefined));
  }
  return combine(results);
}
