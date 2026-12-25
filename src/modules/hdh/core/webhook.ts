import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { readLimited } from '@/modules/hdc/api';
import type { ChannelAccount, ChannelAdapter } from '../adapter';
import { adapterFor } from '../adapters';
import { WEBHOOK_BODY_MAX } from '../pref';
import { accountByWebhookKey } from './accounts';
import { inboundGroup, insertInboundOnce } from './receive';

// Модуль hdh, слой core: вебхук канала POST /api/webhooks/channels/{key} (ТЗ 19.15, 19.16; C-T1, CH-13; план C0,
// решение 4). Обработчик только проверяет и записывает, разбор идёт в фоновом процессе. Любая ошибка (нет аккаунта,
// нет адаптера, неверная подпись, большое тело, не событие канала) отвечает одинаково: 404 без тела. Повтор того же
// события отвечает 200 и ничего не пишет.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.webhook', wide: 'entry' };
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
  if (adapter.split) return receiveBatch(adapter, account, raw);
  const id = adapter.eventId(raw);
  if (!id) return notFound();
  const meta = metaOf(adapter, account.accountId, raw);
  const inboundId = await insertInboundOnce(SYSTEM, account.accountId, id, raw, meta.occurredOn, meta.group);
  // Текст события в журнал не попадает: только аккаунт, число событий и признак повтора.
  logEvent('info', 'channel.webhook', { accountId: account.accountId, events: 1, duplicate: !inboundId });
  return ok();
}

/**
 * Тело с несколькими событиями (WhatsApp, веха C5) делится: каждое событие пишется своей строкой один раз. Событие,
 * которое портал не разбирает (реакция, стикер, неизвестный вид), пропускается и не роняет остальные: иначе канал
 * повторяет всё тело. Подписанное тело с полем entry отвечает 200, даже если в нём нечего разбирать.
 */
async function receiveBatch(adapter: ChannelAdapter, account: ChannelAccount, raw: unknown): Promise<Response> {
  if (!isBatch(raw)) return notFound();
  const all = adapter.split?.(raw, account) ?? [];
  let fresh = 0;
  let kept = 0;
  for (const event of all) {
    const id = adapter.eventId(event);
    if (!id) continue;
    kept += 1;
    const meta = metaOf(adapter, account.accountId, event);
    if (await insertInboundOnce(SYSTEM, account.accountId, id, event, meta.occurredOn, meta.group)) fresh += 1;
  }
  logEvent('info', 'channel.webhook', { accountId: account.accountId, events: kept, skipped: all.length - kept, duplicate: kept > 0 && fresh === 0 });
  return ok();
}

/** Время события по каналу и группа задачи разбора по диалогу (HDH1, Б5). */
function metaOf(adapter: ChannelAdapter, accountId: string, event: unknown): { occurredOn: Date | null; group: string | null } {
  const ev = adapter.parse(event)[0];
  const occurredOn = ev?.occurredAt ?? null;
  return { occurredOn: occurredOn && !Number.isNaN(occurredOn.getTime()) ? occurredOn : null, group: inboundGroup(accountId, ev?.threadExternalId) };
}

const ok = () => new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });

/** Тело с полем entry: подписанное тело канала, даже без событий, которые портал разбирает (изменения профиля). */
function isBatch(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && Array.isArray((raw as { entry?: unknown }).entry);
}

/**
 * Подтверждение адреса вебхука (GET /api/webhooks/channels/{key}, ТЗ 19.16; WhatsApp, веха C5): канал присылает
 * проверочный код и число, портал возвращает число, если код верный. Любая ошибка: 404, как у POST.
 */
export async function confirmChannelWebhook(request: Request, key: string): Promise<Response> {
  const account = await accountByWebhookKey(SYSTEM, key);
  const adapter = account ? adapterFor(account.kind) : null;
  const challenge = account && adapter?.confirm ? await adapter.confirm(new URL(request.url).searchParams, account) : null;
  if (!challenge) return notFound();
  return new Response(challenge, { status: 200, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } });
}
