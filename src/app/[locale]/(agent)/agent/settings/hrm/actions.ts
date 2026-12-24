'use server';

import { criteria, hrmHref } from './directory';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { checkHrmConnection, isHduError, linkStaffHrm, requireStaffActor, setHrmKpiExport, unlinkStaffHrm } from '@/modules/hdu/api';

// Действия экрана "Настройки > Verifix" (план INT1, шаг INT1-6, решение 0436): только администратор, права и данные
// проверяет модуль hdu. Итог возвращается параметром адреса.

async function run(form: FormData, action: () => Promise<string>): Promise<never> {
  const locale = await getLocale();
  const query = Object.fromEntries(new URLSearchParams(String(form.get('filters') ?? '')));
  const href = hrmHref(criteria(query));
  const page = '/' + locale + href + (href.includes('?') ? '&' : '?');
  let done: string;
  try {
    done = await action();
  } catch (error) {
    if (!isHduError(error)) throw error;
    redirect(`${page}error=${error.code}`);
  }
  redirect(`${page}${done}`);
}

export async function linkHrmAction(formData: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run(formData, async () => {
    await linkStaffHrm(staff, { userId: formData.get('userId'), employeeId: formData.get('employeeId') });
    return 'done=linked';
  });
}

export async function unlinkHrmAction(formData: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run(formData, async () => {
    await unlinkStaffHrm(staff, formData.get('userId'), formData.get('employeeId'));
    return 'done=unlinked';
  });
}

export async function setHrmKpiExportAction(formData: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const enabled = formData.get('enabled') === 'true';
  await run(formData, async () => {
    await setHrmKpiExport(staff, { enabled });
    return enabled ? 'done=exportOn' : 'done=exportOff';
  });
}

export async function checkHrmAction() {
  const staff = await requireStaffActor({ roles: ['admin'] });
  return checkHrmConnection(staff);
}
