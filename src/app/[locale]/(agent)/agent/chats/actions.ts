'use server';

import { revalidatePath } from 'next/cache';
import { LIVE_CHAT_ROLES, setAvailability } from '@/modules/hdt/api/availability';
import { requireStaffActor } from '@/modules/hdu/api';
import { loadInbox } from './load';

// Состояние сотрудника для онлайн-чата (веха C3, CH-38): "На линии", "Отошёл", "Не на линии". Сотрудник задаёт только
// себе (сервис и защитный триггер базы). Вышел на линию: ждущие чаты его линии назначаются сразу.
export async function setAvailabilityAction(form: FormData): Promise<void> {
  await saveAvailability(form.get('status'));
  revalidatePath('/[locale]/agent', 'layout');
}

async function saveAvailability(status: unknown) {
  const staff = await requireStaffActor({ roles: [...LIVE_CHAT_ROLES] });
  await setAvailability(staff, { status });
  return staff;
}

/** В открытом чате смена доступности не должна перезагружать редактор с файлами. */
export async function updateAvailabilityAction(status: string) {
  return loadInbox(await saveAvailability(status));
}

/** Обновляем только список. Переписка и черновик остаются под защитой LiveRefresh. */
export async function refreshInboxAction(stamp: string) {
  return loadInbox(await requireStaffActor({ roles: [...LIVE_CHAT_ROLES] }), stamp);
}
