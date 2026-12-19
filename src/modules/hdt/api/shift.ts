import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { triageTopicMatch } from '@/modules/hda/api/topic-match';
import { writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { listAssignableStaff, type StaffContext } from '@/modules/hdu/api';
import { lockDistribution } from '../core/capacity';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { TICKET_SOURCES } from '../pref';
import { channelLimits, topics } from '../schema';

const setting = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('limit'), userId: z.uuid(), source: z.enum(TICKET_SOURCES), capacity: z.number().int().min(0).max(500) }),
  z.strictObject({ kind: z.literal('topic'), name: z.string().overwrite(cleanUserText).trim().min(1).max(80),
    terms: z.string().overwrite(cleanUserText).trim().max(350).refine((v) => {
      const parts = v.split(',');
      return parts.length <= 10 && parts.every((term) => term.trim().length >= 2);
    }) }),
  z.strictObject({ kind: z.literal('remove'), id: z.uuid() }),
]);

function supervisor(ctx: StaffContext) {
  const actor = ctx.actor;
  if (actor.type !== 'staff' || (actor.staffRole !== 'admin' && actor.staffRole !== 'care')) throw new HdtError('forbidden');
  return actor;
}

export async function shiftBoard(ctx: StaffContext) {
  const actor = supervisor(ctx);
  const staff = actor.staffRole === 'admin' ? await listAssignableStaff(ctx) : [];
  return withActor(actor, async (tx) => ({
    staff,
    topics: await tx.select({ id: topics.topicId, name: topics.name, terms: topics.terms }).from(topics)
      .where(eq(topics.ownerId, actor.userId)).orderBy(topics.name),
    limits: actor.staffRole === 'admin' ? await tx.select({
      userId: channelLimits.userId, source: channelLimits.source, capacity: channelLimits.capacity,
      load: sql<number>`(select count(*)::int from hdt_tickets t where t.assignee_id = ${channelLimits.userId}
        and t.source = ${channelLimits.source} and t.status not in ('resolved','closed'))`,
    }).from(channelLimits).orderBy(channelLimits.source, channelLimits.userId) : [],
  }));
}

export async function editShift(ctx: StaffContext, raw: unknown): Promise<string | null> {
  const actor = supervisor(ctx);
  const input = parseInput(setting, raw);
  if (input.kind === 'limit' && (actor.staffRole !== 'admin' || (input.capacity > 0 &&
    !(await listAssignableStaff(ctx)).some((user) => user.userId === input.userId)))) throw new HdtError('forbidden');
  return withActor(actor, async (tx) => {
    if (input.kind === 'limit') {
      const { userId, source, capacity } = input;
      await lockDistribution(tx);
      if (capacity === 0) {
        await tx.delete(channelLimits).where(and(eq(channelLimits.userId, userId), eq(channelLimits.source, source)));
      } else {
        await tx.insert(channelLimits).values({ userId, source, capacity }).onConflictDoUpdate({
          target: [channelLimits.userId, channelLimits.source], set: { capacity },
        });
      }
      await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'hdt.channel_limit', diff: { userId, source, capacity } });
      return null;
    }
    const [row] = input.kind === 'remove'
      ? await tx.delete(topics).where(and(eq(topics.ownerId, actor.userId), eq(topics.topicId, input.id))).returning({ id: topics.topicId })
      : await tx.insert(topics).values({ ownerId: actor.userId, name: input.name, terms: input.terms })
        .onConflictDoNothing().returning({ id: topics.topicId });
    if (!row) throw new HdtError('invalid_input');
    await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'hdt.topic', diff: { id: row.id, kind: input.kind } });
    return input.kind === 'remove' ? null : row.id;
  });
}

// Два равных скользящих окна. Одно обращение учитывается единожды, даже при нескольких совпавших сообщениях.
export async function topicReport(ctx: StaffContext, raw: unknown) {
  const actor = supervisor(ctx);
  const id = parseInput(z.uuid(), raw);
  return withActor(actor, async (tx) => {
    const [topic] = await tx.select({ name: topics.name, terms: topics.terms }).from(topics)
      .where(and(eq(topics.topicId, id), eq(topics.ownerId, actor.userId)));
    if (!topic) throw new HdtError('not_found');
    const words = sql`array[${sql.join(topic.terms.split(',').map((term) => sql`${term.trim()}`), sql`, `)}]::text[]`;
    const matches = (expression: ReturnType<typeof sql>) => sql`exists
      (select 1 from unnest(${words}) term where strpos(lower(${expression}), lower(term)) > 0)`;
    const found = await tx.execute<{ number: string; title: string; ai: boolean; recent: boolean; total: number; previous: number }>(sql`
      with results as materialized (
        select t.number, t.title, t.created_on, t.created_on >= now() - interval '7 days' as recent,
          case when ${matches(sql`concat_ws(' ',t.title,t.description)`)} or exists (
              select 1 from hdt_ticket_messages m where m.ticket_id=t.ticket_id and m.org_id=t.org_id
              and m.author_type='client' and not m.is_internal and ${matches(sql`m.body`)}
            ) then false
            when ${triageTopicMatch(sql`t.ticket_id`, words)} then true end as ai
        from hdt_tickets t where t.created_on >= now() - interval '14 days' and t.created_on <= now()
      )
      select number, title, ai, recent, (count(*) filter (where recent) over ())::int as total,
        (count(*) filter (where not recent) over ())::int as previous
      from results where ai is not null order by created_on desc, number desc limit 20`);
    return { ...topic, current: found.rows[0]?.total ?? 0, previous: found.rows[0]?.previous ?? 0,
      tickets: found.rows.map(({ number, title, recent, ai }) => ({ number: Number(number), title, recent, ai })) };
  });
}
