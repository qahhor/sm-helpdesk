import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { solutionNumbersTx } from './refs';

// Модуль hdk, слой api: номера решений и статей по идентификаторам для строк журнала аудита (UX7, решение 3 плана, А4):
// журнал знает только идентификатор статьи. Под актором сотрудника: что ему не видно по RLS, номера не получит.

const ids = z.array(z.uuid()).max(500);

export async function articleNumbersForStaff(ctx: StaffContext, articleIds: readonly string[]): Promise<Map<string, number>> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = ids.safeParse(articleIds);
  if (!parsed.success) throw new HdkError('invalid_input');
  if (parsed.data.length === 0) return new Map();
  return withActor(ctx.actor, (tx) => solutionNumbersTx(tx, [...new Set(parsed.data)]));
}
