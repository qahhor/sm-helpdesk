import 'server-only';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { safeParseSolutionDoc } from '../doc-schema';
import { kbArticles, kbArticleVersions, kbReviews } from '../schema';
import { untrustedTextHash } from './untrusted';
import { type ArticleRow, lockArticleTx, versionByIdTx } from './editor';
import { assertPublishAllowedTx, transitionTx } from './flow';
import { notifyFlowTx } from './flow-notify';
import { archiveTx, originalPublishedTx, publishTx, type PublishOutcome, type Review, reviewTx } from './publish';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой core: публикация по дате, срочная правка, архив по дате (веха K2, задача 4; ТЗ 18.7 строки 4327-4342,
// 18.10; KB-24, KB-44; решения 10-12 плана K2, решение 0212). Сама публикация всегда идёт через publishTx: и сотрудника,
// и задачи kb.publish_due от system. Работает внутри withActor; переходы окончательно разрешает триггер версии.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Есть ли у статьи опубликованная версия языка: срочной бывает только правка опубликованного (решение 10). */
async function hasPublishedTx(tx: Tx, articleId: string, locale: Locale): Promise<boolean> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  return Boolean(row);
}

/** Уровень другого сотрудника в пространстве статьи (app.kb_user_level, миграция 0161). */
async function userLevelTx(tx: Tx, spaceId: string, userId: string): Promise<number> {
  const rows = await tx.execute<{ level: number }>(sql`select app.kb_user_level(${spaceId}::uuid, ${userId}::uuid) as level`);
  return Number(rows.rows[0]?.level ?? 0);
}

/** Второй сотрудник последующей проверки срочной правки: не сам публикующий и с уровнем рецензента в пространстве статьи. */
export async function followUpReviewerOkTx(tx: Tx, article: Pick<ArticleRow, 'spaceId'>, input: { followUpReviewerId: string; userId: string }): Promise<boolean> {
  return input.followUpReviewerId !== input.userId && (await userLevelTx(tx, article.spaceId, input.followUpReviewerId)) >= KB_LEVELS.reviewer;
}

/** Кандидаты последующей проверки из перечня: уровень рецензента в пространстве статьи, не сам публикующий. */
export async function followUpCandidatesTx(tx: Tx, article: Pick<ArticleRow, 'spaceId'>, input: { candidates: readonly string[]; userId: string }): Promise<Set<string>> {
  const ids = [...new Set(input.candidates)].filter((id) => UUID.test(id) && id !== input.userId);
  if (ids.length === 0) return new Set();
  const rows = await tx.execute<{ id: string }>(sql`select u::text as id from unnest(${`{${ids.join(',')}}`}::uuid[]) as u where app.kb_user_level(${article.spaceId}::uuid, u) >= ${KB_LEVELS.reviewer}`);
  return new Set(rows.rows.map((r) => r.id));
}

export type UrgentPrep = { status: 'ready'; revision: string } | { status: 'urgent_first' } | { status: 'reviewer' } | { status: 'conflict' };

/**
 * Срочная правка (KB-44, решение 10): черновик языка, у которого уже есть опубликованная версия, помечается срочным,
 * второй сотрудник с уровнем рецензента и не сам публикующий. Возвращает новую версию строки для publishTx.
 */
export async function prepareUrgentTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; revision: string; followUpReviewerId: string; userId: string }): Promise<UrgentPrep> {
  await lockArticleTx(tx, article.articleId);
  if (!(await hasPublishedTx(tx, article.articleId, input.locale))) return { status: 'urgent_first' };
  if (!(await followUpReviewerOkTx(tx, article, input))) return { status: 'reviewer' };
  const [row] = await tx
    .update(kbArticleVersions)
    .set({ isUrgent: true })
    .where(
      and(
        eq(kbArticleVersions.versionId, input.versionId),
        eq(kbArticleVersions.articleId, article.articleId),
        eq(kbArticleVersions.locale, input.locale),
        eq(kbArticleVersions.state, 'draft'),
        sql`${kbArticleVersions.modifiedOn} = ${input.revision}::timestamptz`,
      ),
    )
    .returning({ revision: sql<string>`${kbArticleVersions.modifiedOn}::text` });
  return row ? { status: 'ready', revision: row.revision } : { status: 'conflict' };
}

export type ScheduleOutcome =
  | { status: 'scheduled'; scheduledAt: string }
  | ({ status: 'not_ready' } & Review)
  | Extract<PublishOutcome, { status: 'not_allowed' | 'conflict' | 'not_found' }>;

/**
 * Отложенная публикация (KB-24, решение 11): утверждённая версия становится запланированной. Панель готовности,
 * проверка FR-SOL-04 и отметки недоверенного текста проходят сейчас, как при публикации: текст утверждённой версии
 * больше не меняется, задача kb.publish_due публикует ровно его.
 */
export async function scheduleTx(
  tx: Tx,
  article: ArticleRow,
  input: { locale: Locale; versionId: string; revision: string; scheduledAt: Date; confirmFindings: boolean; untrustedConfirmed?: readonly string[]; allowedDomains: readonly string[] },
): Promise<ScheduleOutcome> {
  await lockArticleTx(tx, article.articleId);
  const version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId, { lock: true });
  if (!version) return { status: 'not_found' };
  if (version.revision !== input.revision || version.state !== 'approved') return { status: 'conflict' };
  const check = await assertPublishAllowedTx(tx, article, { locale: input.locale, versionId: version.versionId });
  if (!check.ok) return check.reason === 'state' ? { status: 'conflict' } : { status: 'not_allowed', reason: check.reason };
  const parsed = safeParseSolutionDoc(version.doc);
  if (!parsed.success) return { status: 'not_found' };
  const original = input.locale !== article.originalLocale ? await originalPublishedTx(tx, article) : null;
  const review = await reviewTx(
    tx,
    article,
    // "Коротко" версии: пункт готовности обязателен (решение 0209), без поля он видел бы пустое.
    { title: version.title, doc: parsed.data, isMachine: version.isMachine, sourceVersionId: version.sourceVersionId, untrustedConfirmed: version.untrustedConfirmed, summary: version.summary },
    input.allowedDomains,
    original,
  );
  if (!review.readiness.ready || review.filesNotClean.length > 0 || (review.readiness.needsConfirm && !input.confirmFindings)) return { status: 'not_ready', ...review };
  if (review.untrusted) {
    const confirmed = new Set([...review.untrusted.confirmed, ...(input.untrustedConfirmed ?? [])]);
    if (review.untrusted.findings.some((f) => !confirmed.has(f.fingerprint))) return { status: 'not_ready', ...review };
    if (review.untrusted.findings.length > 0) {
      const fingerprints = review.untrusted.findings.map((f) => f.fingerprint);
      await tx.update(kbArticleVersions).set({ untrustedConfirmed: { textHash: untrustedTextHash({ title: version.title, doc: parsed.data }), fingerprints } }).where(eq(kbArticleVersions.versionId, version.versionId));
      await writeAudit(tx, { action: 'solution.untrusted_confirmed', objectType: 'article', objectId: article.articleId, diff: { versionId: version.versionId, findings: fingerprints.length } });
    }
  }
  if (!(await transitionTx(tx, { versionId: version.versionId, from: 'approved', to: 'scheduled', scheduledAt: input.scheduledAt }))) return { status: 'conflict' };
  const scheduledAt = input.scheduledAt.toISOString();
  await writeAudit(tx, {
    action: 'kb.version_scheduled',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: version.number, scheduledAt, findingsConfirmed: review.findings.length },
  });
  return { status: 'scheduled', scheduledAt };
}

/** Отмена даты: запланированная версия снова утверждённая (ТЗ 18.7, scheduled -> approved). */
export async function cancelScheduleTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string }): Promise<'cancelled' | 'conflict'> {
  await lockArticleTx(tx, article.articleId);
  const version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId, { lock: true });
  if (!version || version.state !== 'scheduled') return 'conflict';
  if (!(await transitionTx(tx, { versionId: version.versionId, from: 'scheduled', to: 'approved' }))) return 'conflict';
  await writeAudit(tx, { action: 'kb.schedule_cancelled', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, locale: input.locale, version: version.number } });
  return 'cancelled';
}

/** Отказ базы с кодом SQLSTATE (ошибка драйвера или обёртка Drizzle с ней в cause): нарушение прав, ограничения. */
function isDbRefusal(error: unknown): boolean {
  const code = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '');
  const sqlstate = code(error) || (error && typeof error === 'object' && 'cause' in error ? code((error as { cause: unknown }).cause) : '');
  return /^(42501|23\d{3}|55P03)$/.test(sqlstate);
}

export type DueVersion = { versionId: string; articleNumber: number; locale: Locale };

/** Запланированные версии не архивных статей, время которых наступило (читает система). */
export async function dueVersionsTx(tx: Tx, now: Date, limit: number): Promise<DueVersion[]> {
  return tx
    .select({ versionId: kbArticleVersions.versionId, articleNumber: kbArticles.number, locale: kbArticleVersions.locale })
    .from(kbArticleVersions)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbArticleVersions.articleId))
    // База в архиве (план HDK3, Ж2): публикация по дате ждёт возврата базы.
    // Статья в архиве по дате не возвращается (Б1, решение 0513): архив отменяет расписание, старые строки пропускаются.
    .where(and(eq(kbArticleVersions.state, 'scheduled'), ne(kbArticles.status, 'archived'), sql`${kbArticles.spaceId} <> all ((select app.kb_archived_spaces())::uuid[])`, sql`${kbArticleVersions.scheduledAt} <= ${now.toISOString()}::timestamptz`))
    .orderBy(kbArticleVersions.scheduledAt)
    .limit(limit);
}

export type StaleReason = 'base_changed' | 'not_ready' | 'not_allowed' | 'failed';
export type DueOutcome = { status: 'published' } | { status: 'stale'; reason: StaleReason } | { status: 'skipped' };

/** Неудач публикации по дате подряд, после которых версия возвращается в утверждённые (план HDK2, К19). */
export const PUBLISH_FAILURES_MAX = 3;

/**
 * Публикация запланированной версии задачей (решение 11): тем же publishTx от system. Если действующая версия языка с
 * момента утверждения сменилась (срочная правка) или текст больше не проходит проверки публикации, версия
 * возвращается в утверждённые, назначивший дату получает уведомление kb_schedule_stale.
 */
export async function publishDueTx(tx: Tx, article: ArticleRow, due: DueVersion, input: { now: Date; allowedDomains: readonly string[] }): Promise<DueOutcome> {
  await lockArticleTx(tx, article.articleId);
  const version = await versionByIdTx(tx, article.articleId, due.locale, due.versionId, { lock: true });
  if (!version || version.state !== 'scheduled') return { status: 'skipped' };
  const [base] = await tx
    .select({ baseVersionId: kbReviews.baseVersionId })
    .from(kbReviews)
    .where(and(eq(kbReviews.versionId, version.versionId), eq(kbReviews.kind, 'step'), eq(kbReviews.state, 'approved')))
    .orderBy(desc(kbReviews.round), desc(kbReviews.step))
    .limit(1);
  const [current] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, due.locale), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  let reason: StaleReason | null = (base?.baseVersionId ?? null) !== (current?.versionId ?? null) ? 'base_changed' : null;
  if (!reason) {
    // Отказ базы (триггер версии или копии) не обрывает задачу (находка B6, решение 0216): публикация идёт в точке
    // сохранения, при отказе версия возвращается в утверждённые с уведомлением, как при отказе кода, а не повторяется
    // каждую минуту, задерживая остальные версии пачки.
    const outcome = await tx
      .transaction((sp) =>
        publishTx(sp, article, {
          locale: due.locale,
          versionId: version.versionId,
          revision: version.revision,
          // Находки подтвердил публикующий при назначении даты; текст с тех пор не менялся (заморожен с утверждением).
          confirmFindings: true,
          untrustedConfirmed: version.untrustedConfirmed?.fingerprints ?? [],
          allowedDomains: input.allowedDomains,
          now: input.now,
        }),
      )
      .catch((error: unknown): PublishOutcome => {
        if (isDbRefusal(error)) return { status: 'not_allowed', reason: 'review' };
        throw error;
      });
    if (outcome.status === 'published') return { status: 'published' };
    reason = outcome.status === 'not_ready' ? 'not_ready' : 'not_allowed';
  }
  await returnScheduledTx(tx, article, { versionId: version.versionId, locale: due.locale, number: version.number, title: version.title }, reason);
  return { status: 'stale', reason };
}

/**
 * Запланированная версия снова утверждённая: журнал kb.schedule_stale с причиной и уведомление назначившему дату.
 * Назначивший это scheduled_by (миграция 0548); у версий, запланированных до неё, тот, кто последним менял строку.
 */
async function returnScheduledTx(tx: Tx, article: ArticleRow, version: { versionId: string; locale: Locale; number: number; title: string }, reason: StaleReason): Promise<void> {
  const [row] = await tx
    .select({ scheduledBy: kbArticleVersions.scheduledBy, modifiedBy: kbArticleVersions.modifiedBy })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, version.versionId))
    .limit(1);
  const scheduler = row?.scheduledBy ?? row?.modifiedBy ?? null;
  await transitionTx(tx, { versionId: version.versionId, from: 'scheduled', to: 'approved' });
  await writeAudit(tx, { action: 'kb.schedule_stale', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, locale: version.locale, version: version.number, reason } });
  await notifyFlowTx(tx, { kind: 'kb_schedule_stale', to: [scheduler && UUID.test(scheduler) ? scheduler : null], actorId: null, article, title: version.title });
}

/**
 * Сбой публикации по дате (не отказ базы, его publishDueTx сам переводит в stale): неудача учтена отдельной транзакцией
 * после отката. На PUBLISH_FAILURES_MAX-й версия возвращается в утверждённые с причиной failed, а не повторяется
 * каждую минуту, занимая голову пачки (план HDK2, К19).
 */
export async function recordDueFailureTx(tx: Tx, article: ArticleRow, due: DueVersion): Promise<'counted' | 'returned' | 'skipped'> {
  await lockArticleTx(tx, article.articleId);
  const [row] = await tx
    .update(kbArticleVersions)
    .set({ publishFailures: sql`least(${kbArticleVersions.publishFailures} + 1, 100)` })
    .where(and(eq(kbArticleVersions.versionId, due.versionId), eq(kbArticleVersions.state, 'scheduled')))
    .returning({ failures: kbArticleVersions.publishFailures, number: kbArticleVersions.number, title: kbArticleVersions.title });
  if (!row) return 'skipped';
  if (row.failures < PUBLISH_FAILURES_MAX) return 'counted';
  await returnScheduledTx(tx, article, { versionId: due.versionId, locale: due.locale, number: row.number, title: row.title }, 'failed');
  return 'returned';
}

/** Дата архива и замена (KB-24, решение 12). archiveAt null: дата снята. */
export async function scheduleArchiveTx(tx: Tx, article: ArticleRow, input: { archiveAt: Date | null; replacedById: string | null; replacedByNumber: number | null }): Promise<void> {
  await tx.update(kbArticles).set({ archiveAt: input.archiveAt, replacedById: input.replacedById }).where(eq(kbArticles.articleId, article.articleId));
  await writeAudit(tx, {
    action: 'kb.archive_scheduled',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, archiveAt: input.archiveAt?.toISOString() ?? null, replacedBy: input.replacedByNumber },
  });
}

/** Действующие статьи, дата архива которых наступила (читает система). */
export async function dueArchivesTx(tx: Tx, now: Date, limit: number): Promise<number[]> {
  const rows = await tx
    .select({ number: kbArticles.number })
    .from(kbArticles)
    .where(and(eq(kbArticles.status, 'active'), sql`${kbArticles.archiveAt} <= ${now.toISOString()}::timestamptz`))
    .orderBy(kbArticles.archiveAt)
    .limit(limit);
  return rows.map((r) => r.number);
}

/** Архив по дате задачей kb.archive_due тем же archiveTx; дата снимается, замена остаётся. */
export async function archiveDueTx(tx: Tx, article: ArticleRow, now: Date): Promise<boolean> {
  const [row] = await tx.select({ archiveAt: kbArticles.archiveAt }).from(kbArticles).where(eq(kbArticles.articleId, article.articleId)).limit(1);
  if (!row?.archiveAt || row.archiveAt.getTime() > now.getTime() || article.status !== 'active') return false;
  // Дату снимает сам archiveTx (решение 0513).
  await archiveTx(tx, article);
  await writeAudit(tx, { action: 'kb.archived_by_date', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, archiveAt: row.archiveAt.toISOString() } });
  return true;
}

/**
 * Последующая проверка срочной правки (KB-44): назначенный второй сотрудник подтверждает правку, задача закрыта. Замечание
 * к опубликованной правке пишется новой правкой (замечания к абзацу есть только у версии на проверке, решение 0210).
 */
export async function closeFollowUpTx(tx: Tx, input: { reviewId: string; userId: string }): Promise<'closed' | 'not_found' | 'not_reviewer' | 'conflict'> {
  const [review] = await tx
    .select({ articleId: kbReviews.articleId, versionId: kbReviews.versionId, reviewerId: kbReviews.reviewerId, state: kbReviews.state, kind: kbReviews.kind, locale: kbReviews.locale })
    .from(kbReviews)
    .where(eq(kbReviews.reviewId, input.reviewId))
    .limit(1)
    .for('update');
  if (!review || review.kind !== 'follow_up') return 'not_found';
  if (review.reviewerId !== input.userId) return 'not_reviewer';
  if (review.state !== 'requested') return 'conflict';
  await tx.update(kbReviews).set({ state: 'approved' }).where(eq(kbReviews.reviewId, input.reviewId));
  const [row] = await tx
    .select({ number: kbArticles.number, version: kbArticleVersions.number })
    .from(kbArticleVersions)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbArticleVersions.articleId))
    .where(eq(kbArticleVersions.versionId, review.versionId))
    .limit(1);
  await writeAudit(tx, { action: 'kb.follow_up_closed', objectType: 'solution', objectId: review.articleId, diff: { number: row?.number ?? null, locale: review.locale, version: row?.version ?? null } });
  return 'closed';
}
