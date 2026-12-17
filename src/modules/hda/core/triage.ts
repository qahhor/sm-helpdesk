import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import { AI_DAY_TIME_ZONE, TRIAGE_APPLIED_FIELDS, TRIAGE_REVIEW_MIN, TRIAGE_REVIEW_SHARE, type TriageField, type TriageStatus } from '../pref';
import { aiRuns, aiTriageFieldOffs, aiTriageSuggestions, type FoundRef } from '../schema';

// Модуль hda, слой core: предложения разбора (план M5b, задача 7, решение 18; FR-TRI-01..06). Пишет система после
// проверки кодом, решает сотрудник, читает сотрудник. Клиент таблицу не видит (политики миграции 0093).

export type SuggestionRow = { suggestionId: string; field: TriageField; value: string; status: TriageStatus; decidedOn: Date | null };

/** Предложения записываются один раз на поле и обращение: повторный ответ помощника нового предложения не даёт. */
export async function insertSuggestionsTx(tx: Tx, input: { orgId: string; ticketId: string; runId: string; items: { field: TriageField; value: string }[] }): Promise<number> {
  if (input.items.length === 0) return 0;
  const rows = await tx
    .insert(aiTriageSuggestions)
    .values(input.items.map((item) => ({ orgId: input.orgId, ticketId: input.ticketId, runId: input.runId, field: item.field, value: item.value })))
    .onConflictDoNothing()
    .returning({ id: aiTriageSuggestions.suggestionId });
  return rows.length;
}

export async function hasSuggestionsTx(tx: Tx, ticketId: string): Promise<boolean> {
  const rows = await tx.select({ id: aiTriageSuggestions.suggestionId }).from(aiTriageSuggestions).where(eq(aiTriageSuggestions.ticketId, ticketId)).limit(1);
  return rows.length > 0;
}

/**
 * Разбор по обращению уже сделан: есть предложения или удачный вызов разбора (HDA2, Б14). Пустой разбор (все поля
 * отключены или отброшены проверкой) второй раз модель не зовёт. Индекс hda_runs_i4 по обращению.
 */
export async function triageDoneTx(tx: Tx, ticketId: string): Promise<boolean> {
  if (await hasSuggestionsTx(tx, ticketId)) return true;
  const runs = await tx.select({ id: aiRuns.runId }).from(aiRuns).where(and(eq(aiRuns.ticketId, ticketId), eq(aiRuns.purpose, 'triage'), eq(aiRuns.outcome, 'ok'))).limit(1);
  return runs.length > 0;
}

export async function suggestionsTx(tx: Tx, ticketId: string, opts: { lock?: boolean } = {}): Promise<SuggestionRow[]> {
  const query = tx
    .select({ suggestionId: aiTriageSuggestions.suggestionId, field: aiTriageSuggestions.field, value: aiTriageSuggestions.value, status: aiTriageSuggestions.status, decidedOn: aiTriageSuggestions.decidedOn })
    .from(aiTriageSuggestions)
    .where(eq(aiTriageSuggestions.ticketId, ticketId))
    .orderBy(asc(aiTriageSuggestions.field));
  return opts.lock ? query.for('update') : query;
}

export async function markSuggestionsTx(tx: Tx, ids: readonly string[], status: Exclude<TriageStatus, 'pending'>, userId: string, now: Date): Promise<void> {
  if (ids.length === 0) return;
  // audit-exempt: журнал пишет вызывающий acceptTriage (hdt/api/triage.ts) действием ticket.triage_accepted той же транзакцией
  await tx
    .update(aiTriageSuggestions)
    .set({ status, decidedBy: userId, decidedOn: now })
    .where(and(inArray(aiTriageSuggestions.suggestionId, [...ids]), eq(aiTriageSuggestions.status, 'pending')));
}

/**
 * Ручная смена поля закрывает ждущие предложения этого поля (HDA1, часть Г, решение 0564): то же значение, что у
 * предложения, принято, другое отклонено. Возвращает число закрытых.
 */
export async function closeSuggestionsByEditTx(tx: Tx, input: { ticketId: string; field: TriageField; value: string | null; userId: string; now: Date }): Promise<number> {
  const pending = await tx
    .select({ suggestionId: aiTriageSuggestions.suggestionId, value: aiTriageSuggestions.value })
    .from(aiTriageSuggestions)
    .where(and(eq(aiTriageSuggestions.ticketId, input.ticketId), eq(aiTriageSuggestions.field, input.field), eq(aiTriageSuggestions.status, 'pending')))
    .for('update');
  const same = pending.filter((row) => row.value === input.value).map((row) => row.suggestionId);
  const other = pending.filter((row) => row.value !== input.value).map((row) => row.suggestionId);
  // audit-exempt: журнал пишет вызывающий setTypeTx и setModuleTx (hdt) действием ticket.type_changed или ticket.module_changed той же транзакцией
  await markSuggestionsTx(tx, same, 'accepted', input.userId, input.now);
  await markSuggestionsTx(tx, other, 'rejected', input.userId, input.now);
  return pending.length;
}

/** Поля, которые ночная задача отключила и администратор ещё не включил обратно (FR-TRI-04). */
export async function activeFieldOffsTx(tx: Tx): Promise<{ offId: string; field: TriageField; share: number; decisions: number; createdOn: Date }[]> {
  const rows = await tx
    .select({ offId: aiTriageFieldOffs.offId, field: aiTriageFieldOffs.field, share: aiTriageFieldOffs.share, decisions: aiTriageFieldOffs.decisions, createdOn: aiTriageFieldOffs.createdOn })
    .from(aiTriageFieldOffs)
    .where(isNull(aiTriageFieldOffs.liftedOn));
  return rows.map((r) => ({ ...r, share: Number(r.share) }));
}

/** Предложение без решения дольше этого считается непринятым в доле FR-TRI-04: сотрудник прошёл мимо. */
const IGNORED_AFTER_DAYS = 7;

/**
 * Доля принятых по полю за календарный месяц момента now (по Ташкенту): принятые к решённым, где решённым считается
 * принятое, отклонённое и ждущее дольше 7 дней. Поле ниже 70% при не менее чем 30 решениях отключается, если в этом
 * месяце его ещё не отключали (снятое администратором отключение ночь не возвращает). Возвращает отключённые поля.
 */
export async function reviewFieldsTx(tx: Tx, now: Date): Promise<TriageField[]> {
  const month = sql<string>`date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${AI_DAY_TIME_ZONE})::date`;
  const from = sql`date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${AI_DAY_TIME_ZONE}) at time zone ${AI_DAY_TIME_ZONE}`;
  const ignoredBefore = new Date(now.getTime() - IGNORED_AFTER_DAYS * 86_400_000);
  const rows = await tx
    .select({
      field: aiTriageSuggestions.field,
      decided: sql<number>`count(*)::int`,
      accepted: sql<number>`count(*) filter (where ${aiTriageSuggestions.status} = 'accepted')::int`,
    })
    .from(aiTriageSuggestions)
    .where(
      and(
        gte(aiTriageSuggestions.createdOn, from),
        lt(aiTriageSuggestions.createdOn, now),
        or(isNotNull(aiTriageSuggestions.decidedOn), lt(aiTriageSuggestions.createdOn, ignoredBefore)),
      ),
    )
    .groupBy(aiTriageSuggestions.field);
  const off: TriageField[] = [];
  for (const row of rows) {
    // Резюме и пометка приоритета только показываются сотруднику: их "принятие" ничего не меняет в обращении, доля
    // принятых у них не говорит о качестве (долг M5b M7, план M5c, задача 11).
    if (!(TRIAGE_APPLIED_FIELDS as readonly string[]).includes(row.field) || row.decided < TRIAGE_REVIEW_MIN) continue;
    const share = row.accepted / row.decided;
    if (share >= TRIAGE_REVIEW_SHARE) continue;
    const inserted = await tx
      .insert(aiTriageFieldOffs)
      .values({ field: row.field, month, share: share.toFixed(4), decisions: row.decided })
      .onConflictDoNothing()
      .returning({ id: aiTriageFieldOffs.offId });
    if (inserted.length > 0) {
      off.push(row.field);
      // Отключение меняет поведение разбора, как снятие его администратором: журнал аудита той же транзакцией (HDA2, К7).
      await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'ai.triage_field_off', diff: { field: row.field, share: Number(share.toFixed(4)), decisions: row.decided } });
    }
  }
  return off.sort();
}

export async function liftFieldOffTx(tx: Tx, offId: string, userId: string): Promise<{ field: TriageField } | null> {
  const [row] = await tx
    .update(aiTriageFieldOffs)
    .set({ liftedOn: new Date(), liftedBy: userId })
    .where(and(eq(aiTriageFieldOffs.offId, offId), isNull(aiTriageFieldOffs.liftedOn)))
    .returning({ field: aiTriageFieldOffs.field });
  return row ?? null;
}

/** Найденные решения последнего вызова первой линии по обращению, где они записаны. */
export async function latestFoundTx(tx: Tx, ticketId: string): Promise<FoundRef[]> {
  const [row] = await tx
    .select({ found: aiRuns.found })
    .from(aiRuns)
    .where(and(eq(aiRuns.ticketId, ticketId), isNotNull(aiRuns.found)))
    .orderBy(desc(aiRuns.createdOn))
    .limit(1);
  return row?.found ?? [];
}

export async function recordFoundTx(tx: Tx, runId: string, found: FoundRef[]): Promise<void> {
  await tx.update(aiRuns).set({ found: found.slice(0, 3) }).where(eq(aiRuns.runId, runId));
}
