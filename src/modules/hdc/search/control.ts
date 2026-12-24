import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { writeAudit } from '../audit';
import { HdcError } from '../error';
import { enqueueReindexTx } from '../jobs';
import { consumeRateLimit } from '../rate-limit';
import { searchOutbox } from '../schema';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '../staff-session';
import { SEARCH_SETTING_CODES } from './config';
import { searchQueueState } from './sync';
import { SEARCH_COLLECTIONS, type SearchCollection } from './types';

const requestSchema = z.discriminatedUnion('task', [
  z.strictObject({ task: z.literal('sync') }),
  z.strictObject({ task: z.literal('reindex'), collection: z.enum(SEARCH_COLLECTIONS), confirm: z.literal(true) }),
]);
const jobState = z.enum(['created', 'active', 'retry', 'completed', 'cancelled', 'failed']);
type Rebuild = { state: z.infer<typeof jobState>; collections: SearchCollection[] };
export type SearchIndexSnapshot = {
  provider: 'postgres' | 'typesense' | 'stub';
  queue: Awaited<ReturnType<typeof searchQueueState>> | null;
  rebuild: Rebuild | null;
};

function requireAdmin(ctx: StaffContext) {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdcError('forbidden');
}

// Приоритет у незавершённой задачи. Данные pg-boss за пределы модуля не передаём.
async function lastRebuild(tx: Tx): Promise<Rebuild | null> {
  const result = await tx.execute<{ state: string; names: string | null }>(sql`
    select state::text, data->>'collections' as names from pgboss.job
    where name = 'search.reindex'
    order by (state in ('created','active','retry')) desc, created_on desc limit 1
  `);
  const row = result.rows[0];
  if (!row) return null;
  const names = row.names?.split(',') ?? [];
  return { state: jobState.parse(row.state), collections: SEARCH_COLLECTIONS.filter(name => names.includes(name)) };
}

/** Только наблюдение, как в ops-watch. Никаких строк отдельных организаций, URL или ключей Typesense. */
export async function searchIndexSnapshot(ctx: StaffContext): Promise<SearchIndexSnapshot> {
  requireAdmin(ctx);
  const provider = env.SEARCH_PROVIDER;
  if (provider !== 'typesense') return { provider, queue: null, rebuild: null };
  const [queue, rebuild] = await Promise.all([
    searchQueueState({ type: 'system', job: 'search.monitor' }).catch(() => null),
    withActor(ctx.actor, lastRebuild).catch(() => undefined),
  ]);
  if (rebuild === undefined) return { provider, queue: null, rebuild: null };
  return { provider, queue, rebuild };
}

/** Портал только ставит задания. Запись в Typesense остаётся за фоновым процессом. */
export async function requestSearchIndex(ctx: StaffContext, input: unknown): Promise<void> {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdcError('stale_session');
  const parsed = requestSchema.safeParse(input);
  if (env.SEARCH_PROVIDER !== 'typesense' || !parsed.success) throw new HdcError('invalid_input');
  const data = parsed.data;
  const rate = await consumeRateLimit('search:manual:' + data.task, { limit: 1, windowSec: 60 });
  if (!rate.allowed) throw new HdcError('rate_limited');
  await withActor(ctx.actor, async tx => {
    if (data.task === 'sync') {
      // Конфигурацию повторно прочитает worker. Текст в форме и сохранённые настройки не перезаписываем.
      const codes = Object.values(SEARCH_SETTING_CODES);
      await tx.insert(searchOutbox).values(codes.map(entityId => ({ entityKind: 'config' as const, entityId })));
      await writeAudit(tx, { action: 'search.sync_requested', objectType: 'search', objectId: 'config', diff: { sets: codes.length } });
      return;
    }
    const previous = await lastRebuild(tx);
    if (previous && ['created', 'active', 'retry'].includes(previous.state)) throw new HdcError('rate_limited');
    if (!await enqueueReindexTx(tx, data.collection)) throw new HdcError('rate_limited');
    await writeAudit(tx, { action: 'search.reindex_requested', objectType: 'search', objectId: data.collection, diff: { collection: data.collection } });
  });
}
