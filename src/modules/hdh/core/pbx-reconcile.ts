import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit } from '@/modules/hdc/api';
import { getPbx } from '../pbx';
import { pbxEventKey, pbxEventOfRecord } from '../pbx-events';
import { calls, channelAccounts } from '../schema';
import { insertInboundOnce } from './receive';
import { withRecording } from './recordings';

// Модуль hdh, слой core: сверка журнала звонков АТС после сбоя (веха C7, поток Д, пункт 2; ТЗ 19.20 "Обрыв и
// восстановление потока"; решение 0277). Пока портал лежит, АТС звонки ведёт, а события на вебхук теряются.
// После восстановления портал берёт у АТС журнал звонков за окно от последнего принятого события АТС до текущего
// момента (не больше суток) и записывает звонки, которых нет в hdh_calls, в общий приём каналов тем же событием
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

async function pbxAccountRow(system: SystemActor) {
  const [row] = await withActor(system, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId, status: channelAccounts.status, config: channelAccounts.config, lastInboundOn: channelAccounts.lastInboundOn })
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, 'pbx'))
      .limit(1),
  );
  return row ?? null;
}

/**
 * Сверка журнала звонков. hours: окно команды консоли от текущего момента (1-24 часа), когда события АТС после сбоя
 * уже пошли и последнее принятое событие не показывает начало сбоя.
 */
export async function reconcilePbxCalls(system: SystemActor, now: Date, opts: { hours?: number } = {}): Promise<ReconcileResult> {
  if (opts.hours !== undefined && (!Number.isInteger(opts.hours) || opts.hours < 1 || opts.hours * 3_600_000 > RECONCILE_WINDOW_MS)) return empty('invalid');
  const account = await pbxAccountRow(system);
  if (!account || account.status !== 'active') return empty('skipped');
  const earliest = now.getTime() - RECONCILE_WINDOW_MS;
  const start = opts.hours !== undefined ? now.getTime() - opts.hours * 3_600_000 : Math.max(account.lastInboundOn?.getTime() ?? earliest, earliest);
  const from = new Date(Math.min(start, now.getTime()));
  const api = getPbx();
  if (!api.enabled) return empty('unsupported', from, now);
  const domain = typeof account.config.domain === 'string' ? account.config.domain : '';
  const answer = await api.callHistory(domain, { from, to: now });
  if (!answer.ok) {
    logEvent(answer.reason === 'failed' ? 'warn' : 'info', 'channel.pbx_reconcile', { accountId: account.accountId, status: answer.reason });
    return empty(answer.reason, from, now);
  }
  const nowS = Math.floor(now.getTime() / 1000);
  // Разбор тем же путём, что вебхук; звонок старше суток не записывается, даже если АТС окно не учла.
  const events = answer.calls.slice(0, RECONCILE_MAX).flatMap((record) => {
    const ev = pbxEventOfRecord(record, nowS);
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
              .where(and(eq(calls.accountId, account.accountId), inArray(calls.externalCallId, ids))),
          )
        ).map((r) => r.id),
  );
  let added = 0;
  for (const { record, ev } of events) {
    if (known.has(ev.callId)) continue;
    // Ссылка на запись из журнала: как у вебхука, только шифром и только при включённой записи.
    const stored = await withRecording(account.accountId, ev, record);
    if (await insertInboundOnce(system, account.accountId, pbxEventKey(ev), stored, new Date(ev.at * 1000))) added += 1;
  }
  // Номера в журнал не попадают: только аккаунт, окно и числа.
  logEvent(added > 0 ? 'warn' : 'info', 'channel.pbx_reconcile', { accountId: account.accountId, status: 'done', found: answer.calls.length, added, from: from.toISOString() });
  return { status: 'done', found: answer.calls.length, added, from, to: now };
}

/**
 * Обход фонового процесса (раз в минуту): сверка, если от АТС не было событий дольше 15 минут, не чаще раза в 15
 * минут. Без ключа API и до сверки метода АТС итог unsupported без сетевых запросов.
 */
export async function reconcileAfterSilence(system: SystemActor, now: Date): Promise<ReconcileResult> {
  const account = await pbxAccountRow(system);
  if (!account || account.status !== 'active') return empty('skipped');
  if (account.lastInboundOn && now.getTime() - account.lastInboundOn.getTime() < RECONCILE_SILENCE_MS) return empty('quiet');
  if (!(await consumeRateLimit(`pbx:reconcile:${account.accountId}`, RATE, now)).allowed) return empty('quiet');
  return reconcilePbxCalls(system, now);
}
