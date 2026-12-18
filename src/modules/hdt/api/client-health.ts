import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { FRESH_SIGN_IN_SEC, isFresh, readSetting, writeSettingTx } from '@/modules/hdc/api';
import { noticeSentSinceTx, notifyTx } from '@/modules/hdn/api/notifications';
import type { StaffContext } from '@/modules/hdu/api';
import { orgFacts } from '@/modules/hdu/api/orgs';
import { staffIdsWithRole } from '@/modules/hdu/api/recipients';
import {
  CLIENT_COMPETITOR_DAYS,
  CLIENT_HEALTH_DAYS,
  CLIENT_HEALTH_NPS_DAYS,
  CLIENT_SPIKE_DAYS,
  type ClientFlag,
  clientFlags,
  type ClientHealthStats,
  COMPETITOR_WORD_MAX,
  COMPETITOR_WORD_MIN,
  COMPETITOR_WORDS_MAX,
  COMPETITOR_WORDS_SETTING,
  competitorWordsOf,
} from '../client-health';
import { type ClientHealthRow, clientHealthTx, competitorTicketsTx, ticketVolumeTx } from '../core/metrics';
import { npsDetractorsByOrgTx } from '../core/nps';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { canSeeBreakdown } from './metrics';

// Модуль hdt, слой api: качество работы с клиентом (план SQ1, шаг SQ1-6; решение 0426). Счёт за 90 дней по дате
// создания обращений (план ST1, решение 0570; было 180), NPS за 90 дней, всплеск обращений и упоминание конкурента. Видят те, кому открыт срез по организациям (Customer Care, продукт,
// администратор, руководители линий). Признаки из данных, без ручных ярлыков; модели AI ничего не передаётся.

const DAY = 86_400_000;
/** Организаций в расчёте списка. */
const CLIENT_HEALTH_ORG_CAP = 5000;
/** Строк в списке "нужно внимание". */
export const CLIENT_ATTENTION_LIMIT = 200;

export type ClientHealth = ClientHealthStats & { flags: ClientFlag[] };

type Extra = { volume?: { recent: number; prior: number }; competitor?: number };

function statsOf(row: ClientHealthRow | undefined, nps: { answers: number; detractors: number } | undefined, extra: Extra = {}): ClientHealthStats {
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
    recent: extra.volume?.recent ?? 0,
    prior: extra.volume?.prior ?? 0,
    competitorTickets: extra.competitor ?? 0,
  };
}

const windows = (now: Date) => ({
  range: { from: new Date(now.getTime() - CLIENT_HEALTH_DAYS * DAY), to: now },
  npsSince: new Date(now.getTime() - CLIENT_HEALTH_NPS_DAYS * DAY),
  competitorSince: new Date(now.getTime() - CLIENT_COMPETITOR_DAYS * DAY),
});

/** Слова конкурентов: настройку читает система до транзакции актора (таблицу настроек видят система и администратор). */
export async function competitorWords(): Promise<string[]> {
  return competitorWordsOf(await readSetting(COMPETITOR_WORDS_SETTING));
}

type Scope = { actor: Parameters<typeof withActor>[0]; now: Date; orgId?: string; limit: number };

/** Счёт по организациям: показатели, NPS, объём обращений по окнам и упоминания конкурента. Одна транзакция актора. */
async function healthRows({ actor, now, orgId, limit }: Scope): Promise<{ orgId: string; stats: ClientHealthStats; lastMention?: string }[]> {
  const words = await competitorWords();
  return withActor(actor, (tx) => healthRowsTx(tx, { now, orgId, limit }, words));
}

async function healthRowsTx(tx: Tx, { now, orgId, limit }: Omit<Scope, 'actor'>, words: readonly string[]) {
  const { range, npsSince, competitorSince } = windows(now);
  const [rows, nps, volume, competitor] = [
    await clientHealthTx(tx, orgId ? { ...range, orgId } : range, now, limit),
    await npsDetractorsByOrgTx(tx, npsSince, orgId ?? null),
    await ticketVolumeTx(tx, { now, recentDays: CLIENT_SPIKE_DAYS, priorDays: CLIENT_HEALTH_DAYS, orgId }),
    await competitorTicketsTx(tx, { words, since: competitorSince, orgId }),
  ] as const;
  const byOrg = new Map(rows.map((row) => [row.orgId, row]));
  const npsByOrg = new Map(nps.map((row) => [row.orgId, row]));
  const volumeByOrg = new Map(volume.map((row) => [row.orgId, row]));
  const competitorByOrg = new Map(competitor.map((row) => [row.orgId, row.tickets]));
  const ids = orgId ? [orgId] : [...new Set([...byOrg.keys(), ...npsByOrg.keys(), ...volumeByOrg.keys(), ...competitorByOrg.keys()])];
  return ids.map((id) => ({
    orgId: id,
    stats: statsOf(byOrg.get(id), npsByOrg.get(id), { volume: volumeByOrg.get(id), competitor: competitorByOrg.get(id) }),
    lastMention: orgId ? competitor[0]?.lastMention : undefined,
  }));
}

/** RET1. Для пилота считаем по каждой организации отдельно, без лимита таблицы показателей. */
export async function careHealthTx(tx: Tx, actor: SystemActor, orgId: string, now: Date, words: readonly string[]) {
  if (actor?.type !== 'system' || actor.job !== 'care.evaluate') throw new HdtError('forbidden');
  const [row] = await healthRowsTx(tx, { now, orgId: parseInput(z.uuid(), orgId), limit: 1 }, words);
  const stats = row?.stats ?? statsOf(undefined, undefined);
  return { stats, flags: clientFlags(stats), lastMention: row?.lastMention };
}

/** Карточка организации: счёт за 90 дней и признаки. Нет права на срез по организациям: null. */
export async function orgHealth(ctx: StaffContext, orgId: string, now: Date = new Date()): Promise<ClientHealth | null> {
  if (!canSeeBreakdown(ctx)) return null;
  const id = z.uuid().safeParse(orgId);
  if (!id.success) throw new HdtError('invalid_input');
  const [row] = await healthRows({ actor: ctx.actor, now, orgId: id.data, limit: 1 });
  const stats = row?.stats ?? statsOf(undefined, undefined);
  return { ...stats, flags: clientFlags(stats) };
}

export type ClientAttentionRow = ClientHealth & { orgId: string; orgName: string; category: 'A' | 'B' | 'C' | 'D' | null };

/**
 * Клиенты, которым нужно внимание: организации хотя бы с одним признаком, больше признаков выше, затем больше
 * обращений. Список для звонков Customer Care.
 */
export async function clientsAttention(ctx: StaffContext, now: Date = new Date()): Promise<{ rows: ClientAttentionRow[]; capped: boolean }> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const all = await healthRows({ actor: ctx.actor, now, limit: CLIENT_HEALTH_ORG_CAP });
  const flagged = all
    .map(({ orgId, stats }) => ({ orgId, ...stats, flags: clientFlags(stats) }))
    .filter((row) => row.flags.length > 0)
    .sort((a, b) => b.flags.length - a.flags.length || b.created - a.created || a.orgId.localeCompare(b.orgId))
    .slice(0, CLIENT_ATTENTION_LIMIT);
  const facts = new Map((await orgFacts(ctx.actor, flagged.map((row) => row.orgId))).map((org) => [org.orgId, org]));
  return {
    rows: flagged.map((row) => ({ ...row, orgName: facts.get(row.orgId)?.name ?? '', category: facts.get(row.orgId)?.category ?? null })),
    capped: all.length >= CLIENT_HEALTH_ORG_CAP,
  };
}

const competitorWordsInput = z.strictObject({
  words: z.array(z.string().trim().min(COMPETITOR_WORD_MIN).max(COMPETITOR_WORD_MAX)).max(COMPETITOR_WORDS_MAX),
});

/**
 * Слова конкурентов для признака "упоминает конкурента" (план ST1, Б2): администратор со свежим входом, журнал
 * settings.changed той же транзакцией. Пустой список выключает признак.
 */
export async function saveCompetitorWords(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
  const data = parseInput(competitorWordsInput, input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, COMPETITOR_WORDS_SETTING, competitorWordsOf(data.words)));
}

/**
 * Уведомление о новом признаке клиента (стратегия Smartup, 3.5: связаться за 24 часа; план ST1, Б3). Ежедневная
 * задача: Customer Care, а по клиентам категории A ещё и администраторам. Один признак одной организации уведомляет
 * один раз за окно расчёта: повтор того же признака в следующие дни уведомлений не ставит.
 */
export async function noticeClientAttention(actor: SystemActor, now: Date, opts: { limit?: number } = {}): Promise<{ noticed: number }> {
  const care = await staffIdsWithRole('care');
  const admins = await staffIdsWithRole('admin');
  if (care.length === 0 && admins.length === 0) return { noticed: 0 };
  const flagged = (await healthRows({ actor, now, limit: opts.limit ?? CLIENT_HEALTH_ORG_CAP }))
    .map(({ orgId, stats }) => ({ orgId, flags: clientFlags(stats) }))
    .filter((row) => row.flags.length > 0);
  if (flagged.length === 0) return { noticed: 0 };
  const facts = new Map((await orgFacts(actor, flagged.map((row) => row.orgId))).map((org) => [org.orgId, org]));
  const since = new Date(now.getTime() - CLIENT_HEALTH_DAYS * DAY);
  let noticed = 0;
  for (const row of flagged) {
    const org = facts.get(row.orgId);
    const to = [...new Set(org?.category === 'A' ? [...care, ...admins] : care)];
    if (to.length === 0) continue;
    await withActor(actor, async (tx) => {
      for (const flag of row.flags) {
        const key = `${row.orgId}:${flag}`;
        if (await noticeSentSinceTx(tx, { userIds: to, kind: 'client_attention', key: 'key', value: key, since })) continue;
        for (const userId of to) await notifyTx(tx, { userId, kind: 'client_attention', payload: { key, org: row.orgId, flag, name: org?.name ?? '' } });
        noticed += 1;
      }
    });
  }
  if (noticed > 0) logEvent('info', 'clients.attention_noticed', { noticed });
  return { noticed };
}
