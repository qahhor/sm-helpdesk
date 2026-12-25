import 'server-only';
import { adminGuards, type StaffContext } from '@/modules/hdc/api';
import { outboxState } from '../core/outbox';
import { HdnError } from '../error';

// Модуль hdn, слой api: исходящие письма и сообщения для экрана "Состояние системы" (план HDC2, 1.5): только числа.

const { requireAdmin } = adminGuards(HdnError);

export async function outboxHealth(ctx: StaffContext, now: Date = new Date()): Promise<{ queued: number; failed: number; lagSec: number }> {
  requireAdmin(ctx);
  return outboxState({ type: 'system', job: 'ops.status', wide: 'portal' }, now);
}
