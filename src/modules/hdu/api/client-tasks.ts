import 'server-only';
import { withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { getTasks } from '../billing';
import { type ClientTasks } from '../billing/tasks';
import { BillingUnavailableError } from '../billing/types';
import { orgBillingTx, orgTinTx } from '../core/billing';
import { HduError } from '../error';
import { parseInput, uuidInput } from '../input';
import { requireHumanStaff } from './scope';
import type { StaffContext } from './session';

// Модуль hdu, слой api: вкладка "Задачи Smartup" карточки организации (план INT1, шаг INT1-3, решение 0434). Сотрудник
// из проверенной сессии, вход по схеме Zod. Видят все сотрудники-люди (задачи только сотрудникам, решение 0430, п. 5);
// клиент и AI-сотрудник не получают. Клиент Smartup берётся из снимка биллинга (INT1-2), а не из запроса. Живой запрос
// в Smartup расходует общий предел сотрудника; в базе портала задачи не хранятся, в AI и MCP портала не уходят.

export type OrgClientTasks =
  | { state: 'disabled' }
  | { state: 'not_linked' }
  | { state: 'no_client' }
  | { state: 'unavailable' }
  | { state: 'rate_limited'; retryAfterSec: number }
  | ({ state: 'ok' } & ClientTasks);

/** Задачи клиента организации. Организации нет: not_found. Сбой Smartup не роняет карточку: state unavailable. */
export async function orgClientTasks(ctx: StaffContext, orgIdInput: unknown, now: Date = new Date()): Promise<OrgClientTasks> {
  requireHumanStaff(ctx);
  const orgId = parseInput(uuidInput, orgIdInput);
  const { link, org } = await withActor(ctx.actor, async (tx) => ({ link: await orgBillingTx(tx, orgId), org: await orgTinTx(tx, orgId) }));
  if (!org) throw new HduError('not_found');
  const tasks = getTasks();
  if (!tasks.enabled) return { state: 'disabled' };
  if (!link) return { state: 'not_linked' };
  if (!link.clientPersonId) return { state: 'no_client' };
  const limit = await consumeRateLimit(rateKey('billing-lookup:user', ctx.actor.userId), RATE_RULES.billingLookupPerUser, now);
  if (!limit.allowed) return { state: 'rate_limited', retryAfterSec: limit.retryAfterSec };
  try {
    return { state: 'ok', ...(await tasks.listForClient(link.clientPersonId, now)) };
  } catch (error) {
    if (error instanceof BillingUnavailableError) return { state: 'unavailable' };
    throw error;
  }
}
