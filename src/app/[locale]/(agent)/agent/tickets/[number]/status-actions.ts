'use server';

import { loadSlaConfig } from '@/modules/hdr/api';
import { assignTicket, closeOnRequest, inviteSender, setStatus, type SnoozePreset, snoozeTarget, snoozeTicket, takeTicket, zonedToDate } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { redirectAfterTicketAction, type TicketActionNotice } from './action-location';
import { run, solutionFromTicket, text } from './action-run';

// Действия шапки обращения (план M3, задача 7): взять, назначить, статус, отложить, закрыть по просьбе, пригласить
// отправителя, решение из обращения. Права, переходы и данные проверяет модуль hdt, итог показывается кодом.

/** Кнопка "Создать решение" на странице решённого или закрытого обращения. */
export async function createSolutionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  return redirectAfterTicketAction(await solutionFromTicket(staff, Number.isInteger(number) ? number : 0));
}

/** "Взять себе". Итог ответом действия для кнопки в браузере (план IMP2, решение 4), иначе cookie и перечитывание. */
export async function takeAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(form, (staff, number) => takeTicket(staff, number), 'taken');
}

export async function assignAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => assignTicket(staff, { number, assigneeId: text(form, 'assigneeId') || null, seenVersion: text(form, 'seen') || undefined }), 'assigned');
}

/** Закрыть по просьбе клиента (решение 0317): разрешённые переходы до "Закрыто" с итогом "Вопрос снят клиентом". */
export async function closeOnRequestAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => closeOnRequest(staff, { number, seenVersion: text(form, 'seen') || undefined }), 'closed_on_request');
}

/** Смена статуса. Итог ответом действия для кнопки в браузере (план IMP2, решение 4), иначе cookie и перечитывание. */
export async function statusAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(
    form,
    (staff, number) =>
      setStatus(staff, {
        number,
        to: text(form, 'to'),
        resolution: text(form, 'resolution') || undefined,
        version: text(form, 'version') || undefined,
        seenVersion: text(form, 'seen') || undefined,
      }),
    'status',
    // "Опубликовать как решение" в окне закрытия (S5): после решения или закрытия сразу черновик решения.
    form.get('publishSolution') === 'on' && ['resolved', 'closed'].includes(text(form, 'to')) ? solutionFromTicket : undefined,
  );
}

/** Отложить: быстрые варианты считаются в часовом поясе поддержки, своя дата вводится в нём же (UX-A-11). */
export async function snoozeAction(form: FormData): Promise<void> {
  await run(
    form,
    async (staff, number) => {
      const preset = text(form, 'preset');
      const seenVersion = text(form, 'seen') || undefined;
      if (preset === 'clear') return snoozeTicket(staff, { number, until: null, seenVersion });
      const { timeZone } = (await loadSlaConfig(staff.actor)).calendar;
      let until: Date | null = null;
      try {
        until = ['hour', 'tomorrow', 'monday'].includes(preset) ? snoozeTarget(preset as SnoozePreset, new Date(), timeZone) : zonedToDate(text(form, 'until'), timeZone);
      } catch {
        until = null;
      }
      await snoozeTicket(staff, { number, until: until ? until.toISOString() : 'invalid', seenVersion });
    },
    'snoozed',
  );
}

/** "Пригласить отправителя" (решения 13 и 15 вехи M4): приглашение гостю на адрес из письма в организацию обращения. */
export async function inviteSenderAction(form: FormData): Promise<void> {
  await run(
    form,
    async (staff, number) => {
      await inviteSender(staff, number);
    },
    'invited',
  );
}
