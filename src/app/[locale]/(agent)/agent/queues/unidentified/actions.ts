'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { markVisitorSpam } from '@/modules/hdh/api/visitor-staff';
import { bindTicket, getAgentTicket, isHdtError, markNotClient, markSpam } from '@/modules/hdt/api';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';

// Действия очереди "Неопознанные" (план M4, задача 11): привязать и пригласить, "Это не клиент", "Спам". Права и данные
// проверяет модуль hdt, итог показывается кодом в адресе страницы.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function run(form: FormData, action: (staff: StaffContext, number: number) => Promise<string>): Promise<never> {
  const staff = await requireStaffActor();
  const page = `/${await getLocale()}/agent/queues/unidentified`;
  const number = Number(text(form, 'number'));
  // Страница списка, с которой пришло действие (HDH1, У1): итог и ошибка открываются на ней же.
  const listPage = Number(text(form, 'page'));
  const pageParam = Number.isInteger(listPage) && listPage > 1 && listPage <= 1000 ? `&page=${listPage}` : '';
  let done: string;
  try {
    done = await action(staff, number);
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(`${page}?number=${Number.isInteger(number) ? number : ''}&error=${error.code}${pageParam}#bind`);
  }
  redirect(`${page}?done=${done}${pageParam}`);
}

export async function bindAction(form: FormData): Promise<void> {
  // Посетитель сайта (веха C4): приглашения нет, итог свой.
  const visitor = text(form, 'visitor') === '1';
  await run(form, async (staff, number) => {
    const { invited } = await bindTicket(staff, { number, orgId: text(form, 'orgId') });
    return visitor ? 'boundVisitor' : invited ? 'bound' : 'boundNoInvite';
  });
}

export async function notClientAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => {
    await markNotClient(staff, number);
    return 'notClient';
  });
}

export async function spamAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => {
    const ticket = await getAgentTicket(staff, number);
    await markSpam(staff, number);
    // Посетитель сайта (веха C4, решение 8): новые сессии с его адреса закрыты 30 дней.
    const visitor = ticket ? await markVisitorSpam(staff, ticket.ticketId) : false;
    return visitor ? 'spamVisitor' : 'spam';
  });
}
