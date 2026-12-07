import * as z from 'zod';
import { openEventStream, problemResponse } from '@/modules/hdc/api';
import { hasVisitorToken, visitorRequestActor } from '@/modules/hdh/api/visitor-http';
import { touchAvailability } from '@/modules/hdt/api/availability';
import { liveChangedSince, liveTicketId, liveTicketVisible } from '@/modules/hdt/api/live';
import { currentClient, currentStaff } from '@/modules/hdu/api';
import { embedRequestActor, hasBearer } from '@/modules/hdu/api/embed';
import { replyRole } from '@/modules/hdu/api/recipients';

// Поток событий рабочего места и страницы обращения клиента (ТЗ 19.9, 19.15, 19.16; веха C0, план C0, решение 18).
// Сессия сотрудника или клиента, токен виджета (C3), токен посетителя сайта после передачи сотруднику (C4). Подписка на одно обращение,
// которое видно актору (проверка базой, C-I1), или у сотрудника на новые обращения очереди. В поток идут только
// сигналы без содержимого: страница перечитывает свои данные сама.
export const dynamic = 'force-dynamic';

const query = z.union([
  z.object({ topic: z.literal('ticket'), ticket: z.string().trim().min(1).max(20), since: z.iso.datetime({ offset: true }).optional() }).strict(),
  // Проверка запасного опроса (аудит 06.12.2026, П1; решение 0280): без потока, один ответ "изменилось после since".
  z.object({ topic: z.literal('ticket'), ticket: z.string().trim().min(1).max(20), since: z.iso.datetime({ offset: true }), check: z.literal('1') }).strict(),
  z.object({ topic: z.literal('queue') }).strict(),
]);

export async function GET(request: Request): Promise<Response> {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return problemResponse(400, 'invalid_input');
  // Виджет (веха C3, долг C0): токен виджета только в заголовке Authorization, поток читается через fetch; в адресе
  // токен не принимается (схема запроса строгая). При заголовке сессия портала не читается.
  let staff: Awaited<ReturnType<typeof currentStaff>> = null;
  let client: { actor: NonNullable<Awaited<ReturnType<typeof currentClient>>>['actor'] } | null = null;
  if (hasVisitorToken(request)) {
    // Посетитель сайта (веха C4, C-T14): гость служебной организации, только своё обращение. До передачи потока нет.
    const visitor = await visitorRequestActor(request);
    if (!visitor) return problemResponse(401, 'unauthenticated');
    client = { actor: visitor };
  } else if (hasBearer(request)) {
    const embed = await embedRequestActor(request);
    if ('denied' in embed) return embed.denied;
    client = embed;
  } else {
    staff = await currentStaff();
    client = staff ? null : await currentClient();
  }
  const actor = staff?.actor ?? client?.actor ?? null;
  if (!actor) return problemResponse(401, 'unauthenticated');
  const resumed = request.headers.has('last-event-id');
  if (parsed.data.topic === 'queue') {
    if (!staff) return problemResponse(404, 'not_found');
    // Перепроверка раз в минуту отмечает открытое рабочее место: сотрудник на линии остаётся на линии (C3, решение 4).
    return openEventStream({ signal: request.signal, userId: staff.actor.userId, staff: true, ticketId: null, queue: true, resumed, recheck: async () => (await touchAvailability(staff), true) });
  }
  const ticketId = await liveTicketId(actor, parsed.data.ticket);
  if (!ticketId) return problemResponse(404, 'not_found');
  if ('check' in parsed.data) {
    // Время берётся до запроса: изменение во время проверки попадёт в следующую.
    const at = new Date().toISOString();
    const changed = await liveChangedSince(actor, ticketId, new Date(parsed.data.since));
    return Response.json({ changed, at }, { headers: { 'cache-control': 'no-store' } });
  }
  // Раз в минуту: обращение всё ещё видно, у клиента членство в организации ещё действует.
  const recheck = async () => {
    if (staff) await touchAvailability(staff);
    return (await liveTicketVisible(actor, ticketId)) && (actor.type !== 'client' || (await replyRole(actor.userId, actor.orgId)) !== null);
  };
  // Изменение между показом страницы и открытием потока: первым сигналом идёт "changed" (проверка C0).
  const since = parsed.data.since ? new Date(parsed.data.since) : null;
  const initial = since && (await liveChangedSince(actor, ticketId, since)) ? ('changed' as const) : null;
  return openEventStream({ signal: request.signal, userId: actor.userId, staff: actor.type === 'staff', ticketId, queue: false, resumed, recheck, initial });
}
