import 'server-only';
import * as z from 'zod';
import { env } from '@/env';
import { isSameOriginJson, problemResponse, readLimited } from '@/modules/hdc/api';
import { markTicketNoticesRead, unreadCount } from '@/modules/hdn/api/notifications';
import type { StaffContext } from '@/modules/hdu/api';
import { isHdtError } from '../error';
import { numberInput } from '../input';
import { listPresence, syncPresence } from './agent-messages';
import { markTicketRead } from './agent-ticket-view';

// Модуль hdt, слой api: служебные запросы страницы обращения и оболочки рабочего места (план IMP2, решение 3):
// присутствие (POST /api/agent/presence - своя отметка и список коллег, GET - только список), отметка просмотра
// (POST /api/agent/seen) и число непрочитанных уведомлений (GET /api/agent/unread). Раньше это были действия сервера,
// а Next выполняет действия одного клиента по одному: отметка присутствия задерживала "Взять себе".
// Каждая точка входа: сотрудник из проверенной сессии (обработчик передаёт currentStaff), запрос со своей страницы
// (POST: JSON с Origin портала; GET: Fetch Metadata не с чужого сайта), тело по схеме Zod, права проверяют модуль и база.

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const BODY_BYTES = 1024;
const STATUS_BY_CODE: Partial<Record<string, number>> = { invalid_input: 400, not_found: 404, forbidden: 403 };

const seenInput = z.object({ ticketId: z.uuid() });

/** GET со своей страницы: браузер без Fetch Metadata пропускается, чужой сайт нет. Ответ GET чужой сайт и так не прочтёт. */
function isOwnRead(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  return site === null || site === 'same-origin';
}

function problem(error: unknown): Response {
  if (!isHdtError(error)) throw error;
  return problemResponse(STATUS_BY_CODE[error.code] ?? 400, error.code);
}

/** Тело POST: JSON со своей страницы не длиннее килобайта. Иначе готовый ответ с отказом. */
async function readBody(request: Request): Promise<{ body: unknown } | { denied: Response }> {
  if (!isSameOriginJson(request, env.HUB_URL)) return { denied: problemResponse(403, 'forbidden') };
  const text = await readLimited(request, BODY_BYTES);
  if (text === null) return { denied: problemResponse(413, 'too_large') };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { denied: problemResponse(400, 'invalid_input') };
  }
}

/** POST: отметка "открыл" или "печатает" и список коллег; GET ?number=: список коллег без своей отметки. */
export async function staffPresenceResponse(ctx: StaffContext | null, request: Request): Promise<Response> {
  if (request.method === 'GET') {
    if (!isOwnRead(request)) return problemResponse(403, 'forbidden');
    if (!ctx) return problemResponse(401, 'unauthenticated');
    const number = numberInput.safeParse(new URL(request.url).searchParams.get('number'));
    if (!number.success) return problemResponse(400, 'invalid_input');
    try {
      return Response.json(await listPresence(ctx, number.data), { headers: NO_STORE });
    } catch (error) {
      return problem(error);
    }
  }
  const read = await readBody(request);
  if ('denied' in read) return read.denied;
  if (!ctx) return problemResponse(401, 'unauthenticated');
  try {
    return Response.json(await syncPresence(ctx, read.body), { headers: NO_STORE });
  } catch (error) {
    return problem(error);
  }
}

/**
 * POST: отметка "просмотрено" (UX-A-15). Ставит страница в браузере после показа, а не чтение страницы на сервере
 * (аудит 23.11.2026, находка A5): предзагрузка ссылки и запрос с чужой страницы обращение прочитанным не делают.
 */
export async function staffSeenResponse(ctx: StaffContext | null, request: Request): Promise<Response> {
  const read = await readBody(request);
  if ('denied' in read) return read.denied;
  if (!ctx) return problemResponse(401, 'unauthenticated');
  const input = seenInput.safeParse(read.body);
  if (!input.success) return problemResponse(400, 'invalid_input');
  try {
    await markTicketRead(ctx, input.data.ticketId);
    // Открытое обращение снимает отметку "новое" со своих уведомлений о нём (план HDN1, часть Б). Свои строки и
    // обращение, видимое сотруднику, проверяют политики: отметка выше уже прошла под тем же актором.
    await markTicketNoticesRead(ctx.actor, input.data.ticketId);
  } catch (error) {
    return problem(error);
  }
  return new Response(null, { status: 204, headers: NO_STORE });
}

const activityInput = z.object({}).strict();

/**
 * POST: действие человека в рабочем месте (план M9, решение 8): отметка активности сессии запроса. touch - отметка
 * модуля пользователей (touchStaffActivity), она сама проверяет сессию сотрудника. Ответ { alive }: сессия ещё
 * действует; иначе страница перезагружается и ведёт на вход. Тело пустой объект.
 */
export async function staffActivityResponse(request: Request, touch: () => Promise<boolean>): Promise<Response> {
  const read = await readBody(request);
  if ('denied' in read) return read.denied;
  if (!activityInput.safeParse(read.body).success) return problemResponse(400, 'invalid_input');
  return Response.json({ alive: await touch() }, { headers: NO_STORE });
}

/** GET: число непрочитанных уведомлений сотрудника для колокольчика после перехода между страницами (решение 5 M4). */
export async function staffUnreadResponse(ctx: StaffContext | null, request: Request): Promise<Response> {
  if (!isOwnRead(request)) return problemResponse(403, 'forbidden');
  if (!ctx) return problemResponse(401, 'unauthenticated');
  return Response.json({ count: await unreadCount(ctx.actor) }, { headers: NO_STORE });
}
