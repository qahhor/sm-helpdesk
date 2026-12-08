import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, peekRateLimit } from '@/modules/hdc/api';
import { getTelegramBot, TelegramError } from '@/modules/hdn/api';
import { opsAlertHasTargets, sendOpsAlert } from '@/modules/hdn/api/ops';
import { saveTelegramCheckTx, telegramAccount } from '../core/accounts';
import { activeGroupsTx, setGroupBotAdminTx } from '../core/groups';

// Модуль hdh, слой api: ежедневная проверка бота Telegram (веха CA, поток Б, задача Б2; CH-55; решение 0296, ответ 6;
// решение 0310, ответ 3; решение 0312). Задача channel.telegram_check раз в день спрашивает у Telegram getMe (режим
// приватности в группах) и getChatMember по каждой действующей группе (нет ли у бота прав администратора). Нарушение:
// сигнал дежурным telegram_privacy один раз в сутки и пометка на экране "Настройки > Каналы". Приём сообщений из групп
// не останавливается: портал и так не хранит неявные сообщения группы и чистит сырое событие (решение 0310, ответ 3).
// Запрос к Telegram идёт через интерфейс клиента бота (заглушка MemoryTelegramBot в тестах), текста сообщений нет.

/** Окно сигнала: сутки без часа, чтобы ежедневный запуск по расписанию не попадал в окно вчерашнего сигнала. */
const ALERT_WINDOW_SEC = 23 * 3600;

export type TelegramPrivacyResult = {
  /** skipped: бота нет или он выключен; unavailable: Telegram не ответил на getMe; ok: нарушений нет; alerted: сигнал отправлен; quiet: сигнал в эти сутки уже был или не ушёл. */
  status: 'skipped' | 'unavailable' | 'ok' | 'alerted' | 'quiet';
  privacyOff: boolean;
  adminGroups: number;
};

export async function checkTelegramPrivacy(system: SystemActor, now: Date): Promise<TelegramPrivacyResult> {
  if (system.type !== 'system') throw new Error('Проверку бота Telegram выполняет только система');
  const empty = (status: TelegramPrivacyResult['status']): TelegramPrivacyResult => ({ status, privacyOff: false, adminGroups: 0 });
  const account = await telegramAccount(system);
  if (!account || account.status !== 'active') return empty('skipped');
  const bot = getTelegramBot();
  if (!bot.enabled) return empty('skipped');
  let me;
  try {
    me = await bot.getMe({ fresh: true });
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error;
    logEvent('warn', 'channel.telegram_check_failed', { method: 'getMe', status: error.status });
    return empty('unavailable');
  }
  const privacyOff = me.canReadAllGroupMessages === true;
  const groups = await activeGroupsTx(system, account.accountId);
  const changes: { threadId: string; botAdmin: boolean }[] = [];
  let adminGroups = 0;
  for (const group of groups) {
    let admin = group.botAdmin;
    if (bot.getChatMember && me.id !== undefined) {
      try {
        const { status } = await bot.getChatMember(group.externalId, me.id);
        admin = status === 'administrator' || status === 'creator';
      } catch (error) {
        if (!(error instanceof TelegramError)) throw error;
        // Группа удалена или бот исключён без события: пометка прежняя, следующая проверка повторит.
        logEvent('info', 'channel.telegram_check_failed', { method: 'getChatMember', status: error.status, threadId: group.threadId });
      }
    }
    if (admin !== group.botAdmin) changes.push({ threadId: group.threadId, botAdmin: admin });
    if (admin) adminGroups += 1;
  }
  await setGroupBotAdminTx(system, changes);
  await saveTelegramCheckTx(system, account.accountId, { privacyOff, checkedOn: now });
  const violations = (privacyOff ? 1 : 0) + adminGroups;
  if (violations === 0) return { status: 'ok', privacyOff, adminGroups };
  logEvent('warn', 'channel.telegram_privacy', { accountId: account.accountId, privacyOff, adminGroups });
  const mark = `ops:telegram_privacy:${account.accountId}`;
  const rule = { limit: 1, windowSec: ALERT_WINDOW_SEC };
  if (!(await peekRateLimit(mark, rule, now)).allowed) return { status: 'quiet', privacyOff, adminGroups };
  const day = Math.floor(now.getTime() / 86_400_000);
  const delivered = await sendOpsAlert({ code: 'telegram_privacy', count: violations, key: String(day) }, now);
  // Отметка окна только после удачной отправки: не ушёл ни одним способом - повтор задачи попробует снова.
  if (delivered > 0 || !(await opsAlertHasTargets())) await consumeRateLimit(mark, rule, now);
  return { status: delivered > 0 ? 'alerted' : 'quiet', privacyOff, adminGroups };
}
