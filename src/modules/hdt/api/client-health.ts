import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { orgFacts } from '@/modules/hdu/api/orgs';
import { CLIENT_HEALTH_DAYS, CLIENT_HEALTH_NPS_DAYS, type ClientFlag, clientFlags, type ClientHealthStats } from '../client-health';
import { type ClientHealthRow, clientHealthTx } from '../core/metrics';
import { npsDetractorsByOrgTx } from '../core/nps';
import { HdtError } from '../error';
import { canSeeBreakdown } from './metrics';

// Модуль hdt, слой api: качество работы с клиентом (план SQ1, шаг SQ1-6; решение 0426). Счёт за 180 дней по дате
// создания обращений, NPS за 90 дней. Видят те, кому открыт срез по организациям (Customer Care, продукт,
// администратор, руководители линий). Признаки из данных, без ручных ярлыков; модели AI ничего не передаётся.

const DAY = 86_400_000;
/** Организаций в расчёте списка. */
export const CLIENT_HEALTH_ORG_CAP = 5000;
/** Строк в списке "нужно внимание". */
export const CLIENT_ATTENTION_LIMIT = 200;

export type ClientHealth = ClientHealthStats & { flags: ClientFlag[] };

function statsOf(row: ClientHealthRow | undefined, nps: { answers: number; detractors: number } | undefined): ClientHealthStats {
  return {
    created: row?.created ?? 0,
    urgent: row?.urgent ?? 0,
    rated: row?.rated ?? 0,
    csatAverage: row?.csatAverage ?? null,
    low: row?.low ?? 0,
    reopened: row?.reopened ?? 0,
    slaDecided: (row?.firstResponseTotal ?? 0) + (row?.resolutionTotal ?? 0),
    slaBreached: (row?.firstResponseTotal ?? 0) - (row?.firstResponseOk ?? 0) + (row?.resolutionTotal ?? 0) - (row?.resolutionOk ?? 0),
    npsAnswers: nps?.answers ?? 0,
    npsDetractors: nps?.detractors ?? 0,
  };
}

const windows = (now: Date) => ({ range: { from: new Date(now.getTime() - CLIENT_HEALTH_DAYS * DAY), to: now }, npsSince: new Date(now.getTime() - CLIENT_HEALTH_NPS_DAYS * DAY) });

/** Карточка организации: счёт за 180 дней и признаки. Нет права на срез по организациям: null. */
export async function orgHealth(ctx: StaffContext, orgId: string, now: Date = new Date()): Promise<ClientHealth | null> {
  if (!canSeeBreakdown(ctx)) return null;
  const id = z.uuid().safeParse(orgId);
  if (!id.success) throw new HdtError('invalid_input');
  const { range, npsSince } = windows(now);
  const [rows, nps] = await withActor(ctx.actor, async (tx) => [await clientHealthTx(tx, { ...range, orgId: id.data }, now, 1), await npsDetractorsByOrgTx(tx, npsSince, id.data)] as const);
  const stats = statsOf(rows[0], nps[0]);
  return { ...stats, flags: clientFlags(stats) };
}

export type ClientAttentionRow = ClientHealth & { orgId: string; orgName: string; category: 'A' | 'B' | 'C' | 'D' | null };

/**
 * Клиенты, которым нужно внимание: организации хотя бы с одним признаком, больше признаков выше, затем больше
 * обращений. Список для звонков Customer Care.
 */
export async function clientsAttention(ctx: StaffContext, now: Date = new Date()): Promise<{ rows: ClientAttentionRow[]; capped: boolean }> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const { range, npsSince } = windows(now);
  const [rows, nps] = await withActor(ctx.actor, async (tx) => [await clientHealthTx(tx, range, now, CLIENT_HEALTH_ORG_CAP), await npsDetractorsByOrgTx(tx, npsSince, null)] as const);
  const byOrg = new Map(rows.map((row) => [row.orgId, row]));
  const npsByOrg = new Map(nps.map((row) => [row.orgId, row]));
  const flagged = [...new Set([...byOrg.keys(), ...npsByOrg.keys()])]
    .map((orgId) => {
      const stats = statsOf(byOrg.get(orgId), npsByOrg.get(orgId));
      return { orgId, ...stats, flags: clientFlags(stats) };
    })
    .filter((row) => row.flags.length > 0)
    .sort((a, b) => b.flags.length - a.flags.length || b.created - a.created || a.orgId.localeCompare(b.orgId))
    .slice(0, CLIENT_ATTENTION_LIMIT);
  const facts = new Map((await orgFacts(ctx.actor, flagged.map((row) => row.orgId))).map((org) => [org.orgId, org]));
  return {
    rows: flagged.map((row) => ({ ...row, orgName: facts.get(row.orgId)?.name ?? '', category: facts.get(row.orgId)?.category ?? null })),
    capped: rows.length >= CLIENT_HEALTH_ORG_CAP,
  };
}
