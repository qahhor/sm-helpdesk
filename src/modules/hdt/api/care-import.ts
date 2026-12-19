import 'server-only';
import { createHash } from 'node:crypto';
import { and, desc, eq, notExists, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { careDirectoryTx } from '@/modules/hdu/api/automation';
import { previewCareMonth, type MonthLink } from '../care-month';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { careImports, careLosses, careOutcomes } from '../schema';

export const monthKey = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
const count = z.int().min(0).max(50000);
const bytes = z.instanceof(Uint8Array);
const packageInput = z.strictObject({
  period: monthKey,
  source: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  asOf: z.iso.date(),
  control: z.strictObject({ rows: count, links: count, paidOpen: count, paidClose: count, renewals: count.optional() }),
  portfolio: bytes,
  links: bytes,
  renewals: bytes.optional(),
});
const confirmationInput = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  revision: z.int().nonnegative(),
  restore: z.int().positive().optional(),
  reason: z
    .string()
    .trim()
    .max(300)
    .refine((s) => !s.includes('\0')),
});
const sha = (s: Uint8Array | string) => createHash('sha256').update(s).digest('hex');

export function requireImporter(ctx: StaffContext) {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
}

function validate(input: unknown) {
  const data = parseInput(packageInput, input);
  const today = new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(Number(data.period.slice(0, 4)), Number(data.period.slice(5)), 0))
    .toISOString()
    .slice(0, 10);
  if (data.asOf < last || data.asOf > today || last >= today) throw new HdtError('invalid_input');
  return data;
}

async function reconcile(tx: Tx, data: z.infer<typeof packageInput>) {
  const clients = await careDirectoryTx(tx);
  const matched: MonthLink[] = [];
  const departed: Omit<MonthLink, 'pair'>[] = [];
  const totals = previewCareMonth({ ...data, clients }, matched, departed);
  if (totals.status === 'rejected') return totals;
  const { period, asOf, source, control } = data;
  const [prev] = await tx
    .select({ digest: careImports.digest, revision: careImports.revision })
    .from(careImports)
    .where(eq(careImports.period, period + '-01'))
    .orderBy(desc(careImports.revision))
    .limit(1);
  const rows = matched.map(({ pair, key, payer }) => ({
    orgId: clients.get(pair)!,
    payerRef: sha(period + '/' + key),
    paidOpen: payer.open,
    paidClose: payer.close,
    reasonCode: payer.open === '1' && payer.close === '0' ? payer.reason : null,
    dueOn: payer.renewal?.dueOn ?? null,
    renewal: payer.renewal?.result ?? null,
  }));
  // Повторная проверка также обнаруживает смену организации у той же внешней пары.
  const digest = sha(
    JSON.stringify([
      period,
      asOf,
      source,
      control,
      sha(data.portfolio),
      sha(data.links),
      data.renewals ? sha(data.renewals) : null,
      rows.map((r) => r.orgId),
    ]),
  );
  const losses = departed.map(({ key, payer }) => ({
    payerKey: key,
    payerRef: sha(period + '/' + key),
    hubScope: payer.scope,
    reasonCode: payer.reason,
    dueOn: payer.renewal?.dueOn ?? null,
    renewal: payer.renewal?.result ?? null,
  }));
  // В старой публикации не было кодов. Только точное совпадение файлов и привязок
  // позволяет дополнить её, включая уже заменённую версию.
  const [legacy] =
    prev && losses.length
      ? await tx
          .select({ id: careImports.importId, revision: careImports.revision })
          .from(careImports)
          .where(
            and(
              eq(careImports.period, period + '-01'),
              eq(careImports.digest, digest),
              notExists(
                tx
                  .select({ id: careLosses.lossId })
                  .from(careLosses)
                  .where(eq(careLosses.importId, careImports.importId)),
              ),
            ),
          )
          .orderBy(desc(careImports.revision))
          .limit(1)
      : [];
  return {
    status: totals.status,
    losses,
    legacy,
    rows,
    totals,
    digest,
    revision: prev?.revision ?? 0,
    unchanged: prev?.digest === digest,
  };
}

export async function previewMonth(ctx: StaffContext, input: unknown) {
  requireImporter(ctx);
  const data = validate(input);
  return withActor(ctx.actor, async (tx) => {
    const result = await reconcile(tx, data);
    if (result.status === 'rejected') return result;
    const { totals, digest, revision, unchanged } = result;
    return { ...totals, digest, revision, unchanged, restore: result.legacy?.revision };
  });
}

export async function publishMonth(ctx: StaffContext, input: unknown, confirmation: unknown) {
  requireImporter(ctx);
  const data = validate(input);
  const confirm = parseInput(confirmationInput, confirmation);
  return withActor(ctx.actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${data.period},7716))`);
    const result = await reconcile(tx, data);
    if (result.status !== 'final') throw new HdtError('invalid_input');
    if (result.digest !== confirm.digest) throw new HdtError('changed');
    if (result.unchanged && !result.legacy) return { revision: result.revision, unchanged: true };
    if (confirm.revision !== result.revision || confirm.restore !== result.legacy?.revision)
      throw new HdtError('changed');
    if (result.revision && !result.legacy && !confirm.reason) throw new HdtError('invalid_input');
    const revision = result.legacy?.revision ?? result.revision + 1;
    let importId = result.legacy?.id;
    if (!importId) {
      const [created] = await tx
        .insert(careImports)
        .values({
          period: data.period + '-01',
          source: data.source,
          asOf: data.asOf,
          controls: data.control,
          totals: result.totals,
          approvedBy: ctx.actor.userId,
          revision,
          digest: result.digest,
          reason: result.revision ? confirm.reason : null,
        })
        .returning({ id: careImports.importId });
      if (!created) throw new HdtError('changed');
      importId = created.id;
      for (let i = 0; i < result.rows.length; i += 500) {
        await tx
          .insert(careOutcomes)
          .values(result.rows.slice(i, i + 500).map((row) => ({ ...row, importId: created.id })));
      }
    }
    const target = importId;
    for (let i = 0; i < result.losses.length; i += 500) {
      await tx.insert(careLosses).values(result.losses.slice(i, i + 500).map((row) => ({ ...row, importId: target })));
    }
    await writeAudit(tx, {
      action: 'org.care_imported',
      objectType: 'metrics',
      objectId: target,
      diff: {
        restored: !!result.legacy,
        period: data.period,
        revision,
        rows: result.totals.rows,
        links: result.totals.links,
        lost: result.totals.lost,
      },
    });
    return { revision, unchanged: false, restored: !!result.legacy };
  });
}
