import 'server-only';
import type * as z from 'zod';
import type { StaffActor } from '@/db/with-actor';
import { adminGuards, permissionGuard, PERMISSIONS, type StaffContext } from '@/modules/hdc/api';
import { HdhError } from '../error';

// Модуль hdh, слой api: проверки прав и разбор ввода для всех точек входа каналов (HDH1, К2; решение 0600). Раньше
// каждая точка держала свою копию, и списки ролей уже разошлись. Новая роль или правило свежего входа правятся здесь.

/** Роли линии: кто отвечает клиентам и видит звонки (план C7, решение 10). */
export const LINE_ROLES: readonly StaffActor['staffRole'][] = PERMISSIONS['tickets.write'].roles;

/** Контекст, который может прийти не от сотрудника (записи звонков отдаются и по ссылке). */
export type AnyContext = { actor?: { type: string } } | null | undefined;

export const isLine = (ctx: AnyContext): ctx is StaffContext => ctx?.actor?.type === 'staff' && LINE_ROLES.includes((ctx as StaffContext).actor.staffRole);

export function requireLine(ctx: AnyContext): StaffActor {
  if (!isLine(ctx)) throw new HdhError('forbidden');
  return ctx.actor;
}

/** care и admin: группы, неопознанные, привязки. */
export const requireCare = (ctx: StaffContext | null | undefined): StaffActor => permissionGuard(HdhError)(ctx, 'settings.channels');

/** Проверка администратора общая для всех модулей (решение 0656). */
export const { requireAdmin, requireFreshAdmin } = adminGuards(HdhError);

/** Разбор ввода схемой Zod: ошибка схемы становится invalid_input. */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}
