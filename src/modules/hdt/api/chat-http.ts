import 'server-only';
import { env } from '@/env';
import { isSameOriginJson, problemResponse, readLimited } from '@/modules/hdc/api';
import { type ClientContext, currentClient } from '@/modules/hdu/api';
import { embedRequestActor, hasBearer } from '@/modules/hdu/api/embed';
import { isHdtError } from '../error';
import { type ChatPlace, chatTyping, chatView, requireClientChat, sendChatMessage } from './chat';

// Модуль hdt, слой api: обработчики онлайн-чата (веха C3, ТЗ 19.16: POST /api/chat/messages, POST /api/chat/typing;
// GET /api/chat/messages - догрузка). Доступ: сессия портала или токен виджета в заголовке Authorization (как у
// загрузок: при заголовке сессия портала не читается). Тело JSON со страницы портала или виджета, до 64 КБ.

const STATUS_BY_CODE: Partial<Record<string, number>> = {
  invalid_input: 400,
  too_many_files: 400,
  file_unavailable: 409,
  transition_refused: 409,
  not_found: 404,
  forbidden: 403,
  rate_limited: 429,
  // Чат не включён организации клиента (решение 0304).
  chat_disabled: 403,
};
const CHAT_BODY_BYTES = 64 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };

type Client = { ctx: Pick<ClientContext, 'actor'>; place: ChatPlace; platform?: 'web' | 'android' | 'ios' };

/** Клиент запроса: токен виджета (место по платформе токена) или сессия портала. */
async function clientOf(request: Request): Promise<Client | { denied: Response }> {
  if (hasBearer(request)) {
    const embed = await embedRequestActor(request);
    if ('denied' in embed) return embed;
    return { ctx: embed, place: embed.platform === 'web' ? 'widget_web' : 'widget_mobile', platform: embed.platform };
  }
  const client = await currentClient();
  if (!client) return { denied: problemResponse(401, 'unauthenticated') };
  return { ctx: client, place: 'portal' };
}

function problem(error: unknown): Response {
  if (!isHdtError(error)) throw error;
  const headers: Record<string, string> = error.retryAfterSec ? { 'Retry-After': String(error.retryAfterSec) } : {};
  return problemResponse(STATUS_BY_CODE[error.code] ?? 400, error.code, headers);
}

async function readJson(request: Request): Promise<{ body: unknown } | { denied: Response }> {
  const text = await readLimited(request, CHAT_BODY_BYTES);
  if (text === null) return { denied: problemResponse(413, 'too_large') };
  try {
    return { body: text.trim() === '' ? {} : JSON.parse(text) };
  } catch {
    return { denied: problemResponse(400, 'invalid_input') };
  }
}

/** GET: чат и сообщения после ?after=; POST: сообщение в чат. */
export async function handleChatMessages(request: Request): Promise<Response> {
  if (request.method === 'POST' && !isSameOriginJson(request, env.HUB_URL)) return problemResponse(403, 'forbidden');
  const client = await clientOf(request);
  if ('denied' in client) return client.denied;
  try {
    if (request.method === 'GET') {
      await requireClientChat(client.ctx);
      const params = new URL(request.url).searchParams;
      const after = params.get('after');
      const state = params.get('state');
      return Response.json(await chatView(client.ctx, { ...(after ? { after } : {}), ...(state ? { state } : {}) }), { headers: NO_STORE });
    }
    const json = await readJson(request);
    if ('denied' in json) return json.denied;
    const sent = await sendChatMessage(client.ctx, json.body, { place: client.place, ...(client.platform ? { platform: client.platform } : {}) });
    // Повтор с ключом клиента (C7): 200 и уже записанное, устройство снимает сообщение с очереди отправки.
    return Response.json({ number: sent.number, created: sent.created, duplicate: sent.duplicate, messageId: sent.messageId }, { status: sent.created ? 201 : 200, headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/**
 * POST: "клиент печатает". Ответ 204: частые сигналы сверх предела молча отбрасываются. Чат не включён организации:
 * 403 chat_disabled (решение 0304).
 */
export async function handleChatTyping(request: Request): Promise<Response> {
  if (!isSameOriginJson(request, env.HUB_URL)) return problemResponse(403, 'forbidden');
  const client = await clientOf(request);
  if ('denied' in client) return client.denied;
  try {
    await requireClientChat(client.ctx);
  } catch (error) {
    return problem(error);
  }
  await chatTyping(client.ctx);
  return new Response(null, { status: 204, headers: NO_STORE });
}
