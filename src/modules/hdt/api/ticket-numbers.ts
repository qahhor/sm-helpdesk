import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { ticketNumbersTx } from '../core/automation';
import { HdtError } from '../error';

// Модуль hdt, слой api: номера обращений по идентификаторам для страниц рабочего места, которым нужна ссылка на
// обращение из строки другого модуля (план W9, задача 1: очередь писем hdn знает только ticket_id, а модулю hdn
// слои не дают читать обращения). Под актором сотрудника: что ему не видно по RLS, номера не получит.

const ids = z.array(z.uuid()).max(500);

export async function ticketNumbersForStaff(ctx: StaffContext, ticketIds: readonly string[]): Promise<Map<string, number>> {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
  const parsed = ids.safeParse(ticketIds);
  if (!parsed.success) throw new HdtError('invalid_input');
  if (parsed.data.length === 0) return new Map();
  return withActor(ctx.actor, (tx) => ticketNumbersTx(tx, parsed.data));
}
