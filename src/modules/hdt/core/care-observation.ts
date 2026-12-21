import 'server-only';
import { and, desc, eq, lte } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { readSetting } from '@/modules/hdc/api';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { compareUsage, dayMs, dueStep, localDay, shiftDay, type FeedRow } from '../care-prevention';
import { careCalendar, careFeeds } from '../schema';
import { activeCareTx, type CareTeam } from './client-care';

export const PREVENTION = 'care.prevention';
export const preventionInput = z.strictObject({ seats: z.boolean(), logins: z.boolean(), calendar: z.boolean(), historyFrom: z.iso.date().optional() });
export async function preventionConfig() {
  const config = preventionInput.safeParse(await readSetting(PREVENTION));
  return config.success ? config.data : { seats: false, logins: false, calendar: false, historyFrom: undefined };
}

async function snapshot(tx: Tx, kind: 'usage' | 'schedule', date: string, exact = false) {
  const [row] = await tx.select().from(careFeeds).where(and(eq(careFeeds.feedKind, kind),
    exact ? eq(careFeeds.snapshotOn, date) : lte(careFeeds.snapshotOn, date)))
    .orderBy(desc(careFeeds.snapshotOn), desc(careFeeds.revision)).limit(1);
  return { day: row?.snapshotOn, revision: row?.revision, count: row?.records.length ?? 0,
    data: new Map<string, FeedRow>(row?.records.map((r) => [r.key, r])) };
}

/** Один набор на весь обход. Дневная активность за вчера, более старый показываем только как историю. */
export async function observeTx(tx: Tx, now: Date, config: z.infer<typeof preventionInput>) {
  const today = localDay(now);
  const expected = shiftDay(today, -1);
  const baseline = shiftDay(expected, -30);
  const current = await snapshot(tx, 'usage', expected);
  const prior = await snapshot(tx, 'usage', baseline, true);
  const schedule = await snapshot(tx, 'schedule', today);
  const stale = !current.day || current.day < shiftDay(today, -1);
  const oldPlan = !schedule.day || schedule.day < shiftDay(today, -7);
  return {
    expected, baseline, day: current.day, previous: prior.day, planned: schedule.day, stale, oldPlan,
    corrected: (current.revision ?? 0) > 1 || (prior?.revision ?? 0) > 1,
    forOrg(id: string) {
      const row = current.data.get(id), before = prior?.data.get(id), plan = schedule.data.get(id);
      const observed = compareUsage(current.day ?? today, stale ? undefined : row, before);
      const flags = observed.signals.filter((s) => s === 'licences_drop' ? config.seats : config.logins);
      const days = !oldPlan && plan?.due ? (Date.parse(plan.due) - Date.parse(today)) / dayMs : null;
      const step = days == null ? null : dueStep(days, plan?.status);
      const issues: ('usage' | 'partial' | 'baseline' | 'history' | 'schedule' | 'plan' | 'places')[] = [];
      if (config.seats || config.logins) {
        if (stale || !row) issues.push('usage');
        else if (!row.full) issues.push('partial');
        else if (row.paid) {
          if (config.seats && row.seats == null) issues.push('places');
          if (config.seats && (!before?.full || (before.paid && before.seats == null))) issues.push('baseline');
          if (config.logins && observed.quiet === 'unknown') issues.push('history');
        }
      }
      if (config.calendar && (oldPlan || !plan)) issues.push(oldPlan ? 'schedule' : 'plan');
      return { ...observed, issues, flags, days, step, due: plan?.due, planState: plan?.status,
        current: row?.seats, prior: before?.seats, login: row?.login, paid: !stale && row?.full && row.paid,
        change: observed.drop !== 'unknown' && before?.seats && row?.seats != null
          ? Math.round((row.seats / before.seats - 1) * 1000) / 10 : null,
        evidence: flags.map((kind) => ({
          kind, key: kind,
          stats: { version: 1, day: current.day, priorDay: prior?.day,
            seats: row?.seats, prior: before?.seats, lastLogin: row?.login, from: row?.from },
        })) };
    },
  };
}

export async function calendarTx(tx: Tx, orgId: string, team: CareTeam, due: string, step: number) {
  const item = await activeCareTx(tx, orgId);
  // Уже назначенный контакт до продления закрывает этот шаг календаря.
  const planned = item?.nextDueOn ?? (!item?.contactedOn ? item?.contactDueOn : null);
  if (planned && localDay(planned) <= due) return;
  const owner = item?.ownerId && team.owners.includes(item.ownerId) ? item.ownerId : team.duty;
  for (const recipientId of owner ? [owner] : team.supervisors) {
    const [sent] = await tx.insert(careCalendar).values({ orgId, recipientId, dueOn: due, daysBefore: step })
      .onConflictDoNothing().returning({ id: careCalendar.calendarId });
    if (sent) await notifyTx(tx, { userId: recipientId, kind: 'care_reminder',
      payload: { reason: 'renewal_due', org: orgId, due } });
  }
}
