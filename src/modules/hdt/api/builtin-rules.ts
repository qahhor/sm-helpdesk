import 'server-only';
import { adminGuards } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { SOON_SHARE } from '../core/sla';
import { readSoonNotice, readTimings } from './timings';

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin } = adminGuards(HdtError);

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
  /** Получает ли исполнитель уведомление о близком сроке. */
  soonNotice: boolean;
};

/** Только администратор, как сам экран правил. */
export async function readBuiltinBlock(ctx: StaffContext): Promise<BuiltinBlock> {
  requireAdmin(ctx);
  const [{ waitingReminderDays, autocloseResolvedDays, autocloseWaitingDays }, soonNotice] = await Promise.all([readTimings(ctx), readSoonNotice(ctx)]);
  return { waitingReminderDays, autocloseResolvedDays, autocloseWaitingDays, soonPercent: Math.round(SOON_SHARE * 100), soonNotice };
}
