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
  // Тело с несколькими событиями (WhatsApp, веха C5) делится: каждое событие пишется своей строкой один раз.
  const events = adapter.split ? adapter.split(raw) : [raw];
  const ids = events.map((event) => adapter.eventId(event));
  if (events.length === 0 || ids.some((id) => !id)) return adapter.split && events.length === 0 && isEmptyBatch(raw) ? ok() : notFound();
  let fresh = 0;
  for (const [i, event] of events.entries()) {
    const occurredOn = adapter.parse(event)[0]?.occurredAt ?? null;
    const inboundId = await insertInboundOnce(SYSTEM, account.accountId, ids[i] as string, event, occurredOn && !Number.isNaN(occurredOn.getTime()) ? occurredOn : null);
    if (inboundId) fresh += 1;
  }
  // Текст события в журнал не попадает: только аккаунт, число событий и признак повтора.
  logEvent('info', 'channel.webhook', { accountId: account.accountId, events: events.length, duplicate: fresh === 0 });
  return ok();
}

const ok = () => new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });

/** Подписанное тело без событий, которые портал разбирает (например, только изменения профиля): ответ 200, иначе канал повторяет. */
function isEmptyBatch(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && Array.isArray((raw as { entry?: unknown }).entry);
}

/**
 * Подтверждение адреса вебхука (GET /api/webhooks/channels/{key}, ТЗ 19.16; WhatsApp, веха C5): канал присылает
 * проверочный код и число, портал возвращает число, если код верный. Любая ошибка: 404, как у POST.
 */
export async function confirmChannelWebhook(request: Request, key: string): Promise<Response> {
  const account = await accountByWebhookKey(SYSTEM, key);
  const adapter = account ? adapterFor(account.kind) : null;
  const challenge = account && adapter?.confirm ? adapter.confirm(new URL(request.url).searchParams, account) : null;
  if (!challenge) return notFound();
  return new Response(challenge, { status: 200, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } });
}
