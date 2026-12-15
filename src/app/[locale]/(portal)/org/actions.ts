'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { inviteMember, isHduError, requireClientActor, revokeInvitation, setMemberState } from '@/modules/hdu/api';

// Действия страницы организации. Организация берётся из актора клиента, а не из формы:
// поле организации в форме схема модуля отбросила бы.

async function run(action: () => Promise<void>, done: string): Promise<never> {
  const locale = await getLocale();
  try {
    await action();
  } catch (error) {
    if (!isHduError(error)) throw error;
    redirect(`/${locale}/org?error=${error.code}`);
  }
  redirect(`/${locale}/org?done=${done}`);
}

/** Ответ формы приглашения после отказа: код ошибки и введённые адрес и роль, чтобы их не набирать заново. */
export type InviteFormState = { error?: string; email?: string; role?: string };

const text = (value: FormDataEntryValue | null) => (typeof value === 'string' ? value.slice(0, 254) : '');

/**
 * Приглашение коллеги в свою организацию (FR-ID-08). Отказ возвращается в форму вместе с введёнными значениями
 * (план HDU1, В3); удача ведёт на страницу с итогом.
 */
export async function inviteMemberAction(_previous: InviteFormState, formData: FormData): Promise<InviteFormState> {
  const client = await requireClientActor();
  const locale = await getLocale();
  try {
    await inviteMember({ ctx: client }, { email: formData.get('email'), role: formData.get('role'), locale });
  } catch (error) {
    if (!isHduError(error)) throw error;
    return { error: error.code, email: text(formData.get('email')), role: text(formData.get('role')) };
  }
  redirect(`/${locale}/org?done=invited`);
}

/** Отзыв ждущего приглашения. */
export async function revokeInvitationAction(formData: FormData): Promise<void> {
  const client = await requireClientActor();
  await run(() => revokeInvitation({ ctx: client }, formData.get('invitationId')), 'revoked');
}

/** Отключить или снова включить участника (пункт 12 таблицы решений M1). */
export async function setMemberStateAction(formData: FormData): Promise<void> {
  const client = await requireClientActor();
  const state = formData.get('state');
  await run(() => setMemberState({ ctx: client }, { userId: formData.get('userId'), state }), state === 'active' ? 'enabled' : 'disabled');
}
