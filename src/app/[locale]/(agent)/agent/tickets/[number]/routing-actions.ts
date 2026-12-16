'use server';

import { mergeTicket, parseNumber, returnToL1, transferSales, transferToL2 } from '@/modules/hdt/api';
import { run, text } from './action-run';
import type { TicketActionNotice } from './action-location';

// Действия окон возвращают коды итога, когда форма в браузере прислала early=1 (HDT2, И13): отказ показывается в окне.

// --- Передача между линиями (план M3, задача 9) ---

export async function transferAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(
    form,
    (staff, number) =>
      transferToL2(staff, {
        number,
        reason: text(form, 'reason'),
        checked: String(form.get('checked') ?? ''),
        needed: String(form.get('needed') ?? ''),
        checklist: form.getAll('checklist').map(String),
      }),
    'transferred',
  );
}

export async function returnAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(form, (staff, number) => returnToL1(staff, { number, explanation: String(form.get('explanation') ?? '') }), 'returned');
}

/** Передать в продажи или вернуть поддержке с пояснением (EXT1-5, решение 0348). */
export async function salesTransferAction(form: FormData): Promise<TicketActionNotice | null> {
  const to = text(form, 'to');
  return run(form, (staff, number) => transferSales(staff, { number, to, explanation: String(form.get('explanation') ?? '') }), to === 'sales' ? 'toSales' : 'fromSales');
}

// --- Объединение дублей (план M3, задача 11) ---

/** Номер основного из "SUP-1042" или "1042". Непонятный номер сервис отклонит как invalid_input. */
export async function mergeAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(form, async (staff, number) => void (await mergeTicket(staff, { number, intoNumber: parseNumber(text(form, 'into')) ?? 'invalid' })), 'merged');
}
