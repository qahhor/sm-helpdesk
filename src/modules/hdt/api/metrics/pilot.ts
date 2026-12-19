import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import {
  FRESH_SIGN_IN_SEC,
  isFresh,
  lockSettingTx,
  readSetting,
  writeSettingTx,
} from '@/modules/hdc/api';
import { getEnv } from '@/env';
import {
  aiAnsweredTickets,
  COVERAGE_TICKETS_BATCH,
  mergedCandidateTickets,
} from '@/modules/hda/api/coverage';
import { pilotRunStats } from '@/modules/hda/api/metrics';
import { COVERAGE_BATCH, helpLinkArticles } from '@/modules/hdk/api/coverage';
import { getOrganization, type StaffContext } from '@/modules/hdu/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { type Range } from '../../core/metrics';
import { knowledgeShareCountersTx, pilotCountersTx } from '../../core/metrics-ai';
import { HdtError } from '../../error';
import {
  countKnowledgeShare,
  type KnowledgeShareCounts,
} from '../../knowledge-share';
import { parseInput } from '../../input';
import {
  PILOT_METRICS,
  PILOT_ORGS_MAX,
  PILOT_ORGS_SETTING,
  PILOT_TARGETS,
  RESOLUTION_TARGET_MIN,
  RESOLUTION_TARGET_SETTING,
  resolutionTargetOf,
  type PilotMetricKey,
  REPORT_REVIEW_ROLES,
} from '../../pref';
import { percent, type Period } from '../../metrics-util';
import { resolvePeriod } from './shared';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Сводка пилота и пилотные организации.

// --- Сводка пилота (план M9, задача 3, решения 11 и 13; ТЗ 16.7) ---

const PILOT_ROLES: readonly string[] = REPORT_REVIEW_ROLES;

/** Сводку пилота видят Customer Care и администратор (решение 13). */
export function canSeePilot(ctx: StaffContext): boolean {
  return (
    ctx?.actor?.type === 'staff' && PILOT_ROLES.includes(ctx.actor.staffRole)
  );
}

const pilotIdsSchema = z.array(z.uuid()).max(PILOT_ORGS_MAX);

/** Пилотные организации из настройки pilot.org_ids. Нет строки или значение неверно: пусто. */
export async function pilotOrgIds(): Promise<string[]> {
  return pilotIdsFrom(await readSetting(PILOT_ORGS_SETTING));
}

export function pilotIdsFrom(value: unknown): string[] {
  const parsed = pilotIdsSchema.safeParse(value);
  return parsed.success ? [...new Set(parsed.data)] : [];
}

/** Входит ли организация в пилот: карточка организации показывает отметку care и администратору. */
export async function isPilotOrg(
  ctx: StaffContext,
  orgId: string,
): Promise<boolean> {
  if (!canSeePilot(ctx)) throw new HdtError('forbidden');
  return (await pilotOrgIds()).includes(orgId);
}

const pilotOrgInput = z.strictObject({ orgId: z.uuid(), pilot: z.boolean() });

/**
 * Отметить организацию пилотной или снять отметку (решение 11): администратор со входом не старше 15 минут, запись
 * settings.changed со списком той же транзакцией. Организация должна существовать и быть клиентом.
 */
export async function setPilotOrg(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<void> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin')
    throw new HdtError('forbidden');
  if (!isFresh(ctx, now, FRESH_SIGN_IN_SEC))
    throw new HdtError('stale_session');
  const data = parseInput(pilotOrgInput, input);
  // В пилот входит только организация клиента: служебная "Неопознанные" (kind = 'service') нет (проверка M9, M4).
  const org = await getOrganization(ctx, data.orgId);
  if (!org || (data.pilot && org.kind !== 'client'))
    throw new HdtError('not_found');
  // Чтение и запись списка одной транзакцией с блокировкой строки настройки: одновременные отметки не теряются (M4).
  await withActor(ctx.actor, async (tx) => {
    const parsed = pilotIdsSchema.safeParse(
      await lockSettingTx(tx, PILOT_ORGS_SETTING),
    );
    const current = parsed.success ? [...new Set(parsed.data)] : [];
    const next = data.pilot
      ? [...new Set([...current, data.orgId])]
      : current.filter((id) => id !== data.orgId);
    if (next.length > PILOT_ORGS_MAX) throw new HdtError('invalid_input');
    if (
      next.length === current.length &&
      next.every((id, i) => id === current[i])
    )
      return;
    await writeSettingTx(tx, PILOT_ORGS_SETTING, next);
  });
}

export type PilotRow = {
  key: PilotMetricKey;
  /** Доля в процентах, расход в долларах; пусто: считать не из чего (или показатель ведётся вне портала). */
  value: number | null;
  target: number | null;
  direction: 'min' | 'max' | null;
  /** Цель выполнена; пусто: значения или цели нет. */
  met: boolean | null;
  /** Из скольких посчитана доля (обращений, оценок, ответов). */
  base: number | null;
  /** Только у knowledge_share: сколько обращений основания дал каждый признак (а), (б), (в), (г); признаки пересекаются. */
  parts?: { ai: number; link: number; merged: number; marked: number };
};

/**
 * Итог правила решения ТЗ 83 (16.6): доля пришедших мимо портала в Telegram больше доли вопросов с готовым ответом в
 * знаниях: сначала Telegram (вехи C0-C2), иначе этап 2. Нет одного из чисел: null. Выбор записывает владелец.
 */
export type Rule83 = 'telegram' | 'stage2';

export type PilotSummary = {
  period: Period;
  timeZone: string;
  orgCount: number;
  orgs: { orgId: string; name: string }[];
  rows: PilotRow[];
  rule83: Rule83 | null;
};

/**
 * Сводка пилота за период (решение 13): восемь строк таблицы 16.7 и два числа решения ТЗ 83 (доля пришедших мимо
 * портала в Telegram, доля вопросов с готовым ответом в знаниях, решение 0184) с итогом правила 83 по организациям из
 * pilot.org_ids. Только числа, без тем и текстов. Без пилотных организаций строк нет.
 */
export async function pilotSummary(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<PilotSummary> {
  if (!canSeePilot(ctx)) throw new HdtError('forbidden');
  const { period, config } = await resolvePeriod(ctx, input, now);
  const ids = await pilotOrgIds();
  const names = await withActor(ctx.actor, (tx) => orgFactsTx(tx, ids));
  const orgs = ids.flatMap((orgId) => {
    const org = names.get(orgId);
    return org ? [{ orgId, name: org.name }] : [];
  });
  if (orgs.length === 0)
    return {
      period,
      timeZone: config.calendar.timeZone,
      orgCount: 0,
      orgs: [],
      rows: [],
      rule83: null,
    };
  const orgIds = orgs.map((org) => org.orgId);
  // Пилот поддержки: обращения линии продаж в его показатели не входят (EXT1-5, решение 0348).
  const range: Range = { from: period.from, to: period.to, line: 'support' };
  const c = await withActor(ctx.actor, (tx) =>
    pilotCountersTx(tx, range, orgIds, now),
  );
  const runs = await pilotRunStats(ctx, {
    from: period.from,
    to: period.to,
    orgIds,
  });
  const knowledge = await knowledgeShare(ctx, range, orgIds);
  const costTarget =
    Math.round(((PILOT_TARGETS.ai_cost.target ?? 0) * period.days * 100) / 30) /
    100;
  const values: Record<
    PilotMetricKey,
    { value: number | null; base: number | null; target?: number }
  > = {
    portal_share: {
      value: percent(c.total - c.bypass, c.total),
      base: c.total,
    },
    first_response: {
      value: percent(c.firstResponseOk, c.firstResponseTotal),
      base: c.firstResponseTotal,
    },
    resolution: {
      value: percent(c.resolutionOk, c.resolutionTotal),
      base: c.resolutionTotal,
      target: await resolutionTarget(),
    },
    ai_resolved: {
      value: percent(c.aiResolved, c.aiHandled),
      base: c.aiHandled,
    },
    ai_resolved_all: { value: percent(c.aiResolved, c.total), base: c.total },
    ai_flagged: {
      value: percent(runs.flagged, runs.answers),
      base: runs.answers,
    },
    csat_high: { value: percent(c.csatHigh, c.rated), base: c.rated },
    leaks: { value: null, base: null },
    ai_cost: { value: runs.costUsd, base: null, target: costTarget },
    telegram_share: { value: percent(c.telegram, c.total), base: c.total },
    knowledge_share: {
      value: percent(knowledge.answered, knowledge.base),
      base: knowledge.base,
    },
  };
  const rows = PILOT_METRICS.map((key): PilotRow => {
    const { direction } = PILOT_TARGETS[key];
    const target = values[key].target ?? PILOT_TARGETS[key].target;
    const value = values[key].value;
    const met =
      value === null || target === null || direction === null
        ? null
        : direction === 'min'
          ? value >= target
          : value <= target;
    const row: PilotRow = {
      key,
      value,
      target,
      direction,
      met,
      base: values[key].base,
    };
    if (key === 'knowledge_share')
      row.parts = {
        ai: knowledge.ai,
        link: knowledge.link,
        merged: knowledge.merged,
        marked: knowledge.marked,
      };
    return row;
  });
  const telegram = values.telegram_share.value;
  const ready = values.knowledge_share.value;
  const rule83: Rule83 | null =
    telegram === null || ready === null
      ? null
      : telegram > ready
        ? 'telegram'
        : 'stage2';
  return {
    period,
    timeZone: config.calendar.timeZone,
    orgCount: orgs.length,
    orgs,
    rows,
    rule83,
  };
}

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

/**
 * Второе число решения ТЗ 83 (решение 0184): обращения-вопросы пилотных организаций периода и четыре признака ответа
 * из знаний. (а) и (в) отдаёт модуль hda, факты о решениях (для клиентов, первая публикация, источники) модуль hdk,
 * основание, (б) и (г) этот модуль. Складывает countKnowledgeShare. Только номера и идентификаторы, без текстов.
 */
async function knowledgeShare(
  ctx: StaffContext,
  range: Range,
  orgIds: readonly string[],
): Promise<KnowledgeShareCounts> {
  const rows = await withActor(ctx.actor, (tx) =>
    knowledgeShareCountersTx(tx, range, orgIds, getEnv().HUB_URL),
  );
  if (rows.length === 0) return countKnowledgeShare([], []);
  const ai = new Map<string, string[]>();
  const merged = new Map<string, string[]>();
  for (const part of chunks(
    rows.map((r) => r.ticketId),
    COVERAGE_TICKETS_BATCH,
  )) {
    for (const [id, list] of await aiAnsweredTickets(ctx, { ticketIds: part }))
      ai.set(id, list);
    for (const [id, list] of await mergedCandidateTickets(ctx, {
      ticketIds: part,
    }))
      merged.set(id, list);
  }
  const tickets = rows.map((r) => ({
    ticketId: r.ticketId,
    createdOn: r.createdOn,
    signs: {
      ai: [
        ...(r.solutionId ? [r.solutionId] : []),
        ...(ai.get(r.ticketId) ?? []),
      ],
      link: r.links,
      merged: merged.get(r.ticketId) ?? [],
      marked: r.knowledgeArticleId ? [r.knowledgeArticleId] : [],
    },
  }));
  const numbers = [...new Set(tickets.flatMap((t) => t.signs.link))];
  const articleIds = [
    ...new Set(
      tickets.flatMap((t) => [
        ...t.signs.ai,
        ...t.signs.merged,
        ...t.signs.marked,
      ]),
    ),
  ];
  const facts = [
    ...(
      await Promise.all(
        chunks(numbers, COVERAGE_BATCH).map((part) =>
          helpLinkArticles(ctx, { numbers: part }),
        ),
      )
    ).flat(),
    ...(
      await Promise.all(
        chunks(articleIds, COVERAGE_BATCH).map((part) =>
          helpLinkArticles(ctx, { articleIds: part }),
        ),
      )
    ).flat(),
  ];
  return countKnowledgeShare(tickets, facts);
}

/** Цель "решение в срок" из настройки (план ST1, Б4): читает система, таблицу настроек видят система и администратор. */
export async function resolutionTarget(): Promise<number> {
  return resolutionTargetOf(await readSetting(RESOLUTION_TARGET_SETTING));
}

const resolutionTargetInput = z.strictObject({ target: z.number().int().min(RESOLUTION_TARGET_MIN).max(100) });

/** Цель "решение в срок" (план ST1, Б4): администратор со свежим входом, журнал settings.changed той же транзакцией. */
export async function saveResolutionTarget(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<void> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  if (!isFresh(ctx, now, FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
  const data = parseInput(resolutionTargetInput, input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, RESOLUTION_TARGET_SETTING, data.target));
}
