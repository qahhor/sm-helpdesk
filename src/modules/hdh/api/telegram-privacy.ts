import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, peekRateLimit } from '@/modules/hdc/api';
import { TelegramError } from '@/modules/hdn/api';
import { opsAlertHasTargets, sendOpsAlert } from '@/modules/hdn/api/ops';
import type { ChannelAccount } from '../adapter';
import { accountsOfKind, saveTelegramCheckTx } from '../core/accounts';
import { telegramBotFor } from '../core/telegram-bots';
import { activeGroupsTx, setGroupBotAdminTx } from '../core/groups';

// Модуль hdh, слой api: ежедневная проверка бота Telegram (веха CA, поток Б, задача Б2; CH-55; решение 0296, ответ 6;
// решение 0310, ответ 3; решение 0312). Задача channel.telegram_check раз в день спрашивает у Telegram getMe (режим
// приватности в группах) и getChatMember по каждой действующей группе (нет ли у бота прав администратора). Нарушение:
// сигнал дежурным telegram_privacy один раз в сутки и пометка на экране "Настройки > Каналы". Приём сообщений из групп
// не останавливается: портал и так не хранит неявные сообщения группы и чистит сырое событие (решение 0310, ответ 3).
// Запрос к Telegram идёт через интерфейс клиента бота (заглушка MemoryTelegramBot в тестах), текста сообщений нет.

/** Окно сигнала: сутки без часа, чтобы ежедневный запуск по расписанию не попадал в окно вчерашнего сигнала. */
const ALERT_WINDOW_SEC = 23 * 3600;

/**
 * Предел времени опроса групп за один проход: 8 минут при сроке задачи channel.telegram_check 10 минут
 * (scripts/db/pgboss.mjs, expireInSeconds 600). До 1000 групп по 5 секунд ожидания ответа не укладываются в срок, и
 * pg-boss снял бы задачу без итога. После предела остальные группы не опрашиваются, их пометки прежние, итог прохода
 * (режим приватности, опрошенные группы) записывается; следующий день повторит. Срок задачи не поднят: долгий проход
 * держал бы обработчик очереди, а при здоровом Telegram ответ приходит за доли секунды и предела не достигает.
 */
export const TELEGRAM_CHECK_BUDGET_MS = 8 * 60_000;

export type TelegramPrivacyResult = {
  /** skipped: бота нет или он выключен; unavailable: Telegram не ответил на getMe; ok: нарушений нет; alerted: сигнал отправлен; quiet: сигнал в эти сутки уже был или не ушёл. */
  status: 'skipped' | 'unavailable' | 'ok' | 'alerted' | 'quiet';
  privacyOff: boolean;
  adminGroups: number;
  /** Групп, которые не успели опросить до предела времени: у них пометка прежняя. */
  unchecked: number;
};

const empty = (status: TelegramPrivacyResult['status']): TelegramPrivacyResult => ({ status, privacyOff: false, adminGroups: 0, unchecked: 0 });
const RANK: Record<TelegramPrivacyResult['status'], number> = { skipped: 0, ok: 1, unavailable: 2, quiet: 3, alerted: 4 };

/** Проверка каждого бота портала (решение 0340): итог самый важный, числа складываются, privacyOff у любого бота. */
export async function checkTelegramPrivacy(system: SystemActor, now: Date, budgetMs: number = TELEGRAM_CHECK_BUDGET_MS): Promise<TelegramPrivacyResult> {
  if (system.type !== 'system') throw new Error('Проверку бота Telegram выполняет только система');
  const started = Date.now();
  let total = empty('skipped');
  for (const account of await accountsOfKind(system, 'telegram_bot')) {
    const one = await checkOne(system, account, now, Math.max(0, budgetMs - (Date.now() - started)));
    total = {
      status: RANK[one.status] > RANK[total.status] ? one.status : total.status,
      privacyOff: total.privacyOff || one.privacyOff,
      adminGroups: total.adminGroups + one.adminGroups,
      unchecked: total.unchecked + one.unchecked,
    };
  }
  return total;
}

async function checkOne(system: SystemActor, account: ChannelAccount, now: Date, budgetMs: number): Promise<TelegramPrivacyResult> {
  const started = Date.now();
  if (account.status !== 'active') return empty('skipped');
  const bot = await telegramBotFor(account);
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
  let unchecked = 0;
  for (const group of groups) {
    let admin = group.botAdmin;
    if (Date.now() - started >= budgetMs) unchecked += 1;
    else if (bot.getChatMember && me.id !== undefined) {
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
  if (unchecked > 0) logEvent('warn', 'channel.telegram_check_partial', { accountId: account.accountId, groups: groups.length, unchecked });
  await setGroupBotAdminTx(system, changes);
  await saveTelegramCheckTx(system, account.accountId, { privacyOff, checkedOn: now });
  const violations = (privacyOff ? 1 : 0) + adminGroups;
  if (violations === 0) return { status: 'ok', privacyOff, adminGroups, unchecked };
  logEvent('warn', 'channel.telegram_privacy', { accountId: account.accountId, privacyOff, adminGroups });
  const mark = `ops:telegram_privacy:${account.accountId}`;
  const rule = { limit: 1, windowSec: ALERT_WINDOW_SEC };
  if (!(await peekRateLimit(mark, rule, now)).allowed) return { status: 'quiet', privacyOff, adminGroups, unchecked };
  const day = Math.floor(now.getTime() / 86_400_000);
  const delivered = await sendOpsAlert({ code: 'telegram_privacy', count: violations, key: String(day) }, now);
  // Отметка окна только после удачной отправки: не ушёл ни одним способом - повтор задачи попробует снова.
  if (delivered > 0 || !(await opsAlertHasTargets())) await consumeRateLimit(mark, rule, now);
  return { status: delivered > 0 ? 'alerted' : 'quiet', privacyOff, adminGroups, unchecked };
}
