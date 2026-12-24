'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { bindCall, callFromTicket, isHdhError, previewCallTarget } from '@/modules/hdh/api/calls';
import { requireStaffActor } from '@/modules/hdu/api';
import { callHref, callLocation, ticketInput } from './journal';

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
  const ticket = ticketInput(String(form.get('ticketNumber') ?? ''));
  try {
    await bindCall(staff, {
      callId: String(form.get('callId') ?? ''),
      notClient,
      ticketNumber: notClient ? null : ticket,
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

/** Предпросмотр не меняет обращение и не отмечает его прочитанным. */
export async function previewTargetAction(input: string) {
  const staff = await requireStaffActor(LINE);
  const number = ticketInput(input);
  return number ? previewCallTarget(staff, number) : null;
}

export async function bindFromListAction(previous: BindState, form: FormData): Promise<BindState> {
  const result = await bindCallAction(previous, form);
  if (!result?.done) return result;
  const locale = await getLocale();
  const params = Object.fromEntries(['q', 'days', 'direction', 'filter', 'page'].map((key) => [key, String(form.get(key) ?? '')]));
  const path = callHref(callLocation(params));
  redirect(`/${locale}${path}${path.includes('?') ? '&' : '?'}done=bound`);
}
