import 'server-only';
import { and, count, desc, eq, inArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { ticketSearchNumber } from '@/lib/ticket-ref';
import { devTicketRefTx } from '@/modules/hdt/api/dev-tasks';
import { releaseTaskRefsTx } from '@/modules/hdw/api/release-sources';
import { containsText } from '@/db/contains';
import { searchText } from '@/db/search';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { KB_AUDIENCES } from '../pref';
import { releaseLinks, releaseItems, releaseItemTranslations, releases, releaseTranslations } from '../release-schema';
import { canEditReleases } from './release-editor';

const PAGE_SIZE = 30;
const filters = z.strictObject({
  q: z.string().trim().max(200).default(''),
  state: z.enum(['draft', 'published', 'all']).default('all'),
  audience: z.enum(KB_AUDIENCES).optional(),
  moduleId: z.uuid().optional(),
  kind: z.enum(['new', 'improved', 'fixed']).optional(),
  page: z.number().int().min(0).max(10000).default(0),
});

// Отдельные подзапросы по переводам и пунктам не размножают строки при нескольких совпадениях.
async function search(tx: Tx, word: string) {
  const number = ticketSearchNumber(word);
  const ticket = number ? await devTicketRefTx(tx, number) : null;
  const tr = releaseTranslations;
  const it = releaseItemTranslations;
  return or(
    containsText(releases.version, word),
    inArray(releases.releaseId, tx.select({ id: releaseLinks.releaseId }).from(releaseLinks)
      .where(or(inArray(releaseLinks.devTaskId, releaseTaskRefsTx(tx, word)), ticket ? eq(releaseLinks.ticketId, ticket.ticketId) : undefined))),
    inArray(releases.releaseId, tx.select({ id: tr.releaseId }).from(tr)
      .where(or(searchText(tr.title, word), searchText(tr.intro, word)))),
    inArray(releases.releaseId, tx.select({ id: releaseItems.releaseId }).from(releaseItems)
      .innerJoin(it, eq(it.itemId, releaseItems.itemId)).where(searchText(it.text, word))),
  );
}

export async function listEditorReleases(ctx: StaffContext, input: unknown = {}) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = filters.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  return withActor(ctx.actor, async tx => {
    const words = data.q.split(/\s+/u).filter(Boolean);
    if (words.length > 8) words.splice(7, words.length, words.slice(7).join(' '));
    const match = and(
      data.audience && eq(releases.audience, data.audience),
      data.moduleId ? sql`${data.moduleId}::uuid = any(${releases.moduleIds})` : undefined,
      data.kind && inArray(releases.releaseId, tx.select({ id: releaseItems.releaseId }).from(releaseItems).where(eq(releaseItems.kind, data.kind))),
      ...await Promise.all(words.map(word => search(tx, word))),
    );
    const groups = await tx.select({ state: releases.status, n: count() }).from(releases).where(match).groupBy(releases.status);
    const counts = { draft: 0, published: 0, all: 0 };
    for (const group of groups) {
      counts[group.state] = group.n;
      counts.all += group.n;
    }
    // В подзапросах SELECT нужен явный префикс внешней таблицы. Для одного FROM Drizzle снимает
    // квалификатор колонки, и PostgreSQL иначе сравнивает внутренний release_id с самим собой.
    const items = await tx.select({
      releaseId: releases.releaseId, version: releases.version, revision: releases.revision, status: releases.status,
      audience: releases.audience, releasedAt: releases.releasedAt, moduleIds: releases.moduleIds,
      titles: sql<Record<string, string>>`coalesce((select jsonb_object_agg(t.locale,t.title) from hdk_release_translations t
        where t.release_id=hdk_releases.release_id and btrim(t.title)<>''),'{}')`,
      tasks: sql<number>`(select count(dev_task_id)::int from hdk_release_links l where l.release_id=hdk_releases.release_id)`,
      tickets: sql<number>`(select count(ticket_id)::int from hdk_release_links l where l.release_id=hdk_releases.release_id)`,
      total: sql<number>`(select count(*)::int from hdk_release_items i where i.release_id=hdk_releases.release_id)`,
    }).from(releases).where(and(match, data.state === 'all' ? undefined : eq(releases.status, data.state)))
      .orderBy(desc(releases.releasedAt), desc(releases.releaseId)).limit(PAGE_SIZE).offset(data.page * PAGE_SIZE);
    return { items, counts, hasMore: (data.page + 1) * PAGE_SIZE < counts[data.state] };
  });
}
