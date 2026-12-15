'use server';

import * as z from 'zod';
import { assignTicket, isHdtError, setPriority, setTicketModule, setTicketType } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';

// Сохранение одного поля обращения без кнопки "Применить" (план U1, решение 5; решение 0300): исполнитель, тип,
// модуль, приоритет с причиной. Те же действия модуля обращений, что у обычных форм (assignAction и другие в
// status-actions.ts и property-actions.ts): права, переходы, версия страницы (FR-AG-12), событие и аудит в одной транзакции проверяет и пишет
// модуль. Отказ возвращается кодом: поле показывает причину и возвращает прежнее значение. Обычные формы остаются
// для страницы без скриптов.

const base = { number: z.number().int().positive(), seen: z.string().max(64).optional() };
const FIELD_INPUT = z.discriminatedUnion('field', [
  z.object({ field: z.literal('assignee'), ...base, value: z.string().max(64) }),
  z.object({ field: z.literal('type'), ...base, value: z.string().max(32) }),
  z.object({ field: z.literal('module'), ...base, value: z.string().max(64) }),
  z.object({ field: z.literal('priority'), ...base, value: z.string().max(8), reason: z.string().max(500) }),
]);

export type TicketFieldInput = z.input<typeof FIELD_INPUT>;
export type TicketFieldResult = { ok: true } | { ok: false; code: string };

export async function saveTicketFieldAction(input: TicketFieldInput): Promise<TicketFieldResult> {
  const staff = await requireStaffActor();
  const parsed = FIELD_INPUT.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  const data = parsed.data;
  const seenVersion = data.seen || undefined;
  try {
    if (data.field === 'assignee') await assignTicket(staff, { number: data.number, assigneeId: data.value || null, seenVersion });
    else if (data.field === 'type') await setTicketType(staff, { number: data.number, type: data.value, seenVersion });
    else if (data.field === 'module') await setTicketModule(staff, { number: data.number, moduleId: data.value || null, seenVersion });
    else await setPriority(staff, { number: data.number, priority: data.value, reason: data.reason.trim(), seenVersion });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { ok: false, code: error.code };
  }
  return { ok: true };
}
