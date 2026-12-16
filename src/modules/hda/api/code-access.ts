import 'server-only';
import * as z from 'zod';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { HdaError } from '../error';
import { CODE_READER_ROLES } from '../pref';

// Модуль hda, слой api: общие проверки раздела "Знания из кода" (вынесено из code-knowledge.ts, HDA1, часть К, К7).

export function requireReader(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || !(CODE_READER_ROLES as readonly string[]).includes(ctx.actor.staffRole)) throw new HdaError('forbidden');
}

export function requireFreshAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdaError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdaError('stale_session');
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  return parsed.data;
}
