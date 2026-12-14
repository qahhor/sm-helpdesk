import 'server-only';
import * as z from 'zod';
import type { StaffActor, SystemActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { createStaffInvitation, findStaffByEmail } from '../core/staff';
import { HduError } from '../error';
import { emailInput, nameInput, parseInput, staffRoleInput } from '../input';
import type { HumanStaffRole } from '../pref';

// Управление сотрудниками: приглашение и сброс доступа (FR-ID-12, FR-ADM-03).
// Этот файл не тянет библиотеку входа: его же использует команда консоли hub.

const inviteInput = z.object({
  email: emailInput,
  name: nameInput,
  role: staffRoleInput,
  isLead: z.boolean().optional().default(false),
});
const resetInput = z.object({ email: emailInput });

/**
 * Эти функции только для команды консоли (актор system). Администратор на странице работает через staff-manage.ts:
 * там свежий вход и запрет сбросить себя (план HDU1, К2; решение 0019).
 */
function assertSystem(actor: SystemActor): void {
  if (actor?.type !== 'system') throw new HduError('forbidden');
}

/**
 * Приглашает сотрудника одноразовой ссылкой на 24 часа. Пароль человек задаёт сам по ссылке:
 * через консоль и журнал пароль не проходит (решение 0015). Возвращает токен ссылки, в базе лежит его хеш.
 */
export async function inviteStaff(
  actor: SystemActor,
  input: unknown,
  ip: string | null = null,
): Promise<{ token: string; expiresOn: Date }> {
  assertSystem(actor);
  const data = parseInput(inviteInput, input);
  return createStaffInvitation(actor, data, { ip });
}

/**
 * Сбрасывает доступ сотрудника: пароль и второй фактор удаляются, все сессии завершаются,
 * сотрудник получает новую ссылку. Так восстанавливается доступ при потере телефона с кодами.
 */
export async function resetStaff(
  actor: SystemActor,
  input: unknown,
  ip: string | null = null,
): Promise<{ token: string; expiresOn: Date }> {
  assertSystem(actor);
  const { email } = parseInput(resetInput, input);
  const target = await findStaffByEmail(email);
  if (!target || target.role === 'agent_bot') throw new HduError('not_found');
  return createStaffInvitation(
    actor,
    { email, name: target.name, role: target.role as HumanStaffRole, isLead: target.isLead },
    { resetUserId: target.userId, ip },
  );
}

/**
 * Действующий администратор портала по адресу, для команды консоли (актор system). Справочники меняет только
 * администратор (политики RLS), поэтому консоль действует от его имени, и журнал аудита называет его.
 */
export async function adminActorByEmail(actor: SystemActor, email: unknown): Promise<StaffActor> {
  return (await activeAdminByEmail(actor, email)).actor;
}

/** Действующий администратор по адресу: одно чтение для актора и контекста консоли. */
async function activeAdminByEmail(actor: SystemActor, email: unknown): Promise<{ actor: StaffActor; name: string; email: string }> {
  assertSystem(actor);
  const { email: address } = parseInput(resetInput, { email });
  const found = await findStaffByEmail(address);
  if (!found || found.state !== 'active' || found.role !== 'admin') throw new HduError('not_found');
  return { actor: { type: 'staff', userId: found.userId, staffRole: 'admin' }, name: found.name, email: address };
}

/**
 * Контекст действующего администратора для команды консоли, которая вызывает функции экранов настроек (hub seed:pilot,
 * план подготовки M9, задача 6). Человек у консоли сервера входит в неё сам, поэтому вход считается свежим: время входа
 * сейчас. Журнал аудита называет администратора с этим адресом.
 */
export async function adminContextByEmail(actor: SystemActor, email: unknown): Promise<StaffContext> {
  const admin = await activeAdminByEmail(actor, email);
  return { actor: admin.actor, user: { id: admin.actor.userId, name: admin.name, email: admin.email }, isLead: false, freshAuthAt: new Date() };
}
