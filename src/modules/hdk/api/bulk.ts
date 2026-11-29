import 'server-only';
import { and, eq } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { bulkAddTagTx, bulkMoveTx, type BulkResult, bulkSendToVerificationTx, bulkSetOwnerTx } from '../core/bulk';
import { spaceByCodeTx } from '../core/spaces';
import { tagsTx } from '../core/tags';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, BULK_MAX, SPACE_CODE_PATTERN } from '../pref';
import { kbSections } from '../schema';

// Модуль hdk, слой api: массовые действия списка статей (веха K2, задача 8; KB-55; решение 20 плана K2, решение 0215).
// Перенести, сменить владельца, добавить тег: до 200 статей за раз, одной транзакцией, права по каждой статье (код и
// база). "На проверку актуальности" ждёт колонок актуальности (задача 5, поток В), "выгрузить раздел" экспорта K7.

export type { BulkResult } from '../core/bulk';

const numbers = z
  .array(z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX))
  .min(1)
  .max(BULK_MAX)
  .transform((list) => [...new Set(list)]);

const moveInput = z.strictObject({ numbers, spaceCode: z.string().regex(SPACE_CODE_PATTERN), sectionId: z.uuid().nullable() });
const ownerInput = z.strictObject({ numbers, ownerId: z.uuid() });
const tagInput = z.strictObject({ numbers, tagId: z.uuid() });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

async function run(ctx: StaffContext, fn: (tx: Tx) => Promise<BulkResult>): Promise<BulkResult> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return withActor(ctx.actor, fn);
}

/** Перенести статьи в пространство и раздел (решение 14 плана K2): раздел только этого пространства. */
export async function bulkMove(ctx: StaffContext, input: unknown): Promise<BulkResult> {
  const data = parse(moveInput, input);
  return run(ctx, async (tx) => {
    const space = await spaceByCodeTx(tx, data.spaceCode);
    if (!space) throw new HdkError('not_found');
    if (data.sectionId) {
      const [section] = await tx
        .select({ id: kbSections.sectionId })
        .from(kbSections)
        .where(and(eq(kbSections.sectionId, data.sectionId), eq(kbSections.spaceId, space.spaceId)))
        .limit(1);
      if (!section) throw new HdkError('invalid_input');
    }
    return bulkMoveTx(tx, { numbers: data.numbers, target: { spaceId: space.spaceId, code: space.code, maxAudience: space.maxAudience }, sectionId: data.sectionId });
  });
}

/** Сменить владельца статей: владелец с уровнем автора в пространстве каждой статьи. */
export async function bulkSetOwner(ctx: StaffContext, input: unknown): Promise<BulkResult> {
  const data = parse(ownerInput, input);
  return run(ctx, (tx) => bulkSetOwnerTx(tx, { numbers: data.numbers, ownerId: data.ownerId, userId: ctx.actor.userId }));
}

/** Добавить статьям тег; тег должен быть виден сотруднику. */
export async function bulkAddTag(ctx: StaffContext, input: unknown): Promise<BulkResult> {
  const data = parse(tagInput, input);
  return run(ctx, async (tx) => {
    if ((await tagsTx(tx, [data.tagId])).length !== 1) throw new HdkError('invalid_input');
    return bulkAddTagTx(tx, { numbers: data.numbers, tagId: data.tagId });
  });
}

/** Отправить статьи на проверку актуальности (KB-55): публикующий пространства каждой статьи. */
export async function bulkSendToVerification(ctx: StaffContext, input: unknown): Promise<BulkResult> {
  const data = parse(z.strictObject({ numbers }), input);
  return run(ctx, (tx) => bulkSendToVerificationTx(tx, { numbers: data.numbers, userId: ctx.actor.userId }));
}
