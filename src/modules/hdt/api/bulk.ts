import 'server-only';
import { mergeTx } from '../core/merge';
import { type HdtErrorCode, isHdtError } from '../error';
import { logEvent, stripDbErrorValues } from '@/lib/log';
import { bulkInput, mergeInput, parseInput } from '../input';
import { listAssignableStaff, type StaffContext } from '@/modules/hdu/api';
import { assignTicket } from './agent';
import { returnToL1, transferToL2 } from './lines';
import { wakeAutomation } from '@/modules/hdc/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';

// Объединение дублей и массовые действия (FR-AG-07, FR-AG-20, UX-A-10; план M3, задача 11). Массовое действие
// идёт по каждому обращению своей транзакцией теми же функциями, что и одиночное: права, переходы, записка и
// журнал те же. Отказ по одному обращению не отменяет остальные.

/** Объединить дубль с основным (решение 4): возвращает номер конечного основного обращения. */
export async function mergeTicket(ctx: StaffContext, input: unknown): Promise<{ intoNumber: number }> {
  const data = parseInput(mergeInput, input);
  const intoNumber = await mergeTx(ctx.actor, data.number, data.intoNumber);
  await wakeOutbox();
  await wakeAutomation();
  return { intoNumber };
}

/** Код отказа: код модуля или retry (сбой базы на этом обращении, можно повторить). */
export type BulkResult = { done: number[]; refused: { number: number; code: HdtErrorCode | 'retry' }[] };

/** Массовое действие: назначить, сменить линию (с запиской или пояснением), закрыть как дубль. Итог по каждому. */
export async function bulkAction(ctx: StaffContext, input: unknown): Promise<BulkResult> {
  const data = parseInput(bulkInput, input);
  const result: BulkResult = { done: [], refused: [] };
  // Справочник назначаемых один раз на пачку, а не на каждое обращение (HDT2, К22).
  const roster = data.action === 'assign' && data.assigneeId !== null ? await listAssignableStaff(ctx) : undefined;
  try {
    for (const number of [...new Set(data.numbers)]) {
      try {
        if (data.action === 'assign') await assignTicket(ctx, { number, assigneeId: data.assigneeId }, { roster });
        else if (data.action === 'duplicate') await mergeTx(ctx.actor, number, data.intoNumber);
        else if (data.to === 'l2') await transferToL2(ctx, { number, reason: data.reason, checked: data.checked, needed: data.needed });
        else await returnToL1(ctx, { number, explanation: data.explanation });
        result.done.push(number);
      } catch (error) {
        // Сбой базы на одном обращении (взаимная блокировка, предел времени) не обрывает пачку: сделанные уже
        // зафиксированы, и итог должен их перечислить (FR-AG-20; план HDT1, Б11). Причина только в журнал работы.
        if (isHdtError(error)) result.refused.push({ number, code: error.code });
        else {
          logEvent('error', 'hdt.bulk_failed', { action: data.action, error: stripDbErrorValues(error) });
          result.refused.push({ number, code: 'retry' });
        }
      }
    }
  } finally {
    if (result.done.length > 0) {
      await wakeOutbox();
      await wakeAutomation();
    }
  }
  return result;
}
