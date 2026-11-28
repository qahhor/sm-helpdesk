'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { retryOutbox } from '@/modules/hdn/api/mail-queue';
import { isHdnError } from '@/modules/hdn/api/mail-settings';
import { requireStaffActor } from '@/modules/hdu/api';

// "Отправить снова" на экране очереди писем (план W9, задача 1b; решение 0186). Права, свежий вход и список строк
// проверяет модуль hdn, итог показывается кодом и числами в адресе страницы.

export async function retryAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/mail/queue?tab=failed`;
  // Флажок строки есть в узком и в широком виде таблицы: повторы убираются до проверки числа.
  const ids = [...new Set(form.getAll('ids').map(String))].slice(0, 100);
  let retried: number;
  try {
    retried = (await retryOutbox(staff, { ids })).retried;
  } catch (error) {
    if (!isHdnError(error)) throw error;
    redirect(`${page}&error=${error.code}`);
  }
  // Сколько выбрано и сколько вернулось в очередь: при нуле (двойное нажатие, устаревшая вкладка) страница пишет
  // нейтральный итог, а не успех.
  redirect(`${page}&done=retried&count=${retried}&of=${ids.length}`);
}
