import 'server-only';
import { randomBytes } from 'node:crypto';
import { getLocale, getTranslations } from 'next-intl/server';
import { LOCALES, type Locale } from '@/i18n/locales';
import { isHdkError } from '@/modules/hdk/api/errors';
import { createSolutionFromTicket } from '@/modules/hdk/api/from-ticket';
import { isHdtError } from '@/modules/hdt/api';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { isHdwError } from '@/modules/hdw/api';
import { redirectAfterTicketAction, type TicketActionNotice, ticketActionNotice } from './action-location';

// Общие части действий сотрудника на странице обращения (план M3, задача 7; разбиение по темам: план HDT1, К10).
// Сами действия лежат в файлах *-actions.ts с 'use server'; этот модуль не действие сервера и наружу не виден.

export const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/**
 * after: что сделать после удачного действия; вернёт адрес, куда перейти вместо страницы обращения.
 * Форма с полем early=1 (кнопка в браузере, TicketActionForm; план IMP2, решение 4) получает итог ответом действия:
 * ответ не несёт перерисованную страницу и приходит сразу после записи, итог виден до перечитывания страницы, cookie
 * итога пишет и страницу перечитывает браузер. Без early (форма до загрузки скриптов) итог уходит в cookie, страница
 * перечитывается в том же ответе, как раньше (решение 0321).
 */
export async function run(
  form: FormData,
  action: (staff: StaffContext, number: number) => Promise<void>,
  done: string,
  after?: (staff: StaffContext, number: number) => Promise<string>,
): Promise<TicketActionNotice | null> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  const page = `/${await getLocale()}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  const early = text(form, 'early') === '1';
  const finish = async (target: string, holder?: string): Promise<TicketActionNotice | null> => {
    if (!early) {
      await redirectAfterTicketAction(target);
      return null;
    }
    const notice = await ticketActionNotice(target);
    return holder ? { ...notice, holder } : notice;
  };
  try {
    await action(staff, number);
  } catch (error) {
    // Отказ передачи в разработку (модуль hdw): тот же показ кодом в адресе страницы.
    if (isHdwError(error)) return finish(`${page}?error=${error.code}`);
    if (!isHdtError(error)) throw error;
    // Обращение изменили другие, пока страница была открыта (FR-AG-12): в адресе только числа сводки, страница
    // после перехода уже свежая, действие можно повторить.
    if (error.code === 'changed' && error.changed)
      return finish(`${page}?error=changed&ch=${error.changed.newMessages}.${error.changed.statusChanged ? 1 : 0}.${error.changed.assigneeChanged ? 1 : 0}`);
    // Кто взял обращение: имя только в ответе кнопке (до перечитывания), в адрес и cookie оно не попадает; страница
    // после перечитывания покажет его сама из текущего исполнителя.
    return finish(`${page}?error=${error.code}`, error.code === 'already_taken' ? error.holderName : undefined);
  }
  return finish(after ? await after(staff, number) : `${page}?done=${done}`);
}

/** Подписи трёх блоков формы решения на каждом языке (UX-W-01): решение получает язык обращения. */
async function templateLabels(): Promise<Record<Locale, { what: string; why: string; do: string }>> {
  const entries = await Promise.all(
    LOCALES.map(async (locale) => {
      const t = await getTranslations({ locale, namespace: 'agent.solutions.template' });
      return [locale, { what: t('what'), why: t('why'), do: t('do') }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<Locale, { what: string; why: string; do: string }>;
}

const newBlockId = () => randomBytes(12).toString('base64url');

/**
 * Решение из обращения (план M5, задача 7; UX-W-09, S5): статья с источником, черновик от модели готовит фоновый
 * процесс. Итог: страница решения; отказ модуля решений: страница обращения с кодом.
 */
export async function solutionFromTicket(staff: StaffContext, number: number): Promise<string> {
  const locale = await getLocale();
  try {
    const labels = await templateLabels();
    const result = await createSolutionFromTicket(staff, { number }, (lang) => labels[lang], newBlockId);
    return `/${locale}/agent/solutions/${result.number}${result.created ? '?done=from_ticket' : ''}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return `/${locale}/agent/tickets/SUP-${number}?error=solution_${error.code}`;
  }
}
