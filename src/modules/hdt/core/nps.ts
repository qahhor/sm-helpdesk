import 'server-only';
import { and, asc, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { memberSinceTx } from '@/modules/hdu/api/members';
import { HdtError } from '../error';
import { npsDue, npsPostpone, type NpsWindow, npsWindowOpen } from '../nps';
import type { NpsChannel, NpsState } from '../pref';
import { npsResponses } from '../schema';

// Модуль hdt, слой core: опрос NPS (план SQ1, шаг SQ1-1; решение 0421). Клиент отвечает и откладывает за себя в
// текущей организации; правила окна (nps.ts) проверяются под блокировкой последней строки участника, поэтому две
// вкладки не откроют два окна. Показатели читают сотрудники; заметку о разборе критика пишут Customer Care и
// администратор с записью в журнал аудита в той же транзакции.

async function lastWindowTx(tx: Tx, actor: ClientActor, lock: boolean): Promise<(NpsWindow & { responseId: string }) | null> {
  const query = tx
    .select({ responseId: npsResponses.responseId, state: npsResponses.state, createdOn: npsResponses.createdOn, postponeCount: npsResponses.postponeCount, postponedUntil: npsResponses.postponedUntil })
    .from(npsResponses)
    .where(and(eq(npsResponses.userId, actor.userId), eq(npsResponses.orgId, actor.orgId)))
    .orderBy(desc(npsResponses.createdOn), desc(npsResponses.responseId))
    .limit(1);
  const [row] = lock ? await query.for('update') : await query;
  return row ?? null;
}

/** Показывать ли участнику опрос сейчас. Служебная организация, отключённое членство: нет. */
export async function npsPromptTx(actor: ClientActor, now: Date): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const memberSince = await memberSinceTx(tx, actor.orgId, actor.userId);
    if (!memberSince) return false;
    return npsDue({ now, memberSince, last: await lastWindowTx(tx, actor, false) });
  });
}

/** Блокировка окон участника на время решения: две вкладки ждут друг друга, а не открывают два окна. */
const lockParticipant = (tx: Tx, actor: ClientActor) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`nps:${actor.orgId}:${actor.userId}`}, 0))`);

/** Ответ участника. Окно закрыто (уже ответил или пропустил меньше 90 дней назад): already_rated. */
export async function answerNpsTx(actor: ClientActor, input: { score: number; comment: string | null; channel: NpsChannel }, now: Date): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockParticipant(tx, actor);
    const memberSince = await memberSinceTx(tx, actor.orgId, actor.userId);
    if (!memberSince) throw new HdtError('forbidden');
    const last = await lastWindowTx(tx, actor, true);
    const values = { state: 'answered' as NpsState, score: input.score, comment: input.comment, channel: input.channel, postponedUntil: null, answeredOn: now };
    if (npsWindowOpen(last, now)) {
      await tx.update(npsResponses).set(values).where(eq(npsResponses.responseId, last.responseId));
      return;
    }
    if (!npsDue({ now, memberSince, last })) throw new HdtError('already_rated');
    await tx.insert(npsResponses).values({ orgId: actor.orgId, userId: actor.userId, ...values });
  });
}

/** "Спросить позже". Опрос сейчас не положен: invalid_input (кнопки не было на странице). */
export async function postponeNpsTx(actor: ClientActor, now: Date): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockParticipant(tx, actor);
    const memberSince = await memberSinceTx(tx, actor.orgId, actor.userId);
    if (!memberSince) throw new HdtError('forbidden');
    const last = await lastWindowTx(tx, actor, true);
    if (!npsDue({ now, memberSince, last })) throw new HdtError('invalid_input');
    const step = npsPostpone({ now, last });
    const values = { state: step.state, postponeCount: step.postponeCount, postponedUntil: step.postponedUntil };
    if (step.reuse && last) await tx.update(npsResponses).set(values).where(eq(npsResponses.responseId, last.responseId));
    else await tx.insert(npsResponses).values({ orgId: actor.orgId, userId: actor.userId, ...values });
  });
}

export type NpsAnswerRow = {
  responseId: string;
  orgId: string;
  userId: string;
  score: number;
  comment: string | null;
  channel: NpsChannel;
  answeredOn: Date;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedOn: Date | null;
};

export type NpsRange = { from: Date; to: Date };

const answeredIn = (range: NpsRange) => and(eq(npsResponses.state, 'answered'), gte(npsResponses.answeredOn, range.from), lt(npsResponses.answeredOn, range.to));

/** Ответы периода по времени ответа (индекс hdt_nps_responses_i3), новые первыми, не больше limit. */
export function npsAnswersTx(tx: Tx, range: NpsRange, limit: number, onlyDetractors = false): Promise<NpsAnswerRow[]> {
  return tx
    .select({
      responseId: npsResponses.responseId,
      orgId: npsResponses.orgId,
      userId: npsResponses.userId,
      score: sql<number>`${npsResponses.score}::int`,
      comment: npsResponses.comment,
      channel: sql<NpsChannel>`${npsResponses.channel}`,
      answeredOn: sql<Date>`${npsResponses.answeredOn}`.mapWith(npsResponses.answeredOn),
      reviewNote: npsResponses.reviewNote,
      reviewedBy: npsResponses.reviewedBy,
      reviewedOn: npsResponses.reviewedOn,
    })
    .from(npsResponses)
    .where(and(answeredIn(range), onlyDetractors ? lte(npsResponses.score, 6) : undefined))
    .orderBy(desc(npsResponses.answeredOn), asc(npsResponses.responseId))
    .limit(limit);
}

/** Окна опроса, открытые в периоде, по исходу: доля ответивших среди спрошенных. */
export async function npsWindowsTx(tx: Tx, range: NpsRange): Promise<Record<NpsState, number>> {
  const rows = await tx
    .select({ state: npsResponses.state, count: sql<number>`count(*)::int` })
    .from(npsResponses)
    .where(and(gte(npsResponses.createdOn, range.from), lt(npsResponses.createdOn, range.to)))
    .groupBy(npsResponses.state);
  const result: Record<NpsState, number> = { postponed: 0, skipped: 0, answered: 0 };
  for (const row of rows) result[row.state] = row.count;
  return result;
}

/** Последний ответ участников организации за окно опроса: карточка организации у сотрудника. */
export function orgNpsAnswersTx(tx: Tx, orgId: string, since: Date): Promise<{ score: number; answeredOn: Date }[]> {
  return tx
    .select({ score: sql<number>`${npsResponses.score}::int`, answeredOn: sql<Date>`${npsResponses.answeredOn}`.mapWith(npsResponses.answeredOn) })
    .from(npsResponses)
    .where(and(eq(npsResponses.orgId, orgId), eq(npsResponses.state, 'answered'), gte(npsResponses.answeredOn, since)))
    .orderBy(desc(npsResponses.answeredOn))
    .limit(500);
}

/** Критики NPS (0-6) по организациям с ответами не раньше since (план SQ1, решение 0426): признак "нужно внимание". */
export function npsDetractorsByOrgTx(tx: Tx, since: Date, orgId: string | null): Promise<{ orgId: string; answers: number; detractors: number }[]> {
  return tx
    .select({ orgId: npsResponses.orgId, answers: sql<number>`count(*)::int`, detractors: sql<number>`(count(*) filter (where ${npsResponses.score} <= 6))::int` })
    .from(npsResponses)
    .where(and(eq(npsResponses.state, 'answered'), gte(npsResponses.answeredOn, since), orgId ? eq(npsResponses.orgId, orgId) : undefined))
    .groupBy(npsResponses.orgId);
}

/**
 * Заметка о разборе ответа критика (0-6). Одной транзакцией с записью журнала; текст заметки в журнал не идёт. Роль,
 * оценку и автора проверяет ещё и триггер базы (миграция 0370).
 */
export async function saveNpsReviewTx(actor: StaffActor, responseId: string, note: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ orgId: npsResponses.orgId, score: npsResponses.score, state: npsResponses.state, hadNote: sql<boolean>`${npsResponses.reviewNote} is not null` })
      .from(npsResponses)
      .where(eq(npsResponses.responseId, responseId))
      .limit(1)
      .for('update');
    if (!row) throw new HdtError('not_found');
    if (row.state !== 'answered' || row.score === null || row.score > 6) throw new HdtError('invalid_input');
    await tx.update(npsResponses).set({ reviewNote: note, reviewedBy: actor.userId }).where(eq(npsResponses.responseId, responseId));
    await writeAudit(tx, { action: 'nps.reviewed', objectType: 'nps_response', objectId: responseId, orgId: row.orgId, diff: { score: row.score, updated: row.hadNote } });
  });
}
