import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { readLimited } from '@/modules/hdc/api';
import { adapterFor } from '../adapters';
import { WEBHOOK_BODY_MAX } from '../pref';
import { accountByWebhookKey } from './accounts';
import { insertInboundOnce } from './receive';

// Модуль hdh, слой core: вебхук канала POST /api/webhooks/channels/{key} (ТЗ 19.15, 19.16; C-T1, CH-13; план C0,
// решение 4). Обработчик только проверяет и записывает, разбор идёт в фоновом процессе. Любая ошибка (нет аккаунта,
// нет адаптера, неверная подпись, большое тело, не событие канала) отвечает одинаково: 404 без тела. Повтор того же
// события отвечает 200 и ничего не пишет.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.webhook' };
const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

export async function receiveChannelWebhook(request: Request, key: string): Promise<Response> {
  if (request.method !== 'POST') return notFound();
  const account = await accountByWebhookKey(SYSTEM, key);
  const adapter = account ? adapterFor(account.kind) : null;
  if (!account || !adapter) return notFound();
  // Тело читается до проверки подписи с пределом 256 КБ: подпись каналов считается по сырому телу (проверка C0).
  const text = await readLimited(request, WEBHOOK_BODY_MAX);
  if (text === null || !(await adapter.verifyWebhook(request, account, text))) return notFound();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return notFound();
  }
  const eventId = adapter.eventId(raw);
  if (!eventId) return notFound();
  const occurredOn = adapter.parse(raw)[0]?.occurredAt ?? null;
  const inboundId = await insertInboundOnce(SYSTEM, account.accountId, eventId, raw, occurredOn && !Number.isNaN(occurredOn.getTime()) ? occurredOn : null);
  // Текст события в журнал не попадает: только аккаунт и признак повтора.
  logEvent('info', 'channel.webhook', { accountId: account.accountId, duplicate: inboundId === null });
  return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
