import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { clientReleaseInput, listReleaseInput, releaseDetailTx, releaseListTx, type ReleaseView } from '../core/release-reader';
import { HdkError } from '../error';
import { PRODUCT_VERSION_PATTERN } from '../pref';

export type { ReleaseItem, ReleaseSummary, ReleaseView } from '../core/release-reader';
type Client = Pick<ClientContext, 'actor'>;
function clientInput<T>(ctx: Client, schema: z.ZodType<T>, input: unknown): T {
  if (ctx.actor.type !== 'client') throw new HdkError('forbidden');
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}
const readInput = z.strictObject({ version: z.string().regex(PRODUCT_VERSION_PATTERN) });

export async function unreadReleaseCount(ctx: Client) {
  if (ctx.actor.type !== 'client') throw new HdkError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const result = await tx.execute<{ count: number }>(sql`select count(*)::int as count from hdk_releases r
      where r.status = 'published' and exists (select 1 from hdk_release_translations t where t.release_id = r.release_id and btrim(t.title) <> '')
        and not exists (select 1 from hdk_release_reads rd where rd.release_id=r.release_id and rd.user_id=${ctx.actor.userId}::uuid)`);
    return result.rows[0]!.count;
  });
}

async function markReadTx(tx: Tx, userId: string, version: string) {
  await tx.execute(sql`insert into hdk_release_reads (user_id,release_id)
    select ${userId}::uuid, release_id from hdk_releases where version = ${version} and status = 'published' on conflict do nothing`);
}

export async function clientReleases(ctx: Client, input: unknown) {
  const { locale } = clientInput(ctx, listReleaseInput, input);
  return withActor(ctx.actor, async (tx) => {
    const items = await releaseListTx(tx, ctx.actor, locale);
    const result = await tx.execute(sql`select 1 from hdk_release_subscriptions where user_id = ${ctx.actor.userId}::uuid`);
    return { items, unread: items.filter((item) => !item.read).length, subscribed: result.rows.length > 0 };
  });
}

/** Предварительная загрузка страницы кабинета не меняет статус выпуска. */
export async function clientReleasePreview(ctx: Client, input: unknown): Promise<ReleaseView | null> {
  const parsed = clientInput(ctx, clientReleaseInput, input);
  return withActor(ctx.actor, (tx) => releaseDetailTx(tx, ctx.actor, parsed));
}

export async function markReleaseRead(ctx: Client, input: unknown) {
  const { version } = clientInput(ctx, readInput, input);
  await withActor(ctx.actor, (tx) => markReadTx(tx, ctx.actor.userId, version));
}

export async function clientRelease(ctx: Client, input: unknown): Promise<ReleaseView | null> {
  const parsed = clientInput(ctx, clientReleaseInput, input);
  return withActor(ctx.actor, async (tx) => {
    const item = await releaseDetailTx(tx, ctx.actor, parsed);
    if (!item) return null;
    await markReadTx(tx, ctx.actor.userId, item.version);
    return { ...item, read: true };
  });
}

export async function setReleaseSubscription(ctx: Client, input: unknown): Promise<void> {
  const { subscribed } = clientInput(ctx, z.strictObject({ subscribed: z.boolean() }), input);
  await withActor(ctx.actor, (tx) => tx.execute(subscribed
    ? sql`insert into hdk_release_subscriptions (user_id) values (${ctx.actor.userId}::uuid) on conflict do nothing`
    : sql`delete from hdk_release_subscriptions where user_id = ${ctx.actor.userId}::uuid`));
}
