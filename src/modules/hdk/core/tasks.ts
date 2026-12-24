import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { type NeedsReviewReason, REVIEW_MIN_OUTCOMES, REVIEW_NOT_HELPED_PERCENT, TASKS_GROUP_LIMIT, TRANSLATION_LIST_KINDS, type TranslationListKind, type VersionState } from '../pref';
import { taskMatch, type TaskSearch } from './task-match';
import { translationWorkTx } from './kb-list';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой core: "Мои задачи" (веха K2, задача 7; UX-W-10, KB-20; ТЗ 18.6 SK1 шаг 4, 18.11 строка 4870;
// решение 18 плана K2). Отдельной таблицы задач нет: группы строятся запросами из hdk_reviews, состояний версий и
// счётчиков статьи. Работает внутри withActor: политики отдают строки только пространств, где у сотрудника уровень
// не ниже 1, поэтому чужие пространства в задачи не попадают. Группа "Проверка актуальности" (задача 5, поток В,
// решение 0213): помеченные статьи, где я владелец с уровнем автора, и переданные управляющим, где мой уровень 5.

export type TaskRow = {
  number: number;
  title: string;
  locale: Locale;
  state: VersionState;
  /** С какого времени задача ждёт: запрос рецензии, возврат, правка черновика, утверждение. */
  since: Date;
};

export type ReviewTaskRow = TaskRow & { reviewId: string; step: number; steps: number };
export type ReturnedTaskRow = TaskRow & { openComments: number };

/** Запрос на проверку текста повторно используемого блока публичной статьи (решения 0225 и 0228). */
export type BlockReviewTaskRow = { blockId: string; name: string; locale: Locale; reviewId: string; step: number; steps: number; since: Date };

export type MyTasks = {
  /** Ждут моей проверки: шаг согласования назначен мне. */
  waitingReview: ReviewTaskRow[];
  /** Последующая проверка срочных правок (KB-44): строки follow_up на мне. */
  followUp: ReviewTaskRow[];
  /** Возвращены мне: черновик, последний раунд которого вернул рецензент, а я автор версии. */
  returned: ReturnedTaskRow[];
  /** Мои черновики: создал я или я владелец статьи; возвращённые в группе выше. */
  drafts: TaskRow[];
  /** Ждут публикации: утверждённые версии пространств, где у меня уровень публикующего. */
  waitingPublish: TaskRow[];
  /** На пересмотре по исходам (FR-SOL-19, этап 1): мои статьи с долей "не помогло" выше порога. */
  outcomes: TaskRow[];
  /** Проверка актуальности (KB-21, SK7): пометка "требует проверки"; escalated: задача передана управляющим. */
  verification: VerificationTaskRow[];
  /** Ждут моей проверки: шаг согласования блока публичной статьи назначен мне, текст с отправки не менялся. */
  blockReviews: BlockReviewTaskRow[];
  /**
   * Переводы (веха K5, задача 3; SK1 шаг 7, SK2 шаг 3; решение 5 плана K5): мои статьи, где у меня уровень автора, на
   * языки без опубликованного перевода, с устаревшим или машинным переводом. Модель сама не вызывается.
   */
  translations: TranslationTaskRow[];
};

/** Язык моей статьи, где нужен перевод: вид работы и язык. */
export type TranslationTaskRow = { number: number; title: string; locale: Locale; kind: TranslationListKind; changedBlocks: number | null };

export type VerificationTaskRow = TaskRow & { reason: NeedsReviewReason; verifiedUntil: string | null; escalated: boolean };

type Row = { number: string; title: string; locale: Locale; state: VersionState; since: Date | string };

const base = (row: Row): TaskRow => ({ number: Number(row.number), title: row.title, locale: row.locale, state: row.state, since: new Date(row.since) });

/** Строки рецензий на мне вида kind в ожидании; число шагов из правила пространства статьи. */
async function reviewsOnMeTx(tx: Tx, userId: string, kind: 'step' | 'follow_up', search: TaskSearch): Promise<ReviewTaskRow[]> {
  const rows = await tx.execute<Row & { review_id: string; step: number; steps: number }>(sql`
    select a.number, v.title, r.locale, v.state, r.created_on as since, r.review_id, r.step,
           coalesce((app.kb_article_policy(a.article_id)->>'steps')::int, 1) as steps
      from hdk_reviews r
      join hdk_articles a on a.article_id = r.article_id
      join hdk_article_versions v on v.version_id = r.version_id
     where r.reviewer_id = ${userId}::uuid and r.kind = ${kind} and r.state = 'requested' and a.status = 'active'
       and ${taskMatch(search, sql`v.title`, sql`r.locale`)}
       and (${kind} = 'follow_up' or v.state = 'in_review')
     order by r.created_on
     limit ${TASKS_GROUP_LIMIT}`);
  return rows.rows.map((row) => ({ ...base(row), reviewId: row.review_id, step: Number(row.step), steps: Number(row.steps) }));
}

/**
 * Запросы на проверку блоков на мне. Запрос, текст которого автор правил после отправки, утвердить нельзя: в задачи он
 * не идёт до новой отправки. Блок, которого сотрудник больше не видит, политики не отдают.
 */
async function blockReviewsOnMeTx(tx: Tx, userId: string, search: TaskSearch): Promise<BlockReviewTaskRow[]> {
  const rows = await tx.execute<{ block_id: string; name: string; locale: Locale; review_id: string; step: number; steps: number; since: Date | string }>(sql`
    select r.block_id, b.name, v.locale, r.review_id, r.step, app.kb_block_review_steps(r.block_id) as steps, r.created_on as since
      from hdk_reusable_block_reviews r
      join hdk_reusable_blocks b on b.block_id = r.block_id
      join hdk_reusable_block_versions v on v.version_id = r.version_id
     where r.reviewer_id = ${userId}::uuid and r.state = 'requested' and b.status = 'active' and v.state = 'draft'
       and ${taskMatch(search, sql`b.name`, sql`v.locale`, null)}
       and r.doc_hash = app.kb_doc_hash(v.doc)
     order by r.created_on
     limit ${TASKS_GROUP_LIMIT}`);
  return rows.rows.map((row) => ({ blockId: row.block_id, name: row.name, locale: row.locale, reviewId: row.review_id, step: Number(row.step), steps: Number(row.steps), since: new Date(row.since) }));
}

export async function myTasksTx(tx: Tx, userId: string, search: TaskSearch = {}): Promise<MyTasks> {
  const waitingReview = await reviewsOnMeTx(tx, userId, 'step', search);
  const followUp = await reviewsOnMeTx(tx, userId, 'follow_up', search);
  // Исключаем возвраты из черновиков до LIMIT, даже когда возвратов больше страницы.
  const latestReturn = sql`select r.decided_on from hdk_reviews r
         where r.version_id = v.version_id and r.kind = 'step' and r.state = 'changes_requested'
           and r.round = (select max(m.round) from hdk_reviews m where m.version_id = v.version_id and m.kind = 'step')
         order by r.decided_on desc nulls last limit 1`;
  const author = sql`${userId}::uuid = any (app.kb_version_authors(v.version_id))`;
  const returnedRows = await tx.execute<Row & { open: number }>(sql`
    select a.number, v.title, v.locale, v.state, x.decided_on as since, app.kb_open_comments(v.version_id) as open
      from hdk_article_versions v
      join hdk_articles a on a.article_id = v.article_id
      join lateral (${latestReturn}) x on true
     where v.state = 'draft' and a.status = 'active' and ${author}
       and ${taskMatch(search, sql`v.title`, sql`v.locale`)}
     order by x.decided_on desc nulls last
     limit ${TASKS_GROUP_LIMIT}`);
  const returned = returnedRows.rows.map((row) => ({ ...base(row), openComments: Number(row.open) }));
  const draftRows = await tx.execute<Row>(sql`
    select a.number, v.title, v.locale, v.state, v.modified_on as since
      from hdk_article_versions v
      join hdk_articles a on a.article_id = v.article_id
     where v.state = 'draft' and a.status = 'active' and (v.created_by = ${userId} or a.owner_id = ${userId}::uuid)
       and ${taskMatch(search, sql`v.title`, sql`v.locale`)}
       and not (${author} and exists (${latestReturn}))
     order by v.modified_on desc
     limit ${TASKS_GROUP_LIMIT}`);
  const drafts = draftRows.rows.map(base);
  // Время утверждения: последний шаг последнего раунда (видна сотрудникам с, KB-24).
  const publishRows = await tx.execute<Row>(sql`
    select a.number, v.title, v.locale, v.state,
           coalesce((select max(r.decided_on) from hdk_reviews r where r.version_id = v.version_id and r.state = 'approved'), v.modified_on) as since
      from hdk_article_versions v
      join hdk_articles a on a.article_id = v.article_id
     where v.state = 'approved' and a.status = 'active' and app.kb_level(a.space_id) >= ${KB_LEVELS.publisher}
       and ${taskMatch(search, sql`v.title`, sql`v.locale`)}
     order by since
     limit ${TASKS_GROUP_LIMIT}`);
  // То же правило, что needsReview этапа 1 (review.ts, listArticlesTx): владелец, статья действует.
  const outcomeRows = await tx.execute<Row>(sql`
    select a.number, coalesce(nullif(d.title, ''), p.title, '') as title, a.original_locale as locale,
           coalesce(d.state, p.state, 'draft') as state, a.modified_on as since
      from hdk_articles a
      left join hdk_article_versions d on d.article_id = a.article_id and d.locale = a.original_locale and d.state = 'draft'
      left join hdk_article_versions p on p.article_id = a.article_id and p.locale = a.original_locale and p.state = 'published'
     where a.owner_id = ${userId}::uuid and a.status = 'active'
       and a.helped_count + a.not_helped_count >= ${REVIEW_MIN_OUTCOMES}
       and a.not_helped_count * 100 > ${REVIEW_NOT_HELPED_PERCENT} * (a.helped_count + a.not_helped_count)
       and ${taskMatch(search, sql`coalesce(nullif(d.title, ''), p.title, '')`, sql`a.original_locale`)}
     order by a.modified_on desc
     limit ${TASKS_GROUP_LIMIT}`);
  const verificationRows = await tx.execute<Row & { reason: NeedsReviewReason; verified_until: string | null; escalated: boolean }>(sql`
    select a.number, coalesce(p.title, '') as title, a.original_locale as locale, coalesce(p.state, 'published') as state,
           a.needs_review_since as since, a.needs_review_reason as reason, a.verified_until::text as verified_until,
           a.review_escalated_on is not null as escalated
      from hdk_articles a
      left join hdk_article_versions p on p.article_id = a.article_id and p.locale = a.original_locale and p.state = 'published'
     where a.status = 'active' and a.needs_review_reason is not null
       and ((a.owner_id = ${userId}::uuid and app.kb_level(a.space_id) >= ${KB_LEVELS.author})
            or ((a.review_escalated_on is not null or a.owner_id is null or app.kb_user_level(a.space_id, a.owner_id) < ${KB_LEVELS.author}) and app.kb_level(a.space_id) >= ${KB_LEVELS.manager}))
       and ${taskMatch(search, sql`coalesce(p.title, '')`, sql`a.original_locale`)}
     order by a.needs_review_since
     limit ${TASKS_GROUP_LIMIT}`);
  const verification = verificationRows.rows.map((row) => ({ ...base(row), reason: row.reason, verifiedUntil: row.verified_until, escalated: row.escalated === true }));
  const translations = (await translationWorkTx(tx, { kinds: TRANSLATION_LIST_KINDS, ...search, ownerId: userId, limit: TASKS_GROUP_LIMIT })).map(({ number, title, locale, kind, changedBlocks }) => ({ number, title, locale, kind, changedBlocks }));
  return {
    waitingReview,
    followUp,
    returned,
    drafts,
    waitingPublish: publishRows.rows.map(base),
    outcomes: outcomeRows.rows.map(base),
    verification,
    blockReviews: await blockReviewsOnMeTx(tx, userId, search),
    translations,
  };
}
