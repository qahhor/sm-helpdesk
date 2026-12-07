'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { bindCall, callFromTicket, isHdhError, myCallCard } from '@/modules/hdh/api/calls';
import { requireStaffActor } from '@/modules/hdu/api';

// Телефония в рабочем месте (веха C6; ТЗ 19.14 "Карточка входящего звонка", CH-46, CH-47, CH-51; решение 0271).
// Карточка читается от имени сотрудника по сигналу потока событий; разбор и звонок из обращения проверяет модуль hdh.

const LINE = { roles: ['agent_l1', 'agent_l2', 'care', 'admin'] as ('agent_l1' | 'agent_l2' | 'care' | 'admin')[] };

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

/** Звонок на внутреннем номере сотрудника или завершённый и не разобранный. Нет: null. */
export async function callCardAction(): Promise<CallCardView | null> {
  const staff = await requireStaffActor(LINE);
  const card = await myCallCard(staff);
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
