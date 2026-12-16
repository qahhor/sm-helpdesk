'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import {
  changeStaffRole,
  inviteStaffByMail,
  isHduError,
  requireStaffActor,
  resetStaffByMail,
  resendStaffInvitation,
  revokeStaffInvitation,
  setStaffSecondFactor,
  setStaffState,
  type StaffContext,
} from '@/modules/hdu/api';
import { STAFF_PAGE_ERRORS } from './errors';
import { isHdtError } from '@/modules/hdt/api';
import { setMaxLiveChats } from '@/modules/hdt/api/availability';
import { setStaffAway } from '@/modules/hdu/api/staff-away';

// Действия раздела "Сотрудники" (FR-ADM-03). Права, свежесть входа и запреты (себя, последнего
// администратора) проверяет модуль. Итог показывается кодом в адресе страницы.


async function run(action: (staff: StaffContext, locale: string) => Promise<string>, opts: { notFound?: string } = {}): Promise<never> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const page = `/${locale}/agent/settings/staff`;
  let done: string;
  try {
    done = await action(staff, locale);
  } catch (error) {
    if (!isHduError(error)) throw error;
    const code = error.code === 'not_found' && opts.notFound ? opts.notFound : error.code;
    redirect(`${page}?error=${STAFF_PAGE_ERRORS.has(code) ? code : 'invalid_input'}`);
  }
  redirect(`${page}?done=${done}`);
}

/** Приглашение письмом: ссылка администратору не показывается. */
export async function inviteStaffAction(formData: FormData): Promise<void> {
  await run(async (staff, locale) => {
    const input = { email: formData.get('email'), name: formData.get('name'), role: formData.get('role'), isLead: formData.get('isLead') === 'on', locale };
    return (await inviteStaffByMail(staff, input)).mailSent ? 'invited' : 'invitedNoMail';
  });
}

/** Роль и признак руководителя линии. */
export async function changeStaffRoleAction(formData: FormData): Promise<void> {
  // Смена роли идёт через подтверждение с последствием (аудит 06.12.2026, Н1): форма карточки передаёт прежнюю роль,
  // и при другой роли без отметки confirmed страница сначала показывает подтверждение. Признак руководителя линии
  // меняется сразу. Права и запреты по-прежнему проверяет модуль при сохранении.
  const role = formData.get('role');
  if (typeof role === 'string' && role !== formData.get('currentRole') && formData.get('confirmed') !== '1') {
    await requireStaffActor({ roles: ['admin'] });
    const params = new URLSearchParams({ user: String(formData.get('userId') ?? ''), confirm: 'role', role });
    if (formData.get('isLead') === 'on') params.set('lead', '1');
    redirect(`/${await getLocale()}/agent/settings/staff?${params.toString()}`);
  }
  await run(async (staff) => {
    await changeStaffRole(staff, { userId: formData.get('userId'), role: formData.get('role'), isLead: formData.get('isLead') === 'on' });
    return 'roleChanged';
  });
}

/** Блокировка после подтверждения и разблокировка. */
export async function setStaffStateAction(formData: FormData): Promise<void> {
  await run(async (staff) => {
    const state = formData.get('state');
    await setStaffState(staff, { userId: formData.get('userId'), state });
    return state === 'passive' ? 'blocked' : 'unblocked';
  });
}

/** Сброс пароля и второго фактора после подтверждения: ссылка уходит сотруднику письмом. */
export async function resetStaffAction(formData: FormData): Promise<void> {
  await run(async (staff, locale) => ((await resetStaffByMail(staff, { userId: formData.get('userId'), locale })).mailSent ? 'reset' : 'resetNoMail'));
}

/** Повторная отправка приглашения (аудит 06.12.2026, Н5, решение 0318): новая ссылка письмом, прежняя не работает. */
export async function resendInvitationAction(formData: FormData): Promise<void> {
  await run(
    async (staff, locale) => ((await resendStaffInvitation(staff, { invitationId: formData.get('invitationId'), locale })).mailSent ? 'invitationResent' : 'invitationResentNoMail'),
    { notFound: 'invitation_gone' },
  );
}

/** Отзыв приглашения после подтверждения: ссылка из письма перестаёт работать. */
export async function revokeInvitationAction(formData: FormData): Promise<void> {
  await run(
    async (staff) => {
      await revokeStaffInvitation(staff, { invitationId: formData.get('invitationId') });
      return 'invitationRevoked';
    },
    { notFound: 'invitation_gone' },
  );
}

/** Предел одновременных живых чатов сотрудника (веха C3, CH-38; план C3, решение 4): только администратор. */
export async function setMaxLiveChatsAction(formData: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const page = `/${locale}/agent/settings/staff`;
  try {
    await setMaxLiveChats(staff, { userId: formData.get('userId'), max: Number(formData.get('max')) });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(`${page}?error=invalid_input`);
  }
  redirect(`${page}?done=maxChats`);
}

/**
 * Второй фактор для всех сотрудников (решение 0512): включить или выключить после подтверждения. Права и свежесть входа
 * проверяет модуль. После включения сессия самого администратора завершена: страница ведёт на вход с кодом.
 */
export async function setStaffSecondFactorAction(formData: FormData): Promise<void> {
  await run(async (staff) => {
    const required = formData.get('required') === 'on';
    await setStaffSecondFactor(staff, { required });
    return required ? 'secondFactorOn' : 'secondFactorOff';
  });
}

/** "Не назначать до" сотруднику (HDW1, Ж; решение 0580): ставит и снимает администратор. Журнал пишет модуль. */
export async function setStaffAwayAction(formData: FormData): Promise<void> {
  const until = String(formData.get('until') ?? '');
  await run(async (staff) => {
    await setStaffAway(staff, { userId: formData.get('userId'), until: until === '' ? null : until });
    return until === '' ? 'awayCleared' : 'awaySaved';
  });
}
