import 'server-only';
import type { StaffContext } from '@/modules/hdc/api';
import { HdiError } from '../error';
import { IDEA_MODERATOR_ROLES } from '../pref';

// Модуль hdi, слой api: кто модерирует идеи (решения 5, 17, 18, 24): product и admin. Одна проверка для модерации,
// комментариев, отбора месяца, разработки и разбивки голосов. База проверяет роль и сама (политики 0079, 0082).

export function isIdeaModerator(ctx: Pick<StaffContext, 'actor'>): boolean {
  return ctx.actor.type === 'staff' && (IDEA_MODERATOR_ROLES as readonly string[]).includes(ctx.actor.staffRole);
}

export function requireIdeaModerator(ctx: Pick<StaffContext, 'actor'>): void {
  if (!isIdeaModerator(ctx)) throw new HdiError('forbidden');
}
