'use server';

import { revalidatePath } from 'next/cache';
import { LIVE_CHAT_ROLES, setAvailability } from '@/modules/hdt/api/availability';
import { requireStaffActor } from '@/modules/hdu/api';
import { z } from 'zod';
import { rateKey,consumeRateLimit } from '@/modules/hdc/api';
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
export async function refreshInboxAction(stamp: string, query = '') {
  const staff = await requireStaffActor({roles:[...LIVE_CHAT_ROLES]});
  const q = z.string().trim().max(100).parse(query);
  if (!(await consumeRateLimit(rateKey('chats-lookup',staff.actor.userId),{limit:120,windowSec:60})).allowed) throw new Error('rate_limited');
  return loadInbox(staff,z.string().max(512).parse(stamp),q);
}
