import 'server-only';
import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import type { HrmWorkday } from '../hrm/types';
import { staffHrm, staffWorkdays } from '../schema';

// Модуль hdu, слой core: сотрудники портала в HRM Verifix (план INT1, шаг INT1-6, решение 0436; миграция 0381).
// Привязку ставит и снимает администратор (журнал в той же транзакции), дни на работе пишет система. Причины
// отсутствия нет ни в таблицах, ни здесь.

export type StaffHrmLink = { userId: string; employeeId: number };

export async function staffHrmLinksTx(tx: Tx): Promise<StaffHrmLink[]> {
  return tx.select({ userId: staffHrm.userId, employeeId: staffHrm.employeeId }).from(staffHrm);
}

/** Только данные текущей привязки. После смены ID ждём новой сверки. */
export async function readHrmWeekTx(tx: Tx, from: string, to: string) {
  const d = staffWorkdays;
  return tx.select({
    userId: d.userId, employeeId: staffHrm.employeeId, day: d.day,
    atWork: d.atWork, plannedMinutes: d.plannedMinutes, syncedOn: d.syncedOn,
  }).from(d)
    .innerJoin(staffHrm, and(eq(staffHrm.userId, d.userId), gte(d.syncedOn, staffHrm.createdOn)))
    .where(and(gte(d.day, from), lte(d.day, to))).orderBy(d.day);
}

export async function staffOfEmployeeTx(tx: Tx, employeeId: number): Promise<string | null> {
  const [row] = await tx.select({ userId: staffHrm.userId }).from(staffHrm).where(eq(staffHrm.employeeId, employeeId)).limit(1);
  return row?.userId ?? null;
}

export async function linkStaffHrmTx(tx: Tx, input: { userId: string; employeeId: number; linkedBy: string }): Promise<void> {
  await tx.insert(staffHrm).values(input);
  await writeAudit(tx, { action: 'hrm.linked', objectType: 'user', objectId: input.userId, diff: { employeeId: input.employeeId } });
}

export async function unlinkStaffHrmTx(tx: Tx, userId: string, expectedId?: number): Promise<boolean> {
  const removed = await tx.delete(staffHrm).where(and(eq(staffHrm.userId, userId), expectedId === undefined ? undefined : eq(staffHrm.employeeId, expectedId))).returning({ employeeId: staffHrm.employeeId });
  if (removed.length === 0) return false;
  await writeAudit(tx, { action: 'hrm.unlinked', objectType: 'user', objectId: userId, diff: { employeeId: removed[0]!.employeeId } });
  return true;
}

/** Дни сверки: заменяет дни периода у этих сотрудников тем, что ответил HRM (день, которого нет в ответе, удаляется). */
export async function replaceWorkdaysTx(tx: Tx, links: readonly StaffHrmLink[], days: readonly HrmWorkday[], fromDay: string, toDay: string, now: Date): Promise<number> {
  if (links.length === 0) return 0;
  const userOf = new Map(links.map((link) => [link.employeeId, link.userId] as const));
  await tx.delete(staffWorkdays).where(and(inArray(staffWorkdays.userId, links.map((link) => link.userId)), gte(staffWorkdays.day, fromDay), lte(staffWorkdays.day, toDay)));
  const rows = days.flatMap((day) => {
    const userId = userOf.get(day.employeeId);
    return userId && day.day >= fromDay && day.day <= toDay ? [{ userId, day: day.day, atWork: day.atWork, plannedMinutes: day.plannedMinutes, syncedOn: now }] : [];
  });
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(staffWorkdays).values(rows.slice(i, i + 1000)).onConflictDoNothing();
  return rows.length;
}

/** Дни старше границы удаляются: показателям нужен год, не больше. */
export async function dropOldWorkdaysTx(tx: Tx, beforeDay: string): Promise<void> {
  await tx.delete(staffWorkdays).where(lt(staffWorkdays.day, beforeDay));
}

/** Рабочие дни и плановые минуты сотрудников за период 'ГГГГ-ММ-ДД' включительно. Нет данных: сотрудника нет в ответе. */
export async function workdaysOfTx(tx: Tx, fromDay: string, toDay: string): Promise<Map<string, { days: number; minutes: number }>> {
  const rows = await tx
    .select({ userId: staffWorkdays.userId, days: sql<number>`(count(*) filter (where ${staffWorkdays.atWork}))::int`, minutes: sql<number>`coalesce(sum(${staffWorkdays.plannedMinutes}) filter (where ${staffWorkdays.atWork}), 0)::int` })
    .from(staffWorkdays)
    .where(and(gte(staffWorkdays.day, fromDay), lte(staffWorkdays.day, toDay)))
    .groupBy(staffWorkdays.userId);
  return new Map(rows.map((row) => [row.userId, { days: row.days, minutes: row.minutes }] as const));
}
