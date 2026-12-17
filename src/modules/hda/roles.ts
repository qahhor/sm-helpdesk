import type { StaffContext } from '@/modules/hdc/api';
import { HdaError } from './error';

// Кто просит AI-помощь в обращении (HDA1, часть К, находка К4): перевод сообщения и ответа, сводку, отметку ответа AI,
// отметку свободного ответа. Раньше список ролей повторялся в пяти файлах; новое правило прав меняется здесь.

export const AI_WRITER_ROLES: readonly string[] = ['agent_l1', 'agent_l2', 'care', 'admin'];

/** Сотрудник, который ведёт обращения. Пустой или чужой актор: false, а не TypeError. */
export const isAiWriter = (ctx: StaffContext | null | undefined): boolean => ctx?.actor?.type === 'staff' && AI_WRITER_ROLES.includes(ctx.actor.staffRole);

/** То же с отказом forbidden. */
export function requireAiWriter(ctx: StaffContext | null | undefined): void {
  if (!isAiWriter(ctx)) throw new HdaError('forbidden');
}

/** Кто ставит итог разбора ответа AI (решение 0305; HDA2, К10: перенесено из review.ts). */
export const REVIEW_ROLES: readonly string[] = ['agent_l2', 'care', 'admin'];
