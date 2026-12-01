'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { HdkError } from '@/modules/hdk/api/errors';
import { bindRegulation } from '@/modules/hdk/api/regulations';
import { requireStaffActor } from '@/modules/hdu/api';

// Привязка регламента к модулю и типу обращения (веха K4, поток Г, задача 11; KB-54). Права (уровень 4 в пространстве
// регламента) и данные проверяет модуль знаний, итог показывается кодом в адресе. Памятки с вехи K4 только читаются:
// они переносятся в регламенты (решение 0237).

export async function bindRegulationAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = `/${await getLocale()}/agent/playbooks`;
  const moduleId = String(form.get('moduleId') ?? '').trim();
  try {
    await bindRegulation(staff, { number: Number(String(form.get('number') ?? '').trim()), moduleId: moduleId || null, type: String(form.get('type') ?? '') });
  } catch (error) {
    if (!(error instanceof HdkError)) throw error;
    redirect(`${page}?error=${error.code === 'forbidden' || error.code === 'not_found' ? error.code : 'invalid_input'}`);
  }
  redirect(`${page}?done=bound`);
}
