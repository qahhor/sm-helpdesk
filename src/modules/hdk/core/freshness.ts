import 'server-only';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import { followUpDueDate, localDate, type WorkDays } from '../freshness';
import { FOLLOW_UP_WORKING_DAYS, KB_DAY_TIME_ZONE, type NeedsReviewReason, VERIFY_ESCALATION_DAYS } from '../pref';
import { kbArticles, kbArticleVersions, kbReviews } from '../schema';
import type { ArticleRow } from './editor';
import { notifyFlowTx } from './flow-notify';

// Модуль hdk, слой core: актуальность статьи (веха K2, задача 5; KB-21, KB-09, SK7; решения 16, 17 плана K2, решение
// 0213). Срок "проверена до" ставит публикация оригинала и подтверждение владельца; ежедневная задача kb.freshness
// помечает просроченные, через 14 суток передаёт задачу управляющим и напоминает о последующей проверке срочных правок.
// Читатели, подсказка и первая линия видят статью как раньше: пометка живёт только в hdk_articles.

/**
 * Сегодня по Ташкенту плюс срок актуальности пространства статьи (hdk_spaces.review_period_days, веха K2, задача 3;
 * решение 0211): SQL-выражение даты для изменения hdk_articles. Срок пространства пустой: даты нет, напоминания нет.
 */
const verifiedUntilSql = sql<string | null>`(select (now() at time zone ${KB_DAY_TIME_ZONE})::date + s.review_period_days from hdk_spaces s where s.space_id = hdk_articles.space_id)`;

/** Новый срок и снятая пометка (публикация оригинала, подтверждение). Возвращает новый срок. */
export async function refreshVerifiedTx(tx: Tx, articleId: string): Promise<string | null> {
  const [row] = await tx
    .update(kbArticles)
    .set({ verifiedUntil: verifiedUntilSql, needsReviewReason: null, needsReviewSince: null, reviewEscalatedOn: null })
    .where(eq(kbArticles.articleId, articleId))
    .returning({ verifiedUntil: kbArticles.verifiedUntil });
  return row?.verifiedUntil ?? null;
}

/** Адресаты задачи статьи: владелец с уровнем автора в её пространстве, иначе управляющие пространства. */
export async function addresseesTx(tx: Tx, article: { spaceId: string; ownerId: string | null }): Promise<string[]> {
  if (article.ownerId) {
    const rows = await tx.execute<{ level: number }>(sql`select app.kb_user_level(${article.spaceId}::uuid, ${article.ownerId}::uuid) as level`);
    if (Number(rows.rows[0]?.level ?? 0) >= 2) return [article.ownerId];
  }
  return managersTx(tx, article.spaceId);
}

async function managersTx(tx: Tx, spaceId: string): Promise<string[]> {
  const rows = await tx.execute<{ ids: string[] | null }>(sql`select app.kb_space_managers(${spaceId}::uuid)::text[] as ids`);
  return rows.rows[0]?.ids ?? [];
}

type Marked = { articleId: string; number: number; spaceId: string; ownerId: string | null };

/**
 * Пометка "требует проверки" (KB-21): действующие статьи с опубликованной копией и без пометки. По модулям (релиз
 * модуля, K6: reason release), по статьям (отправил публикующий, массовое действие) или истёкшие (задача kb.freshness).
 * Журнал kb.needs_review_marked и уведомление kb_verify_due владельцу или управляющим по каждой статье. Возвращает число.
 */
export async function markNeedsReviewTx(
  tx: Tx,
  input: { reason: NeedsReviewReason; moduleIds?: readonly string[]; articleIds?: readonly string[]; expiredBefore?: string; /** Не больше стольких статей за вызов (порция задачи kb.freshness). */ limit?: number },
  actorId: string | null = null,
): Promise<number> {
  const scope = [
    eq(kbArticles.status, 'active'),
    isNull(kbArticles.needsReviewReason),
    sql`exists (select 1 from hdk_published p where p.article_id = ${kbArticles.articleId})`,
    input.moduleIds ? inArray(kbArticles.moduleId, [...input.moduleIds]) : undefined,
    input.articleIds ? inArray(kbArticles.articleId, [...input.articleIds]) : undefined,
    input.expiredBefore ? sql`${kbArticles.verifiedUntil} < ${input.expiredBefore}::date` : undefined,
  ];
  if ((input.moduleIds && input.moduleIds.length === 0) || (input.articleIds && input.articleIds.length === 0)) return 0;
  const rows: Marked[] = await tx
    .update(kbArticles)
    .set({ needsReviewReason: input.reason, needsReviewSince: sql`now()`, reviewEscalatedOn: null })
    .where(
      input.limit === undefined
        ? and(...scope)
        : // Порция: строки, которые держит другая транзакция, остаются следующей порции.
          sql`${kbArticles.articleId} in (${tx
            .select({ articleId: kbArticles.articleId })
            .from(kbArticles)
            .where(and(...scope))
            .orderBy(kbArticles.verifiedUntil, kbArticles.number)
            .limit(input.limit)
            .for('update', { skipLocked: true })})`,
    )
    .returning({ articleId: kbArticles.articleId, number: kbArticles.number, spaceId: kbArticles.spaceId, ownerId: kbArticles.ownerId });
  await afterMarkTx(tx, rows, input.reason, actorId);
  return rows.length;
}

/**
 * Журнал kb.needs_review_marked и задача владельцу по отмеченным статьям, в транзакции пометки. Общая для пометок
 * системы и пометки из обращения (app.kb_flag_needs_fix, решение 0239).
 */
export async function afterMarkTx(tx: Tx, rows: readonly Marked[], reason: NeedsReviewReason, actorId: string | null): Promise<void> {
  for (const row of rows) {
    await writeAudit(tx, { action: 'kb.needs_review_marked', objectType: 'solution', objectId: row.articleId, diff: { number: row.number, reason } });
    await notifyFlowTx(tx, { kind: 'kb_verify_due', to: await addresseesTx(tx, row), actorId, article: row, title: '' });
  }
}

/**
 * Пометка "статью нужно исправить" из обращения от имени сотрудника (решение 0239): функция базы app.kb_flag_needs_fix
 * проверяет уровень 2 в пространстве статьи и ставит только пометку feedback; журнал и задача владельцу в той же
 * транзакции. true: статья отмечена сейчас; false: пометка уже стоит или статья не опубликована.
 */
export async function flagNeedsFixTx(tx: Tx, articleId: string, actorId: string): Promise<boolean> {
  const result = await tx.execute<{ article_id: string; article_number: string; space_id: string; owner_id: string | null }>(sql`select * from app.kb_flag_needs_fix(${articleId}::uuid)`);
  const rows: Marked[] = result.rows.map((row) => ({ articleId: row.article_id, number: Number(row.article_number), spaceId: row.space_id, ownerId: row.owner_id }));
  await afterMarkTx(tx, rows, 'feedback', actorId);
  return rows.length > 0;
}

/** Подтверждение актуальности одним действием: срок продлевается, пометка снимается. Журнал kb.verified. */
export async function confirmVerifiedTx(tx: Tx, article: ArticleRow): Promise<string | null> {
  const verifiedUntil = await refreshVerifiedTx(tx, article.articleId);
  await writeAudit(tx, { action: 'kb.verified', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, verifiedUntil } });
  return verifiedUntil;
}

/** Смена владельца статьи: новый владелец с уровнем автора в её пространстве. Журнал kb.owner_changed. */
export async function setOwnerTx(tx: Tx, article: ArticleRow, ownerId: string): Promise<'changed' | 'same' | 'not_author'> {
  if (article.ownerId === ownerId) return 'same';
  const rows = await tx.execute<{ level: number }>(sql`select app.kb_user_level(${article.spaceId}::uuid, ${ownerId}::uuid) as level`);
  if (Number(rows.rows[0]?.level ?? 0) < 2) return 'not_author';
  await tx.update(kbArticles).set({ ownerId }).where(eq(kbArticles.articleId, article.articleId));
  await writeAudit(tx, { action: 'kb.owner_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, from: article.ownerId, to: ownerId } });
  return 'changed';
}

export type SweepReport = { marked: number; escalated: number; reminded: number };

/**
 * Шаг 1 задачи kb.freshness: статьи с истёкшим сроком получают пометку expired. С limit это одна порция: слой api
 * ведёт порции в своих транзакциях (W15, строка A2.4; долг K2 B12), чтобы день с большим числом истёкших статей не
 * шёл одной длинной транзакцией.
 */
export function markExpiredTx(tx: Tx, now: Date, limit?: number): Promise<number> {
  return markNeedsReviewTx(tx, { reason: 'expired', expiredBefore: localDate(now, KB_DAY_TIME_ZONE), ...(limit === undefined ? {} : { limit }) });
}

/**
 * Ежедневная задача kb.freshness (от system). 1) Срок истёк: пометка expired и задача владельцу. 2) Пометка старше 14
 * суток: задача один раз уходит управляющим (SK7), журнал kb.verify_escalated. 3) Последующая проверка срочной правки,
 * срок которой (3 рабочих дня) наступил сегодня: напоминание второму сотруднику. Запуск раз в сутки: напоминание одно.
 */
export async function freshnessSweepTx(tx: Tx, now: Date, calendar: WorkDays): Promise<SweepReport> {
  const today = localDate(now, KB_DAY_TIME_ZONE);
  const marked = await markExpiredTx(tx, now);

  const stale = new Date(now.getTime() - VERIFY_ESCALATION_DAYS * 24 * 60 * 60_000);
  const escalated = await tx
    .update(kbArticles)
    .set({ reviewEscalatedOn: sql`now()` })
    .where(and(eq(kbArticles.status, 'active'), isNotNull(kbArticles.needsReviewReason), isNull(kbArticles.reviewEscalatedOn), sql`${kbArticles.needsReviewSince} <= ${stale.toISOString()}::timestamptz`))
    .returning({ articleId: kbArticles.articleId, number: kbArticles.number, spaceId: kbArticles.spaceId, reason: kbArticles.needsReviewReason });
  for (const row of escalated) {
    await writeAudit(tx, { action: 'kb.verify_escalated', objectType: 'solution', objectId: row.articleId, diff: { number: row.number, reason: row.reason } });
    await notifyFlowTx(tx, { kind: 'kb_verify_escalated', to: await managersTx(tx, row.spaceId), actorId: null, article: row, title: '' });
  }

  const followUps = await tx
    .select({ reviewerId: kbReviews.reviewerId, createdOn: kbReviews.createdOn, articleId: kbReviews.articleId, number: kbArticles.number, title: kbArticleVersions.title })
    .from(kbReviews)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbReviews.articleId))
    .innerJoin(kbArticleVersions, eq(kbArticleVersions.versionId, kbReviews.versionId))
    .where(and(eq(kbReviews.kind, 'follow_up'), eq(kbReviews.state, 'requested'), sql`${kbReviews.createdOn} > ${new Date(now.getTime() - 60 * 24 * 60 * 60_000).toISOString()}::timestamptz`));
  let reminded = 0;
  for (const row of followUps) {
    if (followUpDueDate(row.createdOn, FOLLOW_UP_WORKING_DAYS, calendar) !== today) continue;
    reminded += await notifyFlowTx(tx, { kind: 'kb_follow_up_requested', to: [row.reviewerId], actorId: null, article: row, title: row.title });
  }
  return { marked, escalated: escalated.length, reminded };
}
