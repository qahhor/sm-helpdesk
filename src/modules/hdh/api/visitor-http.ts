import 'server-only';
import { env } from '@/env';
import { clientIp, ipBucket, ipRateKey, isSameOriginJson, problemResponse, readLimited, readLimitedBytes } from '@/modules/hdc/api';
import { visitorIpHash } from '../core/visitor';
import { isHdhError } from '../error';
import { VISITOR_VOICE_MAX_BYTES } from '../pref';
import { visitorHandoff, visitorMessage, visitorRate, visitorStreamActor, visitorTyping, visitorView, visitorVoice, visitorWidget, startVisitorSession } from './visitor';

// Модуль hdh, слой api: точки входа чата на сайте (веха C4; ТЗ 19.16: POST /api/chat/visitor-session, сообщения,
// "печатает" и поток по токену посетителя; план C4, решение 2). Токен посетителя только в заголовке
// "Authorization: Visitor <токен>": в адрес и журналы прокси он не попадает, куки нет. Сессию портала эти обработчики
// не читают. Тела JSON со своей страницы (чат на сайте открыт с адреса портала в рамке), до 8 КБ.

const SCHEME = 'visitor ';
const BODY_BYTES = 8 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };

const STATUS_BY_CODE: Partial<Record<string, number>> = {
  invalid_input: 400,
  bot_check: 400,
  not_found: 404,
  session_closed: 409,
  turns_full: 409,
  site_chat_off: 403,
  visitor_blocked: 403,
  rate_limited: 429,
  too_large: 413,
};

/** Запрос несёт токен посетителя. Тогда сессия портала и токен виджета не читаются. */
export function hasVisitorToken(request: Request): boolean {
  return (request.headers.get('authorization') ?? '').toLowerCase().startsWith(SCHEME);
}

function tokenOf(request: Request): string {
  return (request.headers.get('authorization') ?? '').slice(SCHEME.length).trim();
}

function problem(error: unknown): Response {
  if (!isHdhError(error)) throw error;
  return problemResponse(STATUS_BY_CODE[error.code] ?? 400, error.code, NO_STORE);
}

async function readJson(request: Request): Promise<{ body: unknown } | { denied: Response }> {
  if (!isSameOriginJson(request, env.HUB_URL)) return { denied: problemResponse(403, 'forbidden') };
  const text = await readLimited(request, BODY_BYTES);
  if (text === null) return { denied: problemResponse(413, 'too_large') };
  try {
    return { body: text.trim() === '' ? {} : JSON.parse(text) };
  } catch {
    return { denied: problemResponse(400, 'invalid_input') };
  }
}

/** POST /api/chat/visitor-session: имя, телефон, язык, страница, токен проверки "не робот". Ответ: { token }. */
export async function handleVisitorSession(request: Request): Promise<Response> {
  const json = await readJson(request);
  if ('denied' in json) return json.denied;
  const ip = clientIp(request.headers);
  try {
    const { token } = await startVisitorSession(json.body, { ip, ipHash: ip ? visitorIpHash(ipBucket(ip)) : null, rateKey: ipRateKey('visitor-session:ip', request.headers) });
    return Response.json({ token }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/** GET /api/chat/visitor-widget?key=...: назначение чата сайта для приветствия (план EXT1-3). Ответ: { purpose }. */
export async function handleVisitorWidget(request: Request): Promise<Response> {
  try {
    return Response.json(await visitorWidget({ key: new URL(request.url).searchParams.get('key') }), { headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/** GET и POST /api/chat/messages с токеном посетителя: состояние чата и сообщение. */
export async function handleVisitorMessages(request: Request): Promise<Response> {
  const token = tokenOf(request);
  try {
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      const after = params.get('after');
      const state = params.get('state');
      return Response.json(await visitorView(token, { ...(after ? { after } : {}), ...(state ? { state } : {}) }), { headers: NO_STORE });
    }
    const json = await readJson(request);
    if ('denied' in json) return json.denied;
    // Предел вопросов к ответу справки общий с поиском на сайте: тот же ключ адреса (K4).
    const sent = await visitorMessage(token, json.body, { rateKey: ipRateKey('kb-answer:ip', request.headers) });
    return Response.json(sent, { headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/** POST /api/chat/typing с токеном посетителя. Ответ всегда 204. */
export async function handleVisitorTyping(request: Request): Promise<Response> {
  if (!isSameOriginJson(request, env.HUB_URL)) return problemResponse(403, 'forbidden');
  await visitorTyping(tokenOf(request));
  return new Response(null, { status: 204, headers: NO_STORE });
}

/** POST /api/chat/visitor-handoff: "Нужен сотрудник". Ответ: { number }. */
export async function handleVisitorHandoff(request: Request): Promise<Response> {
  if (!hasVisitorToken(request)) return problemResponse(401, 'unauthenticated');
  const json = await readJson(request);
  if ('denied' in json) return json.denied;
  try {
    return Response.json(await visitorHandoff(tokenOf(request)), { headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/** POST /api/chat/visitor-rate: { answerId, helped } под ответом чат-бота. Ответ 204. */
export async function handleVisitorRate(request: Request): Promise<Response> {
  if (!hasVisitorToken(request)) return problemResponse(401, 'unauthenticated');
  const json = await readJson(request);
  if ('denied' in json) return json.denied;
  try {
    await visitorRate(tokenOf(request), json.body);
    return new Response(null, { status: 204, headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/**
 * POST /api/chat/visitor-voice: тело - запись голоса, тип в Content-Type (audio/webm, audio/ogg, audio/mp4). Только со
 * своей страницы (Origin портала и Sec-Fetch-Site same-origin): тип звука не JSON, поэтому происхождение проверяется
 * без него. Ответ 204 (VC1-4, решение 0444).
 */
export async function handleVisitorVoice(request: Request): Promise<Response> {
  if (!hasVisitorToken(request)) return problemResponse(401, 'unauthenticated');
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== env.HUB_URL || (site !== null && site !== 'same-origin')) return problemResponse(403, 'forbidden');
  const mime = request.headers.get('content-type') ?? '';
  if (!mime.toLowerCase().startsWith('audio/')) return problemResponse(400, 'invalid_input');
  const data = await readLimitedBytes(request, VISITOR_VOICE_MAX_BYTES);
  if (data === null) return problemResponse(413, 'too_large');
  try {
    await visitorVoice(tokenOf(request), { mime, data });
    return new Response(null, { status: 204, headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/** Актор потока событий по токену посетителя (после передачи) или null. */
export function visitorRequestActor(request: Request) {
  return visitorStreamActor(tokenOf(request));
}
