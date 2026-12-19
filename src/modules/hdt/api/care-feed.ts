import 'server-only';
import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { writeAudit, writeSettingTx, type StaffContext } from '@/modules/hdc/api';
import { careDirectoryTx } from '@/modules/hdu/api/automation';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { careFeeds, careImports, careLosses } from '../schema';
import { FeedIssue, feedKinds, localDay, parseFeed, shiftDay } from '../care-prevention';
import { preventionInput, PREVENTION } from '../core/care-observation';
import { requireImporter } from './care-import';

const packet = z.strictObject({
  kind: z.enum(feedKinds),
  date: z.iso.date().regex(/^20/),
  source: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  count: z.int().min(1).max(50_000),
  file: z.instanceof(Uint8Array),
});
const confirmation = z.strictObject({
  revision: z.int().min(0), digest: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().max(300).refine((v) => !v.includes('\0')),
});
const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');

export async function setPrevention(ctx: StaffContext, input: unknown) {
  requireImporter(ctx);
  const config = parseInput(preventionInput, input);
  if (config.historyFrom && config.historyFrom > localDay(new Date())) throw new HdtError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, PREVENTION, config));
}

async function reconcile(tx: Tx, data: z.infer<typeof packet>) {
  const { kind, date, source, file, count } = data;
  const today = localDay(new Date());
  if (date > today || (kind === 'usage' && date === today)) throw new HdtError('invalid_input');
  const records = parseFeed(kind, date, file, count);
  let importId: string | null = null;
  if (kind === 'amounts') {
    const month = date.slice(0, 7);
    if (shiftDay(date, 1).slice(0, 7) === month) throw new FeedIssue(0, 'month');
    const [current] = await tx.select({ id: careImports.importId, totals: careImports.totals }).from(careImports)
      .where(eq(careImports.period, month + '-01')).orderBy(desc(careImports.revision)).limit(1);
    if (!current) throw new FeedIssue(0, 'month');
    importId = current.id;
    const losses = await tx.select({ ref: careLosses.payerRef }).from(careLosses).where(eq(careLosses.importId, importId));
    const refs = new Set(losses.map((r) => r.ref));
    for (const [i, r] of records.entries()) {
      const ref = sha(month + '/' + r.key);
      if (!refs.has(ref)) throw new FeedIssue(i + 2, 'payer_key');
      r.key = ref;
    }
    if (new Set(records.map((r) => r.key)).size !== current.totals.lost) throw new FeedIssue(0, 'coverage');
  } else {
    const clients = await careDirectoryTx(tx);
    for (const [i, r] of records.entries()) {
      const orgId = clients.get(r.key);
      if (!orgId) throw new FeedIssue(i + 2, 'organization');
      r.key = orgId;
    }
  }
  const [prev] = await tx.select({ revision: careFeeds.revision, digest: careFeeds.digest }).from(careFeeds)
    .where(and(eq(careFeeds.feedKind, kind), eq(careFeeds.snapshotOn, date)))
    .orderBy(desc(careFeeds.revision)).limit(1);
  const digest = sha(JSON.stringify([kind, date, source, count, importId, sha(file), records.map((r) => r.key)]));
  const partial = records.filter((row) => kind === 'usage' && (!row.full || row.seats == null || !row.from)).length;
  return { records, importId, view: { digest, revision: prev?.revision ?? 0, unchanged: prev?.digest === digest, count, partial } };
}

export async function checkFeed(ctx: StaffContext, input: unknown) {
  requireImporter(ctx);
  const data = parseInput(packet, input);
  return withActor(ctx.actor, async (tx) => (await reconcile(tx, data)).view);
}

export async function publishFeed(ctx: StaffContext, input: unknown, value: unknown) {
  requireImporter(ctx);
  const data = parseInput(packet, input);
  const confirm = parseInput(confirmation, value);
  return withActor(ctx.actor, async (tx) => {
    if (data.kind === 'amounts') await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${data.date.slice(0,7)},7716))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${data.kind + data.date},7717))`);
    const { records, importId, view } = await reconcile(tx, data);
    if (confirm.digest !== view.digest) throw new HdtError('changed');
    if (view.unchanged) return view;
    if (view.revision !== confirm.revision) throw new HdtError('changed');
    if (view.revision && !confirm.reason) throw new HdtError('invalid_input');
    const revision = view.revision + 1;
    const [saved] = await tx.insert(careFeeds).values({
      feedKind: data.kind, snapshotOn: data.date, revision, source: data.source, records,
      approvedBy: ctx.actor.userId, digest: view.digest, reason: view.revision ? confirm.reason : null, importId,
    }).returning({ id: careFeeds.feedId });
    await writeAudit(tx, { action: 'org.care_imported', objectType: 'metrics', objectId: saved!.id,
      diff: { feed: data.kind, date: data.date, revision, count: view.count, partial: view.partial } });
    return { ...view, revision };
  });
}
