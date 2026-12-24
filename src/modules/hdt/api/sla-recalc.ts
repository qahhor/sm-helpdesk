import 'server-only';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import { enqueueRequired, FRESH_SIGN_IN_SEC, isFresh, writeAudit } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { previewRecalcTx, recalcAllTx, type RecalcPreview } from '../core/sla-recalc';
import { HdtError } from '../error';
import { requireSystem } from '../guard';

// Модуль hdt, слой api: пересчёт сроков открытых обращений по кнопке администратора (план HDR2, 0.3; решение владельца
// 25.12.2026). Число затронутых видно до запуска, сам пересчёт идёт фоном.

export type { RecalcPreview } from '../core/sla-recalc';

function requireAdmin(ctx: StaffContext): void {
  if (ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
}
function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
}

export async function previewSlaRecalc(ctx: StaffContext, now: Date = new Date()): Promise<RecalcPreview> {
  requireAdmin(ctx);
  return previewRecalcTx(ctx.actor, now);
}

/** Поставить пересчёт. Второе нажатие, пока первый ждёт, второй задачи не ставит (очередь stately). */
export async function requestSlaRecalc(ctx: StaffContext): Promise<void> {
  requireFreshAdmin(ctx);
  await withActor(ctx.actor, async (tx) => {
    await writeAudit(tx, { action: 'sla.recalc_requested', objectType: 'business_calendar', objectId: 'default' });
    // Очередь недоступна: ошибка откатывает и запись журнала, администратор видит отказ.
    await enqueueRequired('tickets.sla_recalc', { requestedBy: ctx.actor.userId });
  });
}

const jobData = z.object({ requestedBy: z.string().max(100).nullable() });

/** Задача tickets.sla_recalc фонового процесса. */
export async function runSlaRecalcJob(actor: SystemActor, data: unknown): Promise<{ checked: number; changed: number }> {
  requireSystem(actor);
  const parsed = jobData.safeParse(data);
  return recalcAllTx(actor, parsed.success ? parsed.data.requestedBy : null);
}
