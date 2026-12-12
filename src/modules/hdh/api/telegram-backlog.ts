import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, peekRateLimit } from '@/modules/hdc/api';
import { TelegramError } from '@/modules/hdn/api';
import { opsAlertHasTargets, sendOpsAlert } from '@/modules/hdn/api/ops';
import type { ChannelAccount } from '../adapter';
import { accountsOfKind } from '../core/accounts';
import { telegramBotFor } from '../core/telegram-bots';

// Модуль hdh, слой api: очередь недоставленных событий Telegram (веха C7, поток Д, пункт 3; решение 0277). Пока
// портал лежит, Telegram держит сообщения клиентов у себя и доставляет их повторно до суток. Если доставка не идёт
// (портал отвечает ошибкой, адрес вебхука устарел, сертификат), сообщения копятся у поставщика, а портал о них не
// знает. Ежеминутный обход каналов спрашивает getWebhookInfo и шлёт дежурным сигнал telegram_backlog, если очередь
// выше порога или последняя ошибка доставки свежее 5 минут. Сигнал не чаще раза в окно. Запрос к Telegram идёт через
// интерфейс клиента бота (заглушка MemoryTelegramBot в тестах), текста сообщений в сигнале нет.

/**
 * Порог очереди: при работающем вебхуке Telegram доставляет событие сразу и очередь держится около нуля. 50 событий
 * это несколько минут обычного потока сообщений клиентов, накопленных без доставки: уже не случайная задержка.
 */
export const TELEGRAM_BACKLOG_MAX = 50;
/** Ошибка доставки свежее этого срока значит, что доставка не идёт сейчас (Telegram повторяет попытки сам). */
export const TELEGRAM_ERROR_FRESH_MS = 5 * 60_000;
/** Окно сигнала: один сигнал о очереди Telegram в час, как у остальных сигналов дежурным (incident.md, раздел 6). */
export const TELEGRAM_BACKLOG_WINDOW_SEC = 3600;

/**
 * skipped: бота нет, он выключен или работает без вебхука; ok: очередь в норме; alerted: сигнал отправлен; quiet:
 * очередь копится, но сигнал в этом окне уже был; unavailable: Telegram не ответил (обход не падает).
 */
export type TelegramBacklogResult = 'skipped' | 'ok' | 'alerted' | 'quiet' | 'unavailable';

const RANK: Record<TelegramBacklogResult, number> = { skipped: 0, ok: 1, unavailable: 2, quiet: 3, alerted: 4 };

/** Очередь каждого бота портала (решение 0340): итог самый важный из итогов ботов. */
export async function checkTelegramBacklog(system: SystemActor, now: Date): Promise<TelegramBacklogResult> {
  let result: TelegramBacklogResult = 'skipped';
  for (const account of await accountsOfKind(system, 'telegram_bot')) {
    const one = await checkOne(account, now);
    if (RANK[one] > RANK[result]) result = one;
  }
  return result;
}

async function checkOne(account: ChannelAccount, now: Date): Promise<TelegramBacklogResult> {
  if (account.status !== 'active') return 'skipped';
  const bot = await telegramBotFor(account);
  if (!bot.enabled) return 'skipped';
  let info;
  try {
    info = await bot.getWebhookInfo();
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error;
    logEvent('warn', 'channel.telegram_webhook_info_failed', { status: error.status });
    return 'unavailable';
  }
  // Без вебхука (опрос hub telegram:poll вне production) очередь забирает сама команда.
  if (!info.url) return 'skipped';
  const backlog = info.pendingUpdateCount > TELEGRAM_BACKLOG_MAX;
  const failing = info.lastErrorDate !== null && now.getTime() - info.lastErrorDate.getTime() < TELEGRAM_ERROR_FRESH_MS;
  if (!backlog && !failing) return 'ok';
  logEvent('warn', 'channel.telegram_backlog', { accountId: account.accountId, pending: info.pendingUpdateCount, failing });
  const mark = `ops:telegram_backlog:${account.accountId}`;
  const rule = { limit: 1, windowSec: TELEGRAM_BACKLOG_WINDOW_SEC };
  if (!(await peekRateLimit(mark, rule, now)).allowed) return 'quiet';
  const minutes = info.lastErrorDate ? Math.max(0, Math.floor((now.getTime() - info.lastErrorDate.getTime()) / 60_000)) : 0;
  const delivered = await sendOpsAlert({ code: 'telegram_backlog', count: info.pendingUpdateCount, minutes }, now);
  // Отметка окна только после удачной отправки: не ушёл ни одним способом - следующий обход попробует снова.
  if (delivered > 0 || !(await opsAlertHasTargets())) await consumeRateLimit(mark, rule, now);
  return delivered > 0 ? 'alerted' : 'quiet';
}
