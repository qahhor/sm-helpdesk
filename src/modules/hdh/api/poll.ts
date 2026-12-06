import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { getTelegramBot } from '@/modules/hdn/api';
import { telegramAdapter } from '../adapters/telegram';
import { newWebhookKey, saveTelegramAccountTx, telegramAccount } from '../core/accounts';
import { insertInboundOnce } from '../core/receive';

// Модуль hdh, слой api: проверка на тестовом боте без вебхука (веха C1; ответ владельца 0262, пункт 2). Команда hub
// telegram:poll забирает обновления запросом getUpdates (исходящий запрос к Telegram, туннель не нужен) и записывает
// их в общий приём, как вебхук: дальше их разбирает фоновый процесс. Только вне production (проверяет команда).

const SYSTEM: SystemActor = { type: 'system', job: 'channel.poll' };

/** Перед опросом вебхук снимается: Telegram не отдаёт обновления запросом, пока стоит вебхук. */
export async function startTelegramPolling(): Promise<{ accountId: string } | null> {
  const account = await telegramAccount(SYSTEM);
  if (!account) return null;
  await getTelegramBot().deleteWebhook();
  return { accountId: account.accountId };
}

/** Одна выборка обновлений: записывает их в общий приём, возвращает следующее смещение и число полученных. */
export async function pollTelegramOnce(accountId: string, offset: number, timeoutSec: number): Promise<{ next: number; received: number }> {
  const updates = await getTelegramBot().getUpdates(offset, timeoutSec);
  let next = offset;
  for (const raw of updates) {
    const eventId = telegramAdapter.eventId(raw);
    if (!eventId) continue;
    next = Math.max(next, Number(eventId) + 1);
    const occurredOn = telegramAdapter.parse(raw)[0]?.occurredAt ?? null;
    await insertInboundOnce(SYSTEM, accountId, eventId, raw, occurredOn);
  }
  return { next, received: updates.length };
}

/**
 * Команда hub telegram:connect: новый ключ вебхука подключённого бота (смена адреса портала). Бот ещё не подключён
 * администратором: false.
 */
export async function reconnectTelegramFromConsole(hubUrl: string): Promise<boolean> {
  if (!(await telegramAccount(SYSTEM))) return false;
  const bot = getTelegramBot();
  const { username } = await bot.getMe();
  const webhookKey = newWebhookKey();
  await bot.setWebhook(`${hubUrl}/api/webhooks/channels/${webhookKey}`);
  return (await saveTelegramAccountTx(SYSTEM, { username, webhookKey })) !== null;
}
