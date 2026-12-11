import 'server-only';
import { asc, desc, eq } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, peekRateLimit } from '@/modules/hdc/api';
import { opsAlertHasTargets, sendOpsAlert } from '@/modules/hdn/api/ops';
import { readSlaConfig } from '@/modules/hdr/api';
import { workingMinutesBetween } from '@/modules/hdt/api/working-time';
import { channelAccounts } from '../schema';

// Модуль hdh, слой core: сигнал дежурным "нет событий АТС" (веха CA, поток Б, задача Б7; решение 0310, ответ 5;
// решение 0312; docs/runbooks/channel-down.md, раздел "Телефония"). Если OnlinePBX перестал слать события (вебхук
// сломан, АТС лежит), портал сам этого не видит: сотрудники замечают по отсутствию карточек звонков. Ежеминутный обход
// каналов считает рабочие минуты календаря поддержки (тот же календарь, что у сроков SLA) от последнего принятого
// события АТС и после 30 минут шлёт сигнал pbx_silent. Ночью, в выходные и праздники минуты не идут. Сигнал один раз
// на тишину: отметка привязана ко времени последнего события, первое событие после тишины снимает состояние.

/** Порог тишины АТС в рабочих минутах (ответ владельца 0310, пункт 5). */
export const PBX_SILENCE_MINUTES = 30;
/** Отметка "сигнал по этой тишине отправлен" живёт неделю: дольше тишина без событий в рабочее время не длится незамеченной. */
const MARK_WINDOW_SEC = 7 * 86_400;

/**
 * skipped: АТС не подключена или выключена; ok: тишины нет или она короче порога (или вне рабочего времени); alerted:
 * сигнал отправлен; quiet: сигнал по этой тишине уже был или не ушёл ни одним способом (следующий обход попробует).
 */
export type PbxSilenceResult = 'skipped' | 'ok' | 'alerted' | 'quiet';

/** Время последнего включения аккаунта из настроек (setAccountStatusTx), если оно записано и читается. */
function enabledOnOf(config: Record<string, unknown>): Date | null {
  if (typeof config.enabledOn !== 'string') return null;
  const at = new Date(config.enabledOn);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Важность итога для сводки по нескольким АТС: сигнал важнее всего, затем ожидание повтора, затем тишины нет. */
const RANK: Record<PbxSilenceResult, number> = { skipped: 0, ok: 1, quiet: 2, alerted: 3 };

/** Проверка каждой АТС (решение 0340: их может быть несколько). Итог: самый важный из итогов АТС. */
export async function checkPbxSilence(system: SystemActor, now: Date): Promise<PbxSilenceResult> {
  const { accounts, calendar } = await withActor(system, async (tx) => {
    const rows = await tx
      .select({ accountId: channelAccounts.accountId, status: channelAccounts.status, lastInboundOn: channelAccounts.lastInboundOn, createdOn: channelAccounts.createdOn, config: channelAccounts.config })
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, 'pbx'))
      .orderBy(desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn));
    return { accounts: rows, calendar: rows.some((r) => r.status === 'active') ? (await readSlaConfig(tx)).calendar : null };
  });
  let result: PbxSilenceResult = 'skipped';
  for (const account of accounts) {
    const one = await checkOne(account, calendar, now);
    if (RANK[one] > RANK[result]) result = one;
  }
  return result;
}

type SilenceRow = { accountId: string; status: string; lastInboundOn: Date | null; createdOn: Date; config: Record<string, unknown> };

async function checkOne(account: SilenceRow, calendar: Awaited<ReturnType<typeof readSlaConfig>>['calendar'] | null, now: Date): Promise<PbxSilenceResult> {
  if (account.status !== 'active' || !calendar) return 'skipped';
  // Событий ещё не было: тишина считается от подключения АТС (вебхук так и не настроили). После повторного включения
  // (кнопка "Включить" пишет enabledOn в настройки аккаунта) тишина считается не раньше включения: пока АТС была
  // выключена, событий и не ждали (проверка 08.12.2026).
  const enabledOn = enabledOnOf(account.config);
  const last = account.lastInboundOn ?? account.createdOn;
  const since = enabledOn && enabledOn.getTime() > last.getTime() ? enabledOn : last;
  const minutes = workingMinutesBetween(since, now, calendar, PBX_SILENCE_MINUTES * 100);
  if (minutes < PBX_SILENCE_MINUTES) return 'ok';
  const mark = `ops:pbx_silent:${account.accountId}:${since.getTime()}`;
  const rule = { limit: 1, windowSec: MARK_WINDOW_SEC };
  if (!(await peekRateLimit(mark, rule, now)).allowed) return 'quiet';
  logEvent('warn', 'channel.pbx_silent', { accountId: account.accountId, minutes });
  const delivered = await sendOpsAlert({ code: 'pbx_silent', count: 1, minutes, key: String(since.getTime()) }, now);
  // Отметка только после удачной отправки, как у сигнала об очереди Telegram.
  if (delivered > 0 || !(await opsAlertHasTargets())) await consumeRateLimit(mark, rule, now);
  return delivered > 0 ? 'alerted' : 'quiet';
}
