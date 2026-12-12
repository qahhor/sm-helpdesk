'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { bindCall, callFromTicket, isHdhError } from '@/modules/hdh/api/calls';
import { requireStaffActor } from '@/modules/hdu/api';

// Телефония в рабочем месте (веха C6; ТЗ 19.14 "Карточка входящего звонка", CH-46, CH-47, CH-51; решение 0271).
// Карточка читается от имени сотрудника по сигналу потока событий; разбор и звонок из обращения проверяет модуль hdh.

const LINE = { roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] as ('agent_l1' | 'agent_l2' | 'care' | 'admin' | 'sales')[] };

// Карточка звонка читается обычным запросом GET /api/agent/call-card, а не действием сервера (план IMP2, решение 3).
export type { CallCardView } from '@/modules/hdh/api/call-card-http';

export type BindState = { done?: true; error?: string } | null;

/** Разбор звонка после разговора (CH-47): к обращению с итогом или "не клиент". */
export async function bindCallAction(_previous: BindState, form: FormData): Promise<BindState> {
  const staff = await requireStaffActor(LINE);
  const notClient = form.get('notClient') === '1';
  const ticket = String(form.get('ticketNumber') ?? '')
    .trim()
    .replace(/^SUP-/i, '');
  try {
    await bindCall(staff, {
      callId: String(form.get('callId') ?? ''),
      notClient,
      ticketNumber: notClient || ticket === '' ? null : ticket,
      summary: String(form.get('summary') ?? ''),
    });
    return { done: true };
  } catch (error) {
    if (!isHdhError(error)) throw error;
    const t = await getTranslations('agent.calls.card.errors');
    return { error: t.has(error.code) ? t(error.code) : t('invalid_input') };
  }
}

/** "Позвонить" в обращении (CH-51): АТС звонит на внутренний номер сотрудника, затем клиенту. Итог в адресе. */
export async function callFromTicketAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor(LINE);
  const locale = await getLocale();
  const number = String(form.get('number') ?? '');
  let outcome = 'call=started';
  try {
    await callFromTicket(staff, number);
  } catch (error) {
    if (!isHdhError(error)) throw error;
    outcome = `call=${error.code}`;
  }
  redirect(`/${locale}/agent/tickets/SUP-${Number(number) || ''}?${outcome}`);
}

/** Разбор звонка из раздела "Звонки" (проверка C6): к обращению или "не клиент", итог в адресе. */
export async function bindFromListAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor(LINE);
  const locale = await getLocale();
  const notClient = form.get('notClient') === '1';
  const ticket = String(form.get('ticketNumber') ?? '')
    .trim()
    .replace(/^SUP-/i, '');
  let outcome = 'done=bound';
  try {
    await bindCall(staff, { callId: String(form.get('callId') ?? ''), notClient, ticketNumber: notClient || ticket === '' ? null : ticket });
  } catch (error) {
    if (!isHdhError(error)) throw error;
    outcome = `error=${error.code}`;
  }
  redirect(`/${locale}/agent/calls?filter=unbound&${outcome}`);
}
