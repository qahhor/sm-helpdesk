import 'server-only';
import { problemResponse } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { isHdhError } from '../error';
import { myCallCard } from './calls';

// Модуль hdh, слой api: карточка звонка сотрудника обычным запросом GET /api/agent/call-card (план IMP2, решение 3).
// Раньше это было действие сервера при открытии каждой страницы рабочего места, а Next выполняет действия одного
// клиента по одному: чтение карточки задерживало действия сотрудника. Сотрудник из проверенной сессии (обработчик
// передаёт currentStaff), запрос со своей страницы, только сотрудник линии (проверяет myCallCard), ответ без кеша.

/** Карточка звонка для браузера: даты строками, без идентификаторов клиента и организации из подсказки. */
export type CallCardView = {
  callId: string;
  status: 'ringing' | 'answered' | 'missed' | 'ended';
  direction: 'in' | 'out';
  number: string | null;
  startedOn: string;
  answeredOn: string | null;
  durationS: number | null;
  hint: { name: string; orgName: string } | null;
  tickets: { number: number; title: string }[];
  ticketNumber: number | null;
  outcome: 'ticket' | 'not_client' | null;
  needsSummary: boolean;
};

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

/** Звонок на внутреннем номере сотрудника или завершённый и не разобранный. Нет: null. */
export async function myCallCardView(ctx: StaffContext): Promise<CallCardView | null> {
  const card = await myCallCard(ctx);
  if (!card) return null;
  return {
    callId: card.callId,
    status: card.status,
    direction: card.direction,
    number: card.number,
    startedOn: card.startedOn.toISOString(),
    answeredOn: card.answeredOn?.toISOString() ?? null,
    durationS: card.durationS,
    hint: card.hint ? { name: card.hint.name, orgName: card.hint.orgName } : null,
    tickets: card.tickets.map((t) => ({ number: t.number, title: t.title })),
    ticketNumber: card.ticketNumber,
    outcome: card.outcome,
    needsSummary: card.needsSummary,
  };
}

/** GET со своей страницы: браузер без Fetch Metadata пропускается, чужой сайт нет. */
export async function callCardResponse(ctx: StaffContext | null, request: Request): Promise<Response> {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return problemResponse(403, 'forbidden');
  if (!ctx) return problemResponse(401, 'unauthenticated');
  try {
    return Response.json(await myCallCardView(ctx), { headers: NO_STORE });
  } catch (error) {
    if (isHdhError(error) && error.code === 'forbidden') return problemResponse(403, 'forbidden');
    throw error;
  }
}
