import 'server-only';
import { and, desc, eq, gte, inArray, isNull, lt, lte, min, sql } from 'drizzle-orm';
import { orgFacts } from '@/modules/hdu/api/orgs';
import { withActor } from '@/db/with-actor';
import { assessForecast } from '../care-calibration';
import { pilotOrgIds } from './metrics/pilot';
import { FRESH_SIGN_IN_SEC, isFresh, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { dayMs, localDay, moneyByCurrency, riskAdvice, shiftDay } from '../care-prevention';
import { observeTx, preventionConfig } from '../core/care-observation';
import { careCases, careEvents, careFeeds, careImports, careOutcomes, careReminders, tickets } from '../schema';
import { careBoard, canSeeCare } from './client-care';
import { monthReport } from './care-report';
import { HdtError } from '../error';

export { checkFeed, publishFeed, setPrevention } from './care-feed';
export { renewalInterval } from '../care-calibration';
export { headers, feedKinds, type FeedKind } from '../care-prevention';

async function trend(ctx: StaffContext) {
  return withActor(ctx.actor, async (tx) => {
    const history = await tx.selectDistinctOn([careImports.period]).from(careImports)
      .orderBy(desc(careImports.period), desc(careImports.revision)).limit(12);
    const ids = history.map((r) => r.importId);
    const payments = ids.length && ctx.actor.staffRole === 'admin'
      ? await tx.selectDistinctOn([careFeeds.importId]).from(careFeeds)
        .where(and(eq(careFeeds.feedKind, 'amounts'), inArray(careFeeds.importId, ids)))
        .orderBy(careFeeds.importId, desc(careFeeds.revision)) : [];
    return history.map(({ period, revision, totals, importId }) => {
      const feed = payments.find((r) => r.importId === importId);
      return { period: period.slice(0, 7), revision, totals, amounts: feed ? moneyByCurrency(feed.records) : null };
    });
  });
}

export async function preventionDesk(ctx: StaffContext, now = new Date()) {
  const board = await careBoard(ctx, {}, now);
  const config = await preventionConfig();
  const months = await trend(ctx);
  const ids = board.orgs.map((o) => o.orgId);
  const today = localDay(now);
  const since = new Date(+now - 30 * dayMs);
  const data = await withActor(ctx.actor, async (tx) => {
    const feed = await observeTx(tx, now, config);
    const recent = await tx.select({ id: tickets.orgId }).from(tickets)
      .where(and(inArray(tickets.orgId, ids), isNull(tickets.mergedIntoId), gte(tickets.createdOn, since), lte(tickets.createdOn, now)))
      .groupBy(tickets.orgId);
    const contacts = await tx.select({ id: careEvents.orgId, last: sql<string>`max(${careEvents.eventOn})` })
      .from(careEvents).where(and(inArray(careEvents.orgId, ids), lte(careEvents.eventOn, now),
        inArray(careEvents.eventKind, ['contact','confirm']))).groupBy(careEvents.orgId);
    const cases = await tx.selectDistinctOn([careCases.orgId]).from(careCases)
      .where(and(inArray(careCases.orgId, ids), lte(careCases.detectedOn, now)))
      .orderBy(careCases.orgId, desc(careCases.detectedOn));
    const horizon = [30, 60, 90];
    const dates = [...new Set(cases.flatMap((item) => horizon.map((n) => shiftDay(localDay(item.detectedOn), n))))]
      .filter((date) => date < today);
    // Из 60 потенциально больших срезов возвращаем только статусы организаций пилота.
    const slices = !dates.length ? [] : (await tx.execute<{ day: string; key: string; paid: boolean; full: boolean }>(sql`
      with latest as (
        select distinct on (snapshot_on) snapshot_on, records from hdt_care_feeds
        where feed_kind='usage' and snapshot_on in (${sql.join(dates.map((d) => sql`${d}::date`), sql`,`)})
        order by snapshot_on desc, revision desc
      )
      select snapshot_on::text as day, p.key, p.paid, p."full"
      from latest cross join lateral jsonb_to_recordset(records) as p(key text, paid boolean, "full" boolean)
      where p.key in (${sql.join(ids.map((id) => sql`${id}`), sql`,`)})`)).rows;
    // Источник подтверждений MET1 подключается отдельной миграцией. Отсутствие
    // источника не означает отсутствие повторов. Ошибки доступа не скрываем.
    const repeatsAvailable = (await tx.execute<{ available: boolean }>(sql`
      select to_regclass('public.hdt_repeat_reviews') is not null as available`)).rows[0]!.available;
    const repeats = !repeatsAvailable || !ids.length ? [] : (await tx.execute<{ id: string; n: number }>(sql`
      select a.org_id as id, count(distinct b.ticket_id)::int as n
      from public.hdt_repeat_reviews r join hdt_tickets a on a.ticket_id=r.ticket_id
      join hdt_tickets b on b.ticket_id=r.next_id and b.org_id=a.org_id
      where r.verdict='same' and r.expires_on>${now.toISOString()}::timestamptz
        and a.merged_into_id is null and b.merged_into_id is null
        and b.created_on>=${since.toISOString()}::timestamptz and b.created_on<=${now.toISOString()}::timestamptz
        and a.org_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`,`)}) group by a.org_id`)).rows;
    const history = ctx.actor.staffRole === 'admin' ? await tx.select({
      kind: careFeeds.feedKind, day: careFeeds.snapshotOn, revision: careFeeds.revision, source: careFeeds.source,
      count: sql<number>`jsonb_array_length(${careFeeds.records})`, reason: careFeeds.reason,
    }).from(careFeeds).orderBy(desc(careFeeds.createdOn)).limit(12) : [];
    const rows = board.orgs.map((org) => {
      const obs = feed.forOrg(org.orgId);
      const open = board.rows.find((r) => r.orgId === org.orgId);
      const last = contacts.find((r) => r.id === org.orgId)?.last;
      const lastContact = last ? new Date(last) : null;
      const call = org.category === 'A' && !open && (!lastContact || lastContact < since) && !recent.some((r) => r.id === org.orgId);
      const latest = cases.find((c) => c.orgId === org.orgId);
      const follow = latest ? horizon.map((n) => {
        const date = shiftDay(localDay(latest.detectedOn), n);
        const point = slices.find((r) => r.day === date && r.key === org.orgId);
        return { n, date, state: date >= today ? 'early' : !point?.full ? 'missing' : point.paid ? 'paid' : 'unpaid' };
      }) : [];
      const signals = [...new Set([...(open?.signals ?? []), ...obs.signals])];
      const advice = riskAdvice(signals, !!obs.paid && obs.quiet !== 'unknown' && obs.drop !== 'unknown');
      return { ...org, ...obs, open, call, lastContact, follow, signals, advice,
        repeats: repeatsAvailable ? (repeats.find((r) => r.id === org.orgId)?.n ?? 0) : null };
    }).sort((a,b) => Number(!!b.open?.overdue)-Number(!!a.open?.overdue) || Number(!!b.open?.risk)-Number(!!a.open?.risk)
      || (a.step ?? 100) - (b.step ?? 100) || Number(b.call)-Number(a.call) || a.name.localeCompare(b.name));
    const { day, previous, planned, stale, oldPlan, corrected } = feed;
    return { day, previous, planned, stale, oldPlan, corrected, history, rows, repeatsAvailable };
  });
  return { ...data, months, config, enabled: board.settings.enabled,
    canExport: isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC) };
}

/** Восстанавливаем предупреждения на начало каждого месяца. Исключение задним числом ложного
 * сигнала по итогам месяца внесло бы в признак будущую информацию. */
async function observedWarnings(ctx: StaffContext, period: string, revision: number, pilot: Set<string>, historyFrom: string) {
  return withActor(ctx.actor, async (tx) => {
    const history = await tx.selectDistinctOn([careImports.period]).from(careImports)
      .where(lte(careImports.period, period + '-01')).orderBy(desc(careImports.period), desc(careImports.revision)).limit(8);
    if (history[0]?.revision !== revision) return null;
    const latest = new Date(period + '-01T00:00:00+05:00');
    const warnings = await tx.select({ org: careReminders.orgId, sent: min(careReminders.sentOn) })
      .from(careReminders).where(and(inArray(careReminders.reminderKind, ['risk_task','risk_unassigned']),
        lt(careReminders.sentOn,latest))).groupBy(careReminders.orgId,careReminders.caseId)
      .having(gte(min(careReminders.sentOn), new Date(shiftDay(history.at(-1)!.period,-30) + 'T00:00:00+05:00')));
    // Участников пилота мало. При неполной связи оценка качества для периода запрещена.
    const eligible = history.filter((r) => r.totals.linkedOpen <= pilot.size && !r.totals.unresolved);
    const payments = await tx.select({ org: careOutcomes.orgId, key: careOutcomes.payerRef, id: careOutcomes.importId,
      open: careOutcomes.paidOpen, paid: careOutcomes.paidClose }).from(careOutcomes)
      .where(inArray(careOutcomes.importId,eligible.map((r) => r.importId)));
    const series = history.map(({ importId, period: date, totals }) => {
      const from = shiftDay(date, -30);
      const start = new Date(from + 'T00:00:00+05:00'), until = new Date(date + 'T00:00:00+05:00');
      const alerts = new Set(warnings.filter((r) => r.sent && r.sent >= start && r.sent < until).map((r) => r.org));
      const flagged = new Map<string,boolean>(), all = new Set<string>(), lost = new Set<string>();
      let complete = historyFrom <= from;
      for (const row of payments) {
        if (row.id !== importId) continue;
        const warned = alerts.delete(row.org);
        if (row.open !== '1') continue;
        if (!pilot.has(row.org)) complete = false;
        all.add(row.key);
        if (row.paid === '0') lost.add(row.key);
        if (warned) flagged.set(row.key, row.paid === '0');
      }
      return { month: date.slice(0,7), complete: complete && !alerts.size && all.size > 0 && all.size === totals.linkedOpen,
        all: all.size, lost: lost.size, warned: flagged.size, hits: [...flagged.values()].filter(Boolean).length };
    });
    return { current: series[0]!, validation: assessForecast(series) };
  });
}

/** Срез только по плательщикам, с раздельным учётом смешанных филиалов и пропусков. */
export async function warningQuality(ctx: StaffContext, period: string, revision?: number) {
  const report = await monthReport(ctx, period, revision, undefined, 'prior');
  if (!report.current || !report.warnings) return null;
  const settings = await preventionConfig();
  const base = report.current.totals;
  const warnings = report.warnings;
  const since = shiftDay(period + '-01', -30);
  const pilot = new Set(await pilotOrgIds());
  const linked = await withActor(ctx.actor, (tx) => tx.select({
    orgId: careOutcomes.orgId, payer: careOutcomes.payerRef, paid: careOutcomes.paidClose,
  }).from(careOutcomes).innerJoin(careImports, eq(careImports.importId, careOutcomes.importId))
    .where(and(eq(careImports.period, period + '-01'), eq(careImports.revision, report.current!.revision),
      eq(careOutcomes.paidOpen, '1'))));
  const observed = settings.historyFrom && settings.historyFrom <= since && !base.unresolved
    ? await observedWarnings(ctx, period, report.current.revision, pilot, settings.historyFrom) : null;
  const verified = observed?.current.complete === true;
  const categories = new Map<string,string>();
  for (let offset = 0; offset < linked.length; offset += 5000) {
    const chunk = linked.slice(offset, offset + 5000);
    for (const org of await orgFacts(ctx.actor, chunk.map((r) => r.orgId))) categories.set(org.orgId, org.category ?? 'noCategory');
  }
  const payers = new Map<string, { group: string; lost: boolean }>();
  for (const item of linked) {
    const current = categories.get(item.orgId) ?? 'noCategory';
    const prev = payers.get(item.payer);
    payers.set(item.payer, { group: prev && prev.group !== current ? 'mixed' : current, lost: item.paid === '0' });
  }
  const groups = new Map<string, { base: number; lost: number }>();
  const unlinked = { base: base.paidOpen - payers.size, lost: base.lost };
  for (const { group, lost } of payers.values()) {
    const counts = groups.get(group) ?? { base: 0, lost: 0 };
    counts.base++;
    if (lost) { counts.lost++; unlinked.lost--; }
    groups.set(group, counts);
  }
  if (unlinked.base) {
    const missing = groups.get('notLinked') ?? { base: 0, lost: 0 };
    groups.set('notLinked', { base: missing.base + unlinked.base, lost: missing.lost + unlinked.lost });
  }
  return { groups, since, verified, observed: observed?.current, validation: observed?.validation,
    byDue: warnings.byDue, base, withContact: warnings.withContact, withoutContact: warnings.withoutContact };
}

export async function exportTrend(ctx: StaffContext) {
  if (!await canSeeCare(ctx)) throw new HdtError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
  const rows = await trend(ctx);
  await withActor(ctx.actor, (tx) => writeAudit(tx, { action: 'metrics.exported', objectType: 'metrics',
    objectId: 'retention', diff: { months: rows.length } }));
  return ['month,revision,paid_open,retained,lost,added,paid_close,linked_open',
    ...rows.map(({ period, revision, totals: t }) =>
      [period, revision, t.paidOpen, t.retained, t.lost, t.added, t.paidClose, t.linkedOpen].join(',')),
  ].join('\r\n');
}
