import 'server-only';
import type * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { HdaError } from '../error';

// Модуль hda, слой api: общие проверки точек входа (HDA2, К10; решение 0568). Раньше повторялись в 11 файлах, а
// не-системный актор получал три разных ошибки. Пустой или чужой актор: forbidden, а не TypeError.

/** Сотрудник любой роли. */
export function requireStaff(ctx: StaffContext | null | undefined): asserts ctx is StaffContext {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
}

/** Администратор. */
export function requireAdmin(ctx: StaffContext | null | undefined): asserts ctx is StaffContext {
  requireStaff(ctx);
  if (ctx.actor.staffRole !== 'admin') throw new HdaError('forbidden');
}

/** Администратор со свежим входом (ТЗ 14.3, решение 0083). */
export function requireFreshAdmin(ctx: StaffContext | null | undefined, now: Date = new Date()): asserts ctx is StaffContext {
  requireAdmin(ctx);
  if (!isFresh(ctx, now, FRESH_SIGN_IN_SEC)) throw new HdaError('stale_session');
}

/** Задача фонового процесса: только системный актор. */
export function requireSystem(actor: { type?: unknown } | null | undefined): asserts actor is SystemActor {
  if (actor?.type !== 'system') throw new HdaError('forbidden');
}

/**
 * Данные по схеме или invalid_input с именем поля формы (HDA2, У2): первое замечание схемы, путь до двух частей
 * ("тема.язык"), как у поля на экране.
 */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const path = parsed.error.issues[0]?.path.filter((part): part is string => typeof part === 'string') ?? [];
  throw new HdaError('invalid_input', path.length > 0 ? path.slice(0, 2).join('.') : null);
}
