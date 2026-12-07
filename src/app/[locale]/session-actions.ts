'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { signOutAvailability } from '@/modules/hdt/api/availability';
import { currentStaff, nextRequest, signOut, touchStaffActivity } from '@/modules/hdu/api';

/**
 * Выход сотрудника: сессия завершается, браузер возвращается на страницу входа сотрудников. До завершения сессии
 * сотрудник становится "Не на линии" (план C3, решение 4): чат не назначается тому, кто вышел, его живые чаты
 * распределяются заново. Сбой этого шага выходу не мешает.
 */
export async function signOutStaffAction(): Promise<void> {
  const staff = await currentStaff().catch(() => null);
  if (staff) await signOutAvailability(staff);
  await signOut(await nextRequest());
  redirect(`/${await getLocale()}/staff/login`);
}

/**
 * Действие сотрудника в рабочем месте (план M9, решение 8): отметка активности для срока бездействия 30 минут.
 * Сессию и права проверяет модуль hdu; входа нет: false, страница ведёт на вход при следующем переходе.
 */
export async function staffActivityAction(): Promise<boolean> {
  return touchStaffActivity();
}

/** Выход клиента: сессия завершается, браузер возвращается на страницу входа. */
export async function signOutAction(): Promise<void> {
  await signOut(await nextRequest());
  redirect(`/${await getLocale()}/login`);
}
