'use server';

import { getLocale } from 'next-intl/server';
import { markFreeAnswer } from '@/modules/hda/api/free-answer';
import { requestMessageTranslation } from '@/modules/hda/api/message-ai';
import { flagAiAnswer, isHdaError } from '@/modules/hda/api/review';
import { requestTicketSummary } from '@/modules/hda/api/summary';
import { requireStaffActor } from '@/modules/hdu/api';
import { redirectAfterTicketAction } from './action-location';
import { ticketAiError } from './ai-errors';
import { text } from './action-run';

// Действия Теза на странице обращения: сводка переписки, перевод сообщения, отметки ответов помощника. Права и
// включение AI проверяет модуль hda, итог показывается кодом в адресе страницы (коды ошибок: ai-errors.ts, HDA2, У7).

/** "Сводка" переписки для сотрудника (веха CMP1-1, часть Б; решение 0350): на языке интерфейса сотрудника. */
export async function summarizeAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await requestTicketSummary(staff, { ticketId: text(form, 'ticketId'), locale });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${ticketAiError(error.code)}`);
  }
  return redirectAfterTicketAction(`${page}?done=summarizing`);
}

/** "Верно" или "Неверно" у свободного ответа Теза в режиме "тень" (решение 0450, HG1-3). */
export async function markFreeAnswerAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    // У "неверно" причина из списка (HDA2, У11); у "верно" поля причины нет.
    const verdict = text(form, 'verdict');
    await markFreeAnswer(staff, { freeAnswerId: text(form, 'freeAnswerId'), verdict, ...(verdict === 'wrong' ? { reason: text(form, 'reason') } : {}) });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${ticketAiError(error.code)}`);
  }
  return redirectAfterTicketAction(`${page}?done=freeMarked`);
}

/** "Перевести" у сообщения клиента (план M5b, задача 9; FR-AG-11): перевод на язык интерфейса сотрудника. */
export async function translateMessageAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await requestMessageTranslation(staff, { messageId: text(form, 'messageId'), locale });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${ticketAiError(error.code)}`);
  }
  return redirectAfterTicketAction(`${page}?done=translating`);
}

/** "Отметить ответ как неверный" у сообщения помощника (план M5b, задача 8; FR-AI-16): причина из списка и комментарий. */
export async function flagAiAnswerAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  const page = `/${await getLocale()}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await flagAiAnswer(staff, { messageId: text(form, 'messageId'), reason: text(form, 'reason'), comment: text(form, 'comment') });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    // Ответ уже отметил другой сотрудник (HDA1, часть Д): страница покажет его отметку и текст "уже отмечен" (HDA2, У7).
    return redirectAfterTicketAction(`${page}?error=${ticketAiError(error.code)}`);
  }
  return redirectAfterTicketAction(`${page}?done=flagged`);
}
