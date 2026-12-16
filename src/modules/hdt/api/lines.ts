import 'server-only';
import { wakeAutomation } from '@/modules/hdc/api';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { lastL1SenderTx, lineSettings, returnToL1Tx, transferSalesTx, transferToL2Tx } from '../core/lines';
import { parseInput, returnInput, salesTransferInput, transferInput } from '../input';
import type { StaffActionOptions } from './agent';
import { canBeAssignee } from '../pref';

// Передача между линиями на рабочем месте (план M3, задача 9). Сотрудник из проверенной сессии, вход по схеме,
// права и переходы проверяет слой core, записку и событие хранит база только для сотрудников.

/** Передать на вторую линию с запиской (FR-LINE-03): причина, что проверено, что требуется. */
export async function transferToL2(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parseInput(transferInput, input);
  await transferToL2Tx(ctx.actor, data.number, { reason: data.reason, checked: data.checked, needed: data.needed, checklist: data.checklist }, await lineSettings());
}

/** Вернуть на первую линию с пояснением (FR-LINE-04). opts.byMacro: действие выполняет макрос, правила на его событие не срабатывают. */
export async function returnToL1(ctx: StaffContext, input: unknown, opts: StaffActionOptions = {}): Promise<void> {
  const data = parseInput(returnInput, input);
  const senderId = await lastL1SenderTx(ctx.actor, data.number);
  // Передавший получает обращение назад, только если он ещё ведёт первую линию и не отметил "Не назначать мне до"
  // (HDT2, Б16): иначе обращение остаётся без исполнителя и видно всей первой линии. Справочник читается до транзакции.
  const member = senderId ? (await staffRoster()).find((item) => item.userId === senderId) : undefined;
  const eligible = Boolean(member && canBeAssignee(member.role, 'l1') && member.awayUntil === null);
  const sender = senderId ? { userId: senderId, name: member?.name ?? (await namesOf(ctx.actor, [senderId])).get(senderId) ?? null, eligible } : null;
  await returnToL1Tx(ctx.actor, data.number, data.explanation, sender, { byRule: opts.byMacro === true });
  // Возврат из "В разработке" меняет статус и пишет событие: разбор событий будится сразу, как у остальных действий.
  await wakeAutomation();
}

/** Передать в продажи или вернуть поддержке с пояснением (EXT1-5, решение 0348). */
export async function transferSales(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parseInput(salesTransferInput, input);
  await transferSalesTx(ctx.actor, data.number, data.to, data.explanation, await lineSettings());
}
