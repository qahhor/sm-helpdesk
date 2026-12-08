import 'server-only';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { SOON_SHARE } from '../core/sla';
import { readTimings } from './timings';

// Модуль hdt, слой api: блок "Встроенные" экрана "Правила" (веха CA, поток В; FR-AUTO-12, решение 0296 ответ 2,
// решение 0313). Только чтение: напоминание клиенту и автозакрытие идут задачей раз в минуту (core/housekeeping.ts),
// подсветку перед сроком рисует очередь (core/sla.ts, slaPhase). Сроки те же, что читают они: настройки "Сроки" и
// постоянная доля срока. Логика здесь не повторяется и не меняется.

export type BuiltinBlock = {
  waitingReminderDays: number;
  autocloseResolvedDays: number;
  autocloseWaitingDays: number;
  /** Подсветка "срок скоро": осталось меньше этой доли рабочего времени срока, в процентах (FR-SLA-06). */
  soonPercent: number;
};

/** Только администратор, как сам экран правил. */
export async function readBuiltinBlock(ctx: StaffContext): Promise<BuiltinBlock> {
  if (ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  const { waitingReminderDays, autocloseResolvedDays, autocloseWaitingDays } = await readTimings(ctx);
  return { waitingReminderDays, autocloseResolvedDays, autocloseWaitingDays, soonPercent: Math.round(SOON_SHARE * 100) };
}
