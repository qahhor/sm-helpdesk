'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdcError, setFunction } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { FUNCTIONS } from '@/settings-registry';
import { FUNCTIONS_PATH } from './view';

/** Меняет функцию портала. Права, свежий вход, подтверждение и место правки проверяет ядро, итог в адресе страницы. */
export async function setFunctionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}${FUNCTIONS_PATH}`;
  const key = String(form.get('key') ?? '');
  const def = FUNCTIONS.find((item) => item.key === key);
  if (!def) redirect(`${page}?error=invalid_input`);
  const raw = form.get('value');
  const value = def.kind === 'switch' ? { on: true, off: false }[String(raw)] : raw;
  let query = `done=${key}`;
  try {
    await setFunction(staff, def, { value, confirmed: form.get('confirmed') === '1' });
  } catch (error) {
    if (!isHdcError(error)) throw error;
    query = `error=${error.code}`;
  }
  revalidatePath(page);
  redirect(`${page}?${query}`);
}
