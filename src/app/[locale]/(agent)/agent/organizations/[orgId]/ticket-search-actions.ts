'use server';

import { getDates } from '@/i18n/dates';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { searchTicketHistory } from '@/modules/hdt/api/history';
import { requireStaffActor } from '@/modules/hdu/api';
import { ticketRow } from './ticket-filter';

/** Схема запроса и проверка карточки общие для первой и следующих порций. */
export async function ticketSearchAction(input: unknown) {
  const staff = await requireStaffActor();
  const limit = await consumeRateLimit(rateKey('ticket-history', staff.actor.userId), { limit: 120, windowSec: 60 });
  if (!limit.allowed) return { error: 'rate' as const };
  const [{ rows, next }, dates] = await Promise.all([searchTicketHistory(staff, input), getDates()]);
  return { rows: rows.map(row => ticketRow(row, dates)), next };
}
