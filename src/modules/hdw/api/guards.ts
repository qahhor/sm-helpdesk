import 'server-only';
import * as z from 'zod';
import { getEnv } from '@/env';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { DEVELOPMENT_ROLES } from '@/modules/hdt/pref';
import { LOOPBACK_HOSTS } from '@/security/outbound';
import { HdwError } from '../error';
import { DEV_TASK_REF_MAX } from '../pref';

// Модуль hdw, слой api: общие проверки точек входа (HDW1, находка К4). Раньше каждый файл api держал свою копию
// проверки роли, свежего входа и разбора схемой; копии расходились (одна не проверяла вид актора).

/** Читает и меняет настройки автоматизации только администратор. */
export function requireAdmin(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdwError('forbidden');
}

/** Изменение настроек автоматизации: администратор со входом не старше 15 минут (ТЗ 14.3, решение 0014). */
export function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdwError('stale_session');
}

/** Задачи разработки ведут роли, которым разрешён статус "В разработке": вторая линия, Customer Care, администратор (ТЗ 5.2). */
export function requireDeveloper(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff' || !(DEVELOPMENT_ROLES as readonly string[]).includes(ctx.actor.staffRole)) throw new HdwError('forbidden');
}

/** Разбор входа схемой: негодный вход даёт invalid_input без подробностей. */
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdwError('invalid_input');
  return parsed.data;
}

/** Номер задачи в таск-менеджере: без пробелов и управляющих знаков, как его показывает таск-менеджер (например, DEV-501). */
export const externalId = z
  .string()
  .trim()
  .min(1)
  .max(DEV_TASK_REF_MAX)
  .regex(/^[^\s\p{Cc}]+$/u);

/** Портал сам работает на localhost (разработка и тесты): тогда ссылкой на задачу может быть http на localhost. */
export const localPortal = (): boolean => LOOPBACK_HOSTS.has(new URL(getEnv().HUB_URL).hostname);

/**
 * Полный адрес страницы рабочего места для внешней системы (таск-менеджера). Без языка: proxy открывает адрес
 * на языке того, кто по нему перешёл (HDW1, К4). path начинается с "/agent/".
 */
export const staffPageUrl = (path: `/agent/${string}`): string => `${getEnv().HUB_URL}${path}`;
