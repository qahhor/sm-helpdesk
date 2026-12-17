import 'server-only';
import { type StaffContext } from '@/modules/hdc/api';
import { HdaError } from '../error';
import { CODE_READER_ROLES } from '../pref';

// Модуль hda, слой api: общие проверки раздела "Знания из кода" (вынесено из code-knowledge.ts, HDA1, часть К, К7).

export function requireReader(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || !(CODE_READER_ROLES as readonly string[]).includes(ctx.actor.staffRole)) throw new HdaError('forbidden');
}

// Общие проверки из guards.ts (HDA2, К10): прежние имена остаются для страниц кода.
export { parse, requireFreshAdmin } from './guards';
