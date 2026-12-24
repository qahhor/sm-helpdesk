import 'server-only';
import { adminGuards, type AuditPage, type AuditRow, exportAudit, listAudit } from '@/modules/hdc/api';
import { namesOf } from '../core/members';
import { orgSummariesTx } from '../core/staff-lookup';
import { HduError } from '../error';
import { uuidInput } from '../input';
import type { StaffContext } from './session';

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin } = adminGuards(HduError);

// Модуль hdu, слой api: журнал аудита с именами (FR-ADM-07). Строки журнала читает общий модуль, имена авторов
// и организаций добавляет этот модуль: таблицы людей и организаций принадлежат ему (аудит 23.11.2026, находка A2).
// Раньше общий модуль читал их подзапросами прямо из чужих таблиц.

export type NamedAuditRow = AuditRow & {
  /** Имя автора действия. У системы и у удалённого пользователя пусто. */
  actorName: string | null;
  orgName: string | null;
};

/** Страница журнала аудита с именами авторов и организаций. Права и проверку входа держит listAudit. */
export async function listAuditNamed(ctx: StaffContext, input: unknown): Promise<Omit<AuditPage, 'items'> & { items: NamedAuditRow[] }> {
  const page = await listAudit(ctx, input);
  return { ...page, items: await withNames(ctx, page.items) };
}

/** Выгрузка журнала с именами (аудит удобства 06.12.2026, А6). Права, свежий вход, предел и запись выгрузки держит exportAudit. */
export async function exportAuditNamed(ctx: StaffContext, input: unknown): Promise<{ items: NamedAuditRow[]; truncated: boolean }> {
  const out = await exportAudit(ctx, input);
  return { items: await withNames(ctx, out.items), truncated: out.truncated };
}

/**
 * Имена автора и организации из отбора журнала (план HDC1, шаг 6; разбор hdc И5): строка "Отбор: ..." показывает имя,
 * даже если на странице нет строк этого автора или организации. Только администратор, как и сам журнал.
 */
export async function auditFilterNames(ctx: StaffContext, filter: { actorId?: string; orgId?: string }): Promise<{ actorName: string | null; orgName: string | null }> {
  requireAdmin(ctx);
  const actorId = filter.actorId && uuidInput.safeParse(filter.actorId).success ? filter.actorId : null;
  const orgId = filter.orgId && uuidInput.safeParse(filter.orgId).success ? filter.orgId : null;
  const [names, orgs] = await Promise.all([
    actorId ? namesOf(ctx.actor, [actorId]) : new Map<string, string>(),
    orgId ? orgSummariesTx(ctx.actor, [orgId]) : new Map<string, { name: string }>(),
  ]);
  return { actorName: actorId ? (names.get(actorId) ?? null) : null, orgName: orgId ? (orgs.get(orgId)?.name ?? null) : null };
}

async function withNames(ctx: StaffContext, rows: AuditRow[]): Promise<NamedAuditRow[]> {
  const page = { items: rows };
  const ids = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => value !== null && uuidInput.safeParse(value).success))];
  const actorIds = ids(page.items.map((row) => row.actorId));
  const orgIds = ids(page.items.map((row) => row.orgId));
  const [names, orgs] = await Promise.all([
    actorIds.length > 0 ? namesOf(ctx.actor, actorIds) : new Map<string, string>(),
    orgIds.length > 0 ? orgSummariesTx(ctx.actor, orgIds) : new Map<string, { name: string }>(),
  ]);
  return page.items.map((row) => ({
    ...row,
    actorName: row.actorId ? (names.get(row.actorId) ?? null) : null,
    orgName: row.orgId ? (orgs.get(row.orgId)?.name ?? null) : null,
  }));
}
