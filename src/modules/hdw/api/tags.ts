import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { closeMergedTagTx, isHdrError, lockTagPairTx } from '@/modules/hdr/api';
import { moveTicketTagsTx } from '@/modules/hdt/api/tags';
import { type TagReference, tagReferencesTx } from '../core/references';
import { HdwError } from '../error';
import { parse, requireAdmin, requireFreshAdmin } from './guards';

// Модуль hdw, слой api: слияние тегов (FR-AUTO-13; план HDR2, 1.5, решение 0668). Живёт здесь, потому что тег называют
// правила и макросы этого модуля: о них не знают ни справочник (hdr), ни обращения (hdt).

const mergeInput = z.strictObject({ from: z.uuid(), to: z.uuid() }).refine((value) => value.from !== value.to);

export type { TagReference };
export type TagMerge = { ok: true; tickets: number } | { ok: false; used: TagReference[] };

/** Правила и макросы, которые называют тег в условиях или действиях. Только администратор. */
export async function tagReferences(ctx: StaffContext, tagId: unknown): Promise<TagReference[]> {
  requireAdmin(ctx);
  const id = parse(z.uuid(), tagId);
  return withActor(ctx.actor, (tx) => tagReferencesTx(tx, id));
}

/**
 * Объединить тег с другим одной транзакцией: обращения исходного тега получают целевой, исходный удаляется, журнал
 * пишет, сколько обращений перешло. Тег назван в правиле или макросе: ничего не меняется, ответ называет их.
 */
export async function mergeTags(ctx: StaffContext, input: unknown): Promise<TagMerge> {
  requireFreshAdmin(ctx);
  const { from, to } = parse(mergeInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const pair = await lockTagPairTx(tx, from, to);
      const used = await tagReferencesTx(tx, from);
      if (used.length > 0) return { ok: false as const, used };
      const tickets = await moveTicketTagsTx(tx, ctx.actor, from, to);
      await closeMergedTagTx(tx, pair, tickets);
      return { ok: true as const, tickets };
    });
  } catch (error) {
    if (isHdrError(error) && error.code === 'not_found') throw new HdwError('not_found');
    throw error;
  }
}
