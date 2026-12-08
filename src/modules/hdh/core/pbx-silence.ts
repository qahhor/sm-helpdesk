import 'server-only';
import { eq } from 'drizzle-orm';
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

export async function checkPbxSilence(system: SystemActor, now: Date): Promise<PbxSilenceResult> {
  const { account, calendar } = await withActor(system, async (tx) => {
    const [row] = await tx
      .select({ accountId: channelAccounts.accountId, status: channelAccounts.status, lastInboundOn: channelAccounts.lastInboundOn, createdOn: channelAccounts.createdOn })
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, 'pbx'))
      .limit(1);
    return { account: row ?? null, calendar: row && row.status === 'active' ? (await readSlaConfig(tx)).calendar : null };
  });
  if (!account || account.status !== 'active' || !calendar) return 'skipped';
  // Событий ещё не было: тишина считается от подключения АТС (вебхук так и не настроили).
  const since = account.lastInboundOn ?? account.createdOn;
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
