import 'server-only';
import { and, eq, gte, inArray, isNotNull, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { AI_CLIENT_PURPOSES, AI_DAY_TIME_ZONE, AI_KB_PURPOSES, AI_USER_HOURLY_PURPOSES, AI_USER_LIMIT_PURPOSES, AI_REPEAT_HOURS, type AiDecision, type AiHandoffReason, type AiOutcome, type AiPurpose } from '../pref';
import { type AiSpendScope, type FoundRef, aiMonthSpend, aiOrgCutoffs, aiPublicCutoffs, aiRuns, aiSpendReservations } from '../schema';

// Модуль hda, слой core: журнал вызовов модели (план M5, задача 5, решения 2 и 13; план M5b, задача 1, решения 11, 12).
// Работает под системным актором: пишет только фоновый процесс. Текста запроса и ответа здесь нет (поправка 101).

export type RunRow = {
  orgId: string | null;
  refId: string | null;
  purpose: AiPurpose;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  outcome: AiOutcome;
  errorCode: string | null;
  ticketId?: string | null;
  userId?: string | null;
  inputHash?: string | null;
};

export async function insertRunTx(tx: Tx, row: RunRow): Promise<string> {
  // Ответ справки посетителю расходует свой предел: стоимость в visitor_cost_usd, cost_usd ноль (миграция 0217,
  // решение 0239). Так её не сложит в общий предел и код выпуска до K4 после отката.
  const visitor = row.purpose === 'kb_answer_public';
  const [inserted] = await tx
    .insert(aiRuns)
    .values({ ...row, costUsd: (visitor ? 0 : row.costUsd).toFixed(6), visitorCostUsd: (visitor ? row.costUsd : 0).toFixed(6) })
    .returning({ runId: aiRuns.runId });
  return inserted!.runId;
}

/** Начало текущих суток и месяца по Ташкенту (как суточный предел M5). */
const dayStart = sql`date_trunc('day', now() at time zone ${AI_DAY_TIME_ZONE}) at time zone ${AI_DAY_TIME_ZONE}`;
const monthStart = sql`date_trunc('month', now() at time zone ${AI_DAY_TIME_ZONE}) at time zone ${AI_DAY_TIME_ZONE}`;
/** Первое число текущего месяца по Ташкенту датой: ключ отключения. */
export const currentMonth = sql<string>`date_trunc('month', now() at time zone ${AI_DAY_TIME_ZONE})::date`;
/** Вызовом считается строка, где модель могла быть вызвана: отказ по пределу и повтор не считаются. */
const NOT_CALLS: AiOutcome[] = ['limited', 'repeated'];

/**
 * Вызовы модели за текущие сутки по Ташкенту на черновики и переводы (решение 13 M5). Первая линия, ответы по
 * справке (веха K4), тень свободных ответов и перевод строк интерфейса (HDA1, решение 0564) считаются отдельно.
 */
export async function callsTodayTx(tx: Tx): Promise<number> {
  const own = [...AI_USER_LIMIT_PURPOSES, ...AI_KB_PURPOSES, 'free_answer', 'ui_translation'] as AiPurpose[];
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .where(and(gte(aiRuns.createdOn, dayStart), notInArray(aiRuns.outcome, NOT_CALLS), notInArray(aiRuns.purpose, own)));
  return (row?.count ?? 0) + (await openReservationsTx(tx, and(isNotNull(aiSpendReservations.purpose), notInArray(aiSpendReservations.purpose, own))));
}

/**
 * Открытые резервы: вызовы, которые ещё идут (HDA2, К1, решение 0568). Счётчики пределов складывают их со строками
 * журнала: строка появляется только после ответа модели, и параллельные задания иначе проходили проверку вместе.
 * Считать только под блокировкой lockSpendTx, иначе соседний вызов успеет поставить резерв после подсчёта.
 */
async function openReservationsTx(tx: Tx, where: ReturnType<typeof and>): Promise<number> {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(aiSpendReservations).where(and(eq(aiSpendReservations.scope, 'assistant'), where));
  return row?.count ?? 0;
}

/**
 * Отказы по месячному бюджету за последний час (HDA2, Б2, решение 0568). Резерв отказывает раньше, чем расход доходит
 * до 100%: остаток меньше оценки вызова. Задача ai.budget считает такие отказы признаком исчерпанного бюджета.
 */
export async function budgetRefusalsLastHourTx(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .where(and(gte(aiRuns.createdOn, sql`now() - interval '1 hour'`), eq(aiRuns.outcome, 'limited'), eq(aiRuns.errorCode, 'budget'), ne(aiRuns.purpose, 'kb_answer_public')));
  return row?.count ?? 0;
}

/** Рекомендательная блокировка раздела расхода до конца транзакции: подсчёт пределов и резерв без гонки (HDA2, К1). */
export async function lockSpendTx(tx: Tx, scope: AiSpendScope): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hda.month_spend.${scope}`}))`);
}

/** Вызовы тени свободных ответов всех организаций за сутки по Ташкенту с идущими (HDA2, М2): общий суточный предел. */
export async function freeAnswerCallsAllTodayTx(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .where(and(eq(aiRuns.purpose, 'free_answer'), gte(aiRuns.createdOn, dayStart), notInArray(aiRuns.outcome, NOT_CALLS)));
  return (row?.count ?? 0) + (await openReservationsTx(tx, eq(aiSpendReservations.purpose, 'free_answer')));
}

/** Вызовы тени свободных ответов организации за сутки по Ташкенту (HDA1, решение 0564). */
export async function freeAnswerCallsTodayTx(tx: Tx, orgId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .where(and(eq(aiRuns.orgId, orgId), eq(aiRuns.purpose, 'free_answer'), gte(aiRuns.createdOn, dayStart), notInArray(aiRuns.outcome, NOT_CALLS)));
  return (row?.count ?? 0) + (await openReservationsTx(tx, and(eq(aiSpendReservations.orgId, orgId), eq(aiSpendReservations.purpose, 'free_answer'))));
}

/**
 * Вызовы целей с пределом пользователя за сутки по Ташкенту: у пользователя все такие цели, у организации только цели
 * клиента (решение 11; HDA1, решение 0564: переводы и сводка сотрудника предел организации не тратят).
 */
export async function firstLineCallsTodayTx(tx: Tx, who: { userId: string | null; orgId: string | null }): Promise<{ user: number; userHour: number; org: number }> {
  const calls = and(notInArray(aiRuns.outcome, NOT_CALLS), inArray(aiRuns.purpose, [...AI_USER_LIMIT_PURPOSES]));
  const base = and(gte(aiRuns.createdOn, dayStart), calls);
  const count = async (where: ReturnType<typeof and>) => (await tx.select({ count: sql<number>`count(*)::int` }).from(aiRuns).where(where))[0]?.count ?? 0;
  const R = aiSpendReservations;
  return {
    user: who.userId ? (await count(and(base, eq(aiRuns.userId, who.userId)))) + (await openReservationsTx(tx, and(inArray(R.purpose, [...AI_USER_LIMIT_PURPOSES]), eq(R.userId, who.userId)))) : 0,
    // Скользящий час (ТЗ 14.5: 20 в час на пользователя): только ответы помощника, без переводов (решение 0168).
    userHour: who.userId
      ? (await count(and(notInArray(aiRuns.outcome, NOT_CALLS), inArray(aiRuns.purpose, [...AI_USER_HOURLY_PURPOSES]), gte(aiRuns.createdOn, sql`now() - interval '1 hour'`), eq(aiRuns.userId, who.userId)))) +
        (await openReservationsTx(tx, and(inArray(R.purpose, [...AI_USER_HOURLY_PURPOSES]), eq(R.userId, who.userId))))
      : 0,
    org: who.orgId
      ? (await count(and(gte(aiRuns.createdOn, dayStart), notInArray(aiRuns.outcome, NOT_CALLS), inArray(aiRuns.purpose, [...AI_CLIENT_PURPOSES]), eq(aiRuns.orgId, who.orgId)))) +
        (await openReservationsTx(tx, and(inArray(R.purpose, [...AI_CLIENT_PURPOSES]), eq(R.orgId, who.orgId))))
      : 0,
  };
}

/** Сколько раз модель уточняла благодарность в обращении за сутки по Ташкенту (отказ по пределу не считается). */
export async function thanksCallsTodayTx(tx: Tx, ticketId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .where(and(eq(aiRuns.ticketId, ticketId), eq(aiRuns.purpose, 'thanks'), gte(aiRuns.createdOn, dayStart), notInArray(aiRuns.outcome, NOT_CALLS)));
  return row?.count ?? 0;
}

/**
 * Расход за текущий месяц по Ташкенту: всего и по организациям (все цели вместе, решение 11), кроме ответов справки
 * посетителям: у них свой предел (веха K4, решение 14 плана K4). Читается из счётчика месяца (план MR3, задача Д).
 */
export async function monthSpendTx(tx: Tx): Promise<{ total: number; byOrg: { orgId: string; usd: number }[] }> {
  const rows = await tx
    .select({ orgId: aiMonthSpend.orgId, usd: aiMonthSpend.spentUsd })
    .from(aiMonthSpend)
    .where(and(eq(aiMonthSpend.month, currentMonth), eq(aiMonthSpend.scope, 'assistant')));
  const byOrg = rows.flatMap((r) => (r.orgId ? [{ orgId: r.orgId, usd: Number(r.usd) }] : []));
  return { total: Number(rows.find((r) => r.orgId === null)?.usd ?? 0), byOrg };
}

/** Расход ответов справки посетителям за текущий месяц по Ташкенту (цель kb_answer_public, веха K4) из счётчика. */
export async function publicAnswerSpendTx(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ usd: aiMonthSpend.spentUsd })
    .from(aiMonthSpend)
    .where(and(eq(aiMonthSpend.month, currentMonth), eq(aiMonthSpend.scope, 'public'), isNull(aiMonthSpend.orgId)));
  return Number(row?.usd ?? 0);
}

export type SpendCheck = {
  scope: AiSpendScope;
  orgId: string | null;
  /** Цель и пользователь вызова для счёта суточных пределов (HDA2, К1). */
  purpose?: AiPurpose;
  userId?: string | null;
  /** Оценка стоимости вызова: вход по длине текста, выход по пределу токенов. */
  estimateUsd: number;
  budgetUsd: number;
  /** Доля организации: проверяется от этого общего расхода (80% предела), если у организации нет отключения этого месяца. */
  orgShare: { limitUsd: number; fromTotalUsd: number } | null;
};

/**
 * Проверка месячного предела с резервом оценки вызова (план MR3, задача Д). Под рекомендательной блокировкой
 * транзакции: расход + резервы + оценка не больше предела (общего раздела и доли организации); иначе отказ без резерва.
 * Блокировка держится до конца транзакции проверки, вызов модели идёт после неё.
 */
export async function reserveSpendTx(tx: Tx, check: SpendCheck): Promise<{ reservationId: string } | { limit: 'budget' | 'cutoff' }> {
  // Ключ блокировки по разделу (HDA1, часть И, находка М5): расход, резервы и доли считаются внутри раздела, и всплеск
  // вопросов посетителей справки (public) не задерживает резервы помощника (assistant).
  await lockSpendTx(tx, check.scope);
  const reserved = async (orgId: string | null) => {
    const [row] = await tx
      .select({ usd: sql<string>`coalesce(sum(${aiSpendReservations.usd}), 0)` })
      .from(aiSpendReservations)
      .where(and(eq(aiSpendReservations.month, currentMonth), eq(aiSpendReservations.scope, check.scope), orgId ? eq(aiSpendReservations.orgId, orgId) : undefined));
    return Number(row?.usd ?? 0);
  };
  const spent = async (orgId: string | null) => {
    const [row] = await tx
      .select({ usd: aiMonthSpend.spentUsd })
      .from(aiMonthSpend)
      .where(and(eq(aiMonthSpend.month, currentMonth), eq(aiMonthSpend.scope, check.scope), orgId ? eq(aiMonthSpend.orgId, orgId) : isNull(aiMonthSpend.orgId)));
    return Number(row?.usd ?? 0);
  };
  const total = (await spent(null)) + (await reserved(null)) + check.estimateUsd;
  if (total > check.budgetUsd) return { limit: 'budget' };
  if (check.orgShare && check.orgId && total >= check.orgShare.fromTotalUsd) {
    const [cut] = await tx
      .select({ id: aiOrgCutoffs.cutoffId })
      .from(aiOrgCutoffs)
      .where(and(eq(aiOrgCutoffs.month, currentMonth), eq(aiOrgCutoffs.orgId, check.orgId)))
      .limit(1);
    // Отключение этого месяца уже есть: действующее проверено раньше, снятое администратором пускает до конца месяца.
    if (!cut && (await spent(check.orgId)) + (await reserved(check.orgId)) + check.estimateUsd > check.orgShare.limitUsd) return { limit: 'cutoff' };
  }
  const [row] = await tx
    .insert(aiSpendReservations)
    .values({ month: currentMonth, scope: check.scope, orgId: check.orgId, usd: check.estimateUsd.toFixed(6), purpose: check.purpose ?? null, userId: check.userId ?? null })
    .returning({ id: aiSpendReservations.reservationId });
  return { reservationId: row!.id };
}

/** Снять резерв вызова: в той же транзакции, где пишется строка журнала (стоимость добавит триггер). */
export async function releaseReservationTx(tx: Tx, reservationId: string | null): Promise<void> {
  if (reservationId) await tx.delete(aiSpendReservations).where(eq(aiSpendReservations.reservationId, reservationId));
}

/** Снять резервы старше срока: процесс упал между резервом и записью строки журнала. Возвращает число снятых. */
export async function releaseStaleReservationsTx(tx: Tx, minutes: number): Promise<number> {
  const removed = await tx.execute(sql`delete from hda_spend_reservations where created_on < now() - make_interval(mins => ${minutes})`);
  return removed.rowCount ?? 0;
}

/**
 * Сверка счётчика текущего месяца с журналом вызовов (план MR3, задача Д). Расходящиеся строки (больше миллионной
 * доли доллара) приводятся к журналу. Возвращает число исправленных строк.
 */
export async function reconcileSpendTx(tx: Tx): Promise<number> {
  const result = await tx.execute(sql`
    with actual as (
      select 'assistant'::text as scope, null::uuid as org_id, coalesce(sum(cost_usd), 0) as usd from hda_runs
       where purpose <> 'kb_answer_public' and created_on >= ${monthStart}
      union all
      select 'assistant', org_id, sum(cost_usd) from hda_runs
       where purpose <> 'kb_answer_public' and org_id is not null and created_on >= ${monthStart} group by org_id
      union all
      select 'public', null, coalesce(sum(cost_usd + visitor_cost_usd), 0) from hda_runs
       where purpose = 'kb_answer_public' and created_on >= ${monthStart}
    ),
    counted as (select scope, org_id from hda_month_spend where month = ${currentMonth}),
    wanted as (
      select coalesce(a.scope, c.scope) as scope, coalesce(a.org_id, c.org_id) as org_id, coalesce(a.usd, 0) as usd, c.scope is not null as known
        from actual a full join counted c on c.scope = a.scope and c.org_id is not distinct from a.org_id
    ),
    fixed as (
      insert into hda_month_spend (month, scope, org_id, spent_usd)
      select ${currentMonth}, w.scope, w.org_id, w.usd from wanted w where w.usd > 0 or w.known
      on conflict (month, scope, org_id) do update set spent_usd = excluded.spent_usd
       where abs(hda_month_spend.spent_usd - excluded.spent_usd) > 0.000001
      returning 1
    )
    select count(*)::int as n from fixed`);
  return Number((result.rows[0] as { n: number } | undefined)?.n ?? 0);
}

/**
 * Действующие отключения помощника этого месяца: всех (null) или организации. Отметка ответов посетителям живёт в
 * hda_public_cutoffs и помощника не отключает; строки kb_public в hda_org_cutoffs остались только в базах, где K4 работал
 * до миграции 0217, они тоже не считаются.
 */
export async function activeCutoffTx(tx: Tx, orgId: string | null): Promise<'all' | 'org' | null> {
  const rows = await tx
    .select({ orgId: aiOrgCutoffs.orgId })
    .from(aiOrgCutoffs)
    .where(and(eq(aiOrgCutoffs.month, currentMonth), isNull(aiOrgCutoffs.liftedOn), ne(aiOrgCutoffs.reason, 'kb_public')));
  if (rows.some((r) => r.orgId === null)) return 'all';
  return orgId && rows.some((r) => r.orgId === orgId) ? 'org' : null;
}

/**
 * Отключение ставится один раз на организацию и месяц: true, если строка новая. kbPublic: отметка "ответы справки
 * посетителям отключены" (одна на месяц, веха K4) в своей таблице hda_public_cutoffs (решение 0239).
 */
export async function insertCutoffTx(tx: Tx, orgId: string | null, opts: { kbPublic?: boolean } = {}): Promise<boolean> {
  if (opts.kbPublic) {
    const marked = await tx.insert(aiPublicCutoffs).values({ month: currentMonth }).onConflictDoNothing().returning({ id: aiPublicCutoffs.cutoffId });
    return marked.length > 0;
  }
  const inserted = await tx
    .insert(aiOrgCutoffs)
    .values({ orgId, month: currentMonth, reason: orgId ? 'budget_share' : 'budget_total' })
    .onConflictDoNothing()
    .returning({ id: aiOrgCutoffs.cutoffId });
  return inserted.length > 0;
}

export type PriorRun = { runId: string; ticketId: string | null; decision: AiDecision | null; solutionId: string | null; handoffReason: AiHandoffReason | null };

/**
 * Прошлый удачный вызов с тем же входом в той же организации за 24 часа (решение 12): его выбор повторяется без
 * модели. Учитываются вызовы с итогом ok и решённым действием.
 */
export async function priorRunTx(tx: Tx, input: { orgId: string; purpose: AiPurpose; inputHash: string }): Promise<PriorRun | null> {
  const [row] = await tx
    .select({ runId: aiRuns.runId, ticketId: aiRuns.ticketId, decision: aiRuns.decision, solutionId: aiRuns.solutionId, handoffReason: aiRuns.handoffReason })
    .from(aiRuns)
    .where(
      and(
        eq(aiRuns.orgId, input.orgId),
        // Ответ, помеченный сотрудником "неверно", не повторяется (HDA2, Б3, решение 0568).
        isNull(aiRuns.flaggedOn),
        eq(aiRuns.inputHash, input.inputHash),
        eq(aiRuns.purpose, input.purpose),
        eq(aiRuns.outcome, 'ok'),
        gte(aiRuns.createdOn, sql`now() - make_interval(hours => ${AI_REPEAT_HOURS})`),
        isNotNull(aiRuns.decision),
      ),
    )
    .orderBy(sql`${aiRuns.createdOn} desc`)
    .limit(1);
  return row ?? null;
}

/** Решение кода по вызову: та же строка журнала (решение 13). */
export async function recordDecisionTx(
  tx: Tx,
  runId: string,
  decision: { decision: AiDecision; handoffReason?: AiHandoffReason | null; solutionId?: string | null; confidence?: number | null; found?: FoundRef[] },
): Promise<void> {
  // Найденные решения тем же обновлением: одна версия строки вместо двух (HDA2, М11).
  await tx
    .update(aiRuns)
    .set({
      decision: decision.decision,
      handoffReason: decision.handoffReason ?? null,
      solutionId: decision.solutionId ?? null,
      confidence: decision.confidence === null || decision.confidence === undefined || !Number.isFinite(decision.confidence) ? null : decision.confidence.toFixed(6),
      ...(decision.found ? { found: decision.found.slice(0, 3) } : {}),
    })
    .where(eq(aiRuns.runId, runId));
}

/**
 * Вызов, по которому написано сообщение помощника: по идентификатору в сообщении (HDA2, К4), у сообщений до HDA2 ответ
 * или вопрос этого обращения, ближайший по времени к сообщению. Перенесено из api/review.ts (HDA2, К6).
 */
export async function runOfMessageTx(tx: Tx, message: { ticketId: string; createdOn: Date; runId?: string | null }, opts: { lock?: boolean } = {}) {
  const query = tx
    .select({ runId: aiRuns.runId, flaggedBy: aiRuns.flaggedBy, flaggedOn: aiRuns.flaggedOn, flagReason: aiRuns.flagReason })
    .from(aiRuns)
    .where(message.runId ? and(eq(aiRuns.runId, message.runId), eq(aiRuns.ticketId, message.ticketId)) : and(eq(aiRuns.ticketId, message.ticketId), inArray(aiRuns.decision, ['answer', 'clarify'])))
    .orderBy(sql`abs(extract(epoch from ${aiRuns.createdOn} - ${message.createdOn.toISOString()}::timestamptz))`)
    .limit(1);
  const [run] = opts.lock ? await query.for('update') : await query;
  return run ?? null;
}
