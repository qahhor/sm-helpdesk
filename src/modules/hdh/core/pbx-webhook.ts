import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { clientIp, readLimited } from '@/modules/hdc/api';
import { pbxEventKey } from '../pbx-events';
import { pbxProviderOf } from '../pbx-providers';
import { WEBHOOK_BODY_MAX } from '../pref';
import { accountByWebhookKey } from './accounts';
import { allowedIpsOf, ipAllowed } from './calls';
import { inboundGroup, insertInboundOnce } from './receive';
import { withRecording } from './recordings';

// Модуль hdh, слой core: вебхук АТС POST /api/webhooks/telephony/{key} (ТЗ 19.11, 19.16; C-T1; план C6, решение 3;
// решение 0271). Случайный ключ в адресе; если в настройках аккаунта заданы адреса АТС, запрос только с них. Подписи у
// OnlinePBX нет (не подтверждено): новый звонок подтверждает фоновый разбор обратным запросом к АТС. Обработчик
// только записывает событие в общем виде (без ссылки на запись), разбор идёт в фоновом процессе. Любая ошибка: 404.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.webhook', wide: 'entry' };
const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
const ok = () => new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });

export async function receivePbxWebhook(request: Request, key: string, now: Date = new Date()): Promise<Response> {
  if (request.method !== 'POST') return notFound();
  const account = await accountByWebhookKey(SYSTEM, key);
  if (!account || account.kind !== 'pbx') return notFound();
  // Тело разбирает провайдер этой АТС (решение 0340); неизвестный провайдер: 404.
  const provider = pbxProviderOf(account.config);
  if (!provider) return notFound();
  const allowed = allowedIpsOf(account);
  if (allowed.length > 0) {
    const ip = clientIp(request.headers);
    if (!ip || !ipAllowed(ip, allowed)) return notFound();
  }
  const text = await readLimited(request, WEBHOOK_BODY_MAX);
  if (text === null) return notFound();
  const body = provider.bodyOf(text, request.headers.get('content-type'));
  if (body === null || typeof body !== 'object') return notFound();
  // Событие, которое портал не разбирает (внутренний звонок, другой вид): 200, иначе АТС повторяет доставку.
  const ev = provider.parse(body, Math.floor(now.getTime() / 1000));
  if (!ev) return ok();
  // Ссылка на запись (веха C7): при включённой записи в сырое событие ложится только её шифр, иначе она отбрасывается.
  const stored = await withRecording(account.accountId, ev, body);
  const inboundId = await insertInboundOnce(SYSTEM, account.accountId, pbxEventKey(ev), stored, new Date(ev.at * 1000), inboundGroup(account.accountId, `call:${ev.callId}`));
  // Номера в журнал не попадают: только аккаунт, вид события и признак повтора.
  logEvent('info', 'channel.pbx_webhook', { accountId: account.accountId, kind: ev.kind, duplicate: !inboundId });
  return ok();
}
