import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { numbersOfTx } from '../core/cycles';
import { HdiError } from '../error';

// Модуль hdi, слой api: номера идей по идентификаторам для строк журнала аудита (UX7, решение 3 плана, А4): журнал
// знает только идентификатор идеи. Под актором сотрудника: что ему не видно по RLS, номера не получит.

const ids = z.array(z.uuid()).max(500);

export async function ideaNumbersForStaff(ctx: StaffContext, ideaIds: readonly string[]): Promise<Map<string, number>> {
  if (ctx?.actor?.type !== 'staff') throw new HdiError('forbidden');
  const parsed = ids.safeParse(ideaIds);
  if (!parsed.success) throw new HdiError('invalid_input');
  if (parsed.data.length === 0) return new Map();
  return withActor(ctx.actor, (tx) => numbersOfTx(tx, [...new Set(parsed.data)]));
}
