import 'server-only';
import { and, inArray, isNull } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { lockSettingTx, type StaffContext, writeAudit, writeSettingTx } from '@/modules/hdc/api';
import { requireStaffRole } from './session';
import { authSession } from '../auth-schema';
import { staffSecondFactorEnforced, staffSecondFactorRequired } from '../core/second-factor';
import { HduError } from '../error';
import { parseInput } from '../input';
import { STAFF_SECOND_FACTOR_SETTING } from '../pref';
import { staff } from '../schema';

// Общая настройка "Второй фактор для сотрудников" (FR-ID-09, решение 0512): на первом этапе выключена.
// Меняет только администратор портала со свежим входом. Привязки TOTP настройка не трогает. На рабочем адресе второй
// фактор обязателен, выключить его нельзя (решение 0656).

const setInput = z.object({ required: z.boolean() });

/** Включён ли второй фактор для сотрудников. */
export async function getStaffSecondFactor(): Promise<boolean> {
  return staffSecondFactorRequired();
}

/** Действующее положение для экрана: включён ли второй фактор и обязателен ли он независимо от настройки. */
export async function staffSecondFactorPolicy(): Promise<{ required: boolean; enforced: boolean }> {
  return { required: await staffSecondFactorRequired(), enforced: staffSecondFactorEnforced() };
}

/**
 * Включает или выключает второй фактор сотрудников. Запись настройки и журнал settings.changed идут одной транзакцией
 * администратора. При включении следом завершаются сессии сотрудников, открытые без кода, с записью session.revoked в той
 * же транзакции завершения (таблица сессий принадлежит роли hub_auth, настройки роли hub_app, поэтому это вторая
 * транзакция). Если она не прошла, такие сессии всё равно не открывают рабочее место: это проверяет resolveStaff; завершение
 * нужно, чтобы при обратном выключении они не ожили. Себя администратор тоже выводит: дальше вход с кодом.
 */
export async function setStaffSecondFactor(ctx: StaffContext, input: unknown): Promise<{ required: boolean; revoked: number }> {
  requireStaffRole(ctx, ['admin'], { fresh: true });
  const { required } = parseInput(setInput, input);
  if (!required && staffSecondFactorEnforced()) throw new HduError('second_factor_enforced');
  const changed = await withActor(ctx.actor, async (tx) => {
    const current = (await lockSettingTx(tx, STAFF_SECOND_FACTOR_SETTING)) === true;
    if (current === required) return false;
    await writeSettingTx(tx, STAFF_SECOND_FACTOR_SETTING, required);
    return true;
  });
  if (!changed || !required) return { required, revoked: 0 };
  const revoked = await withIdentity(ctx.actor, async (tx) => {
    const staffUsers = tx.select({ userId: staff.userId }).from(staff);
    const removed = await tx
      .delete(authSession)
      .where(and(isNull(authSession.secondFactorAt), inArray(authSession.userId, staffUsers)))
      .returning({ id: authSession.id });
    if (removed.length > 0)
      await writeAudit(tx, { action: 'session.revoked', objectType: 'setting', objectId: STAFF_SECOND_FACTOR_SETTING, diff: { withoutSecondFactor: removed.length } });
    return removed.length;
  });
  return { required, revoked };
}
