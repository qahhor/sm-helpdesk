import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdpError } from '../error';
import { problemNumbersTx } from './agent-drafts';

// Модуль hdp, слой api: номера проблем по идентификаторам для строк журнала аудита (UX7, решение 3 плана, А4): журнал
// знает только идентификатор проблемы. Под актором сотрудника: что ему не видно по RLS, номера не получит.

const ids = z.array(z.uuid()).max(500);

export async function problemNumbersForStaff(ctx: StaffContext, problemIds: readonly string[]): Promise<Map<string, number>> {
  if (ctx?.actor?.type !== 'staff') throw new HdpError('forbidden');
  const parsed = ids.safeParse(problemIds);
  if (!parsed.success) throw new HdpError('invalid_input');
  if (parsed.data.length === 0) return new Map();
  return withActor(ctx.actor, (tx) => problemNumbersTx(tx, parsed.data));
}
