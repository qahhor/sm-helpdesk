import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { readLimited } from '@/modules/hdc/api';
import { handleTelegramWebhook } from '@/modules/hdn/api';
import { handleTelegramUpdate } from '@/modules/hdu/api/telegram';
import { telegramAdapter } from '../adapters/telegram';
import { WEBHOOK_BODY_MAX } from '../pref';
import { telegramAccount } from './accounts';
import { insertInboundOnce } from './receive';

// Модуль hdh, слой core: переход клиентского бота M4b на общий приём (веха C1, план C1, решения 2 и 3).
//
// Переходный адрес /api/webhooks/telegram на одну версию: пока администратор не подключил бота на экране "Каналы",
// обновление разбирается по-старому (hdu, повтор по hdn_telegram_updates). После подключения обновление с этого
// адреса записывается в общий приём того же аккаунта (hdh_inbound, повтор по update_id), как с нового адреса:
// ничего не теряется, пока администратор переставляет вебхук. Адрес и таблица hdn_telegram_updates удаляются в C2.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.webhook' };
const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

export async function receiveLegacyTelegramWebhook(request: Request): Promise<Response> {
  const account = await telegramAccount(SYSTEM);
  // Пересылка в общий приём только для бота, подключённого кнопкой на экране "Каналы" (отметка legacyForward).
  if (!account || account.config.legacyForward !== true) return handleTelegramWebhook(request, handleTelegramUpdate);
  if (request.method !== 'POST') return notFound();
  const text = await readLimited(request, WEBHOOK_BODY_MAX);
  if (text === null || !(await telegramAdapter.verifyWebhook(request, account, text))) return notFound();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return notFound();
  }
  const eventId = telegramAdapter.eventId(raw);
  if (!eventId) return notFound();
  const occurredOn = telegramAdapter.parse(raw)[0]?.occurredAt ?? null;
  const inboundId = await insertInboundOnce(SYSTEM, account.accountId, eventId, raw, occurredOn);
  logEvent('info', 'channel.webhook', { accountId: account.accountId, duplicate: inboundId === null, legacy: true });
  return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
