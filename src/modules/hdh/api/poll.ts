import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { getTelegramBot } from '@/modules/hdn/api';
import { telegramAdapter } from '../adapters/telegram';
import { newWebhookKey, refuseTelegramConnectTx, saveTelegramAccountTx, telegramAccount } from '../core/accounts';
import { inboundGroup, insertInboundOnce } from '../core/receive';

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
    const ev = telegramAdapter.parse(raw)[0];
    await insertInboundOnce(SYSTEM, accountId, eventId, raw, ev?.occurredAt ?? null, inboundGroup(accountId, ev?.threadExternalId));
  }
  return { next, received: updates.length };
}

/**
 * Команда hub telegram:connect: новый ключ вебхука подключённого бота (смена адреса портала). not_connected: бот ещё
 * не подключён администратором. privacy_off: режим приватности бота в группах выключен (веха CA, CH-55): вебхук не
 * меняется, отказ в журнале аудита.
 */
export async function reconnectTelegramFromConsole(hubUrl: string): Promise<'connected' | 'not_connected' | 'privacy_off'> {
  if (!(await telegramAccount(SYSTEM))) return 'not_connected';
  const bot = getTelegramBot();
  const { username, canReadAllGroupMessages } = await bot.getMe({ fresh: true });
  if (canReadAllGroupMessages === true) {
    await refuseTelegramConnectTx(SYSTEM, { username, reason: 'privacy_off' });
    return 'privacy_off';
  }
  const webhookKey = newWebhookKey();
  await bot.setWebhook(`${hubUrl}/api/webhooks/channels/${webhookKey}`);
  return (await saveTelegramAccountTx(SYSTEM, { username, webhookKey })) !== null ? 'connected' : 'not_connected';
}
