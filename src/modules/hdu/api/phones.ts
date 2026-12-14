import 'server-only';
import { z } from 'zod';
import { maskedNumber } from '@/lib/masked-number';
import { findOrgMember } from '../core/members';
import { ownPhoneTx, phonesOfTx, removeOwnPhoneTx, setStaffPhoneTx } from '../core/phones';
import { HduError } from '../error';
import { parseInput, uuidInput } from '../input';
import type { ClientContext } from './orgs';
import { requireHumanStaff } from './scope';
import { requireStaffRole, type StaffContext } from './session';
import { ORG_MANAGER_ROLES } from '../pref';

// Модуль hdu, слой api: номера телефонов (веха C1, CH-08, CH-16; план C1, решение 5). Номер в карточке пользователя
// меняет care или admin; клиент видит и удаляет свой номер в профиле. Номер хранится в виде +цифры.

/** Номер в виде +цифры: от 5 до 20 цифр после удаления пробелов, скобок и дефисов. */
export function normalizePhoneInput(raw: string): string | null {
  const digits = raw.replace(/[\s()+-]/gu, '');
  return /^[0-9]{5,20}$/.test(digits) ? `+${digits}` : null;
}

const phoneInput = z.object({ orgId: uuidInput, userId: uuidInput, phone: z.string().max(40) });

/** Номер участника организации в карточке у сотрудника. Пустая строка снимает номер. */
export async function setMemberPhone(ctx: StaffContext, input: unknown): Promise<void> {
  requireHumanStaff(ctx);
  requireStaffRole(ctx, ORG_MANAGER_ROLES);
  const data = parseInput(phoneInput, input);
  const member = await findOrgMember(ctx.actor, data.orgId, data.userId);
  if (!member) throw new HduError('not_found');
  const phone = data.phone.trim() === '' ? null : normalizePhoneInput(data.phone);
  if (data.phone.trim() !== '' && !phone) throw new HduError('phone_invalid');
  if ((await setStaffPhoneTx(ctx.actor.userId, data.orgId, data.userId, phone)) === 'taken') throw new HduError('phone_taken');
}

/** Полный номер участника видят и меняют care и admin (план C7, решение 13). */
const seesFullPhone = (ctx: StaffContext) => (ORG_MANAGER_ROLES as readonly string[]).includes(ctx.actor.staffRole);

/**
 * Номера участников для таблицы карточки организации. Целиком только care и admin; остальным сотрудникам частично
 * (+998 90 *** ** 17): полный номер в ответ сервиса не попадает (план C7, решение 13; проверка C7, С5).
 */
export async function memberPhones(ctx: StaffContext, userIds: string[]): Promise<Map<string, string>> {
  requireHumanStaff(ctx);
  const phones = await phonesOfTx(z.array(uuidInput).max(200).parse(userIds));
  if (seesFullPhone(ctx)) return phones;
  return new Map([...phones].map(([userId, phone]) => [userId, maskedNumber(phone) ?? '']));
}

/**
 * Номер автора обращения для звонка из обращения (CH-51): целиком, потому что его набирает АТС. Сотруднику не
 * показывается; права линии проверяет вызывающий (callFromTicket).
 */
export async function memberPhoneForCall(ctx: StaffContext, userId: string): Promise<string | null> {
  requireHumanStaff(ctx);
  return (await phonesOfTx([uuidInput.parse(userId)])).get(userId) ?? null;
}

/** Свой номер в профиле "Каналы связи" (CH-16). */
export async function getOwnPhone(ctx: ClientContext): Promise<{ phone: string; fromMessenger: boolean } | null> {
  const found = await ownPhoneTx(ctx.actor);
  return found ? { phone: found.phone, fromMessenger: found.source === 'messenger' } : null;
}

/** "Удалить номер" в профиле. */
export async function removeOwnPhone(ctx: ClientContext): Promise<boolean> {
  return removeOwnPhoneTx(ctx.actor);
}
