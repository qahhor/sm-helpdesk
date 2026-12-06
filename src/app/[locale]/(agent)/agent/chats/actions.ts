'use server';

import { revalidatePath } from 'next/cache';
import { setAvailability } from '@/modules/hdt/api/availability';
import { requireStaffActor } from '@/modules/hdu/api';

// Состояние сотрудника для онлайн-чата (веха C3, CH-38): "На линии", "Отошёл", "Не на линии". Сотрудник задаёт только
// себе (сервис и защитный триггер базы). Вышел на линию: ждущие чаты его линии назначаются сразу.
export async function setAvailabilityAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await setAvailability(staff, { status: form.get('status') });
  revalidatePath('/[locale]/agent', 'layout');
}
