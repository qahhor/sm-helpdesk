'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import {
  changeStaffRole,
  HUMAN_STAFF_ROLES,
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
import { logEvent } from '@/lib/log';
import { directoryFields, directoryParams } from './directory';
import { STAFF_PAGE_ERRORS } from './errors';
import { isHdtError } from '@/modules/hdt/api';
import { setMaxLiveChats } from '@/modules/hdt/api/availability';
import { releaseStaffTickets } from '@/modules/hdt/api/staff-release';
import { setStaffAway } from '@/modules/hdu/api/staff-away';
import { revokeStaffSessions } from '@/modules/hdu/api/staff-sessions';

// Действия раздела "Сотрудники" (FR-ADM-03). Права, свежесть входа и запреты (себя, последнего
// администратора) проверяет модуль. Итог показывается кодом в адресе страницы.

// В адрес после действия возвращаем только параметры реестра. Путь, подтверждение и итог задаёт сервер.
function returnFilters(context = '') {
  const fields = directoryParams(Object.fromEntries(new URLSearchParams(context)), HUMAN_STAFF_ROLES);
  const params = new URLSearchParams(directoryFields(fields));
  return params.size ? '&' + params.toString() : '';
}

async function run(action: (staff: StaffContext, locale: string) => Promise<string>, opts: { notFound?: string; context?: string; invite?: boolean; keep?: string } = {}): Promise<never> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const page = `/${locale}/agent/settings/staff`;
  let done: string;
  try {
    done = await action(staff, locale);
  } catch (error) {
    if (!isHduError(error)) throw error;
    const code = error.code === 'not_found' && opts.notFound ? opts.notFound : error.code;
    redirect(`${page}?error=${STAFF_PAGE_ERRORS.has(code) ? code : 'invalid_input'}${returnFilters(opts.context)}${opts.invite ? '&invite=1' : ''}${opts.keep ?? ''}`);
  }
  redirect(`${page}?done=${done}${returnFilters(opts.context)}${opts.keep ?? ''}`);
}

/** Приглашение письмом: ссылка администратору не показывается. */
export async function inviteStaffAction(formData: FormData): Promise<void> {
  await run(async (staff, locale) => {
    const input = { email: formData.get('email'), name: formData.get('name'), role: formData.get('role'), isLead: formData.get('isLead') === 'on', locale };
    return (await inviteStaffByMail(staff, input)).mailSent ? 'invited' : 'invitedNoMail';
  }, { invite: true });
}

/** Роль и признак руководителя линии. */
export async function changeStaffRoleAction(context: string, formData: FormData): Promise<void> {
  // Смена роли идёт через подтверждение с последствием (аудит 06.12.2026, Н1): форма карточки передаёт прежнюю роль,
  // и при другой роли без отметки confirmed страница сначала показывает подтверждение. Признак руководителя линии
  // меняется сразу. Права и запреты по-прежнему проверяет модуль при сохранении.
  const role = formData.get('role');
  if (typeof role === 'string' && role !== formData.get('currentRole') && formData.get('confirmed') !== '1') {
    await requireStaffActor({ roles: ['admin'] });
    const params = new URLSearchParams({ user: String(formData.get('userId') ?? ''), confirm: 'role', role });
    if (formData.get('isLead') === 'on') params.set('lead', '1');
    redirect(`/${await getLocale()}/agent/settings/staff?${params.toString()}${returnFilters(context)}`);
  }
  await run(async (staff) => {
    await changeStaffRole(staff, { userId: formData.get('userId'), role: formData.get('role'), isLead: formData.get('isLead') === 'on' });
    // Обращения линии, которую новая роль не ведёт, остаются без исполнителя в своей очереди (HDT2, Б22).
    await releaseStaffTickets(staff, { userId: formData.get('userId') });
    return 'roleChanged';
  }, { context });
}

/** Блокировка после подтверждения и разблокировка. */
export async function setStaffStateAction(context: string, formData: FormData): Promise<void> {
  await run(async (staff) => {
    const state = formData.get('state');
    await setStaffState(staff, { userId: formData.get('userId'), state });
    // Открытые обращения заблокированного ждут линию в её очереди (HDT2, Б22). Сбой блокировку не отменяет: оставшиеся
    // снимет минутная задача.
    if (state === 'passive')
      await releaseStaffTickets(staff, { userId: formData.get('userId') }).catch((error: unknown) =>
        logEvent('warn', 'staff.tickets_not_released', { error: error instanceof Error ? error.message : 'ошибка' }),
      );
    return state === 'passive' ? 'blocked' : 'unblocked';
  }, { context });
}

/** Сброс пароля и второго фактора после подтверждения: ссылка уходит сотруднику письмом. */
export async function resetStaffAction(context: string, formData: FormData): Promise<void> {
  await run(async (staff, locale) => ((await resetStaffByMail(staff, { userId: formData.get('userId'), locale })).mailSent ? 'reset' : 'resetNoMail'), { context });
}

/** Повторная отправка приглашения (аудит 06.12.2026, Н5, решение 0318): новая ссылка письмом, прежняя не работает. */
export async function resendInvitationAction(context: string, formData: FormData): Promise<void> {
  await run(
    async (staff, locale) => ((await resendStaffInvitation(staff, { invitationId: formData.get('invitationId'), locale })).mailSent ? 'invitationResent' : 'invitationResentNoMail'),
    { context, notFound: 'invitation_gone' },
  );
}

/** Отзыв приглашения после подтверждения: ссылка из письма перестаёт работать. */
export async function revokeInvitationAction(context: string, formData: FormData): Promise<void> {
  await run(
    async (staff) => {
      await revokeStaffInvitation(staff, { invitationId: formData.get('invitationId') });
      return 'invitationRevoked';
    },
    { context, notFound: 'invitation_gone' },
  );
}

/** Предел одновременных живых чатов сотрудника (веха C3, CH-38; план C3, решение 4): только администратор. */
export async function setMaxLiveChatsAction(context: string, formData: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const page = `/${locale}/agent/settings/staff`;
  try {
    await setMaxLiveChats(staff, { userId: formData.get('userId'), max: Number(formData.get('max')) });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(`${page}?error=invalid_input${returnFilters(context)}`);
  }
  redirect(`${page}?done=maxChats${returnFilters(context)}`);
}

/**
 * Второй фактор для всех сотрудников (решение 0512): включить или выключить после подтверждения. Права и свежесть входа
 * проверяет модуль. После включения сессия самого администратора завершена: страница ведёт на вход с кодом.
 */
export async function setStaffSecondFactorAction(context: string, formData: FormData): Promise<void> {
  await run(async (staff) => {
    const required = formData.get('required') === 'on';
    await setStaffSecondFactor(staff, { required });
    return required ? 'secondFactorOn' : 'secondFactorOff';
  }, { context });
}

/** Завершает одну сессию сотрудника или, без sessionId, все (план HDC2, 1.4). Карточка остаётся открытой. */
export async function revokeStaffSessionsAction(context: string, userId: string, formData?: FormData): Promise<void> {
  const sessionId = formData?.get('sessionId');
  await run(async (staff) => {
    await revokeStaffSessions(staff, { userId, ...(typeof sessionId === 'string' ? { sessionId } : {}) });
    return sessionId ? 'sessionEnded' : 'sessionsEnded';
  }, { context, keep: `&user=${encodeURIComponent(userId)}` });
}

/** "Не назначать до" сотруднику (HDW1, Ж; решение 0580): ставит и снимает администратор. Журнал пишет модуль. */
export async function setStaffAwayAction(context: string, formData: FormData): Promise<void> {
  const until = String(formData.get('until') ?? '');
  await run(async (staff) => {
    await setStaffAway(staff, { userId: formData.get('userId'), until: until === '' ? null : until });
    return until === '' ? 'awayCleared' : 'awaySaved';
  }, { context });
}
