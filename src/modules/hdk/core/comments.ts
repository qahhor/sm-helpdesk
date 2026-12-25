import 'server-only';
import { searchText } from '@/db/search';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { HdkError } from '../error';
import { COMMENTS_PAGE_LIMIT, type CommentState, READER_TYPES } from '../pref';
import type { ListCursor } from '../list-cursor';
import { kbArticles, kbComments, kbPublished } from '../schema';
import { cursorTime, microsOf } from './list-page';

// Модуль hdk, слой core: комментарии клиентов к статьям (веха K3, задача В2; решение 10 плана K3, решение 0232; KB-04,
// KB-60, K-T9). Текст комментария это простой текст без разметки. Клиент читает опубликованные комментарии через
// представление hdk_comments_shown (без организации и идентификатора автора), из таблицы видит только свои строки.
// Посетитель и агент не видят ничего. В AI комментарии не отправляются. Что актору видно и что он меняет, решают
// политики и триггеры миграции 0189.

/** Комментарий, как его видит клиент на странице статьи: чужой только опубликованный, свой и на модерации. */
export type ShownComment = {
  commentId: string;
  body: string;
  /** Имя автора без организации; у обезличенного автора null. */
  authorName: string | null;
  createdOn: Date;
  mine: boolean;
  /** У чужих всегда true; у своего false, пока ждёт модерации или отклонён. */
  published: boolean;
  /** Состояние: у чужих всегда published. */
  status: CommentState;
  /** Причина отклонения своего комментария; у остальных null. */
  rejectReason: string | null;
};

/** Комментарий в очереди модерации сотрудника (уровень 3 в пространстве статьи). */
export type PendingComment = {
  commentId: string;
  articleNumber: number;
  articleTitle: string;
  locale: Locale;
  body: string;
  authorName: string | null;
  createdOn: Date;
};

/** Комментарий клиента (актор транзакции) к видимой ему копии, состояние pending. Автор и организация из актора. */
export async function addCommentTx(tx: Tx, input: { articleNumber: number; locale: Locale; body: string; authorName: string }): Promise<{ commentId: string }> {
  // Копия читается под актором клиента: внутренняя статья, черновик и архив неотличимы от несуществующей.
  const [copy] = await tx
    .select({ articleId: kbPublished.articleId })
    .from(kbPublished)
    .where(and(eq(kbPublished.articleNumber, input.articleNumber), eq(kbPublished.locale, input.locale), inArray(kbPublished.type, [...READER_TYPES])))
    .limit(1);
  if (!copy) throw new HdkError('not_found');
  const rows = await tx.execute<{ comment_id: string }>(sql`
    insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body)
    values (app.org_id()::uuid, ${copy.articleId}::uuid, app.user_id()::uuid, ${input.articleNumber}::bigint, ${input.locale}, ${input.authorName.trim().slice(0, 200) || null}, ${input.body})
    returning comment_id`);
  return { commentId: rows.rows[0]!.comment_id };
}

/** Комментарии статьи для клиента: опубликованные через hdk_comments_shown и свои. Старый первым. */
export async function shownCommentsTx(tx: Tx, articleNumber: number, locale: Locale): Promise<ShownComment[]> {
  const shown = await tx.execute<{ comment_id: string; body: string; author_name: string | null; created_on: Date | string; is_mine: boolean }>(sql`
    select comment_id, body, author_name, created_on, is_mine from hdk_comments_shown
     where article_number = ${articleNumber}::bigint and locale = ${locale}
     order by created_on desc, comment_id desc limit ${COMMENTS_PAGE_LIMIT}`);
  // Свои, которых нет среди показанных: ждут модерации, отклонены, или статья больше не видна клиентам.
  const own = await tx
    .select({ commentId: kbComments.commentId, body: kbComments.body, authorName: kbComments.authorName, createdOn: kbComments.createdOn, status: kbComments.status, rejectReason: kbComments.rejectReason })
    .from(kbComments)
    .where(and(eq(kbComments.articleNumber, articleNumber), eq(kbComments.locale, locale), sql`${kbComments.authorId}::text = app.user_id()`, sql`${kbComments.status} <> 'published'`))
    .orderBy(sql`${kbComments.createdOn} desc`)
    .limit(COMMENTS_PAGE_LIMIT);
  const items: ShownComment[] = [
    ...shown.rows.map((row) => ({ commentId: row.comment_id, body: row.body, authorName: row.author_name, createdOn: new Date(row.created_on), mine: row.is_mine === true, published: true, status: 'published' as const, rejectReason: null })),
    ...own.map((row) => ({ commentId: row.commentId, body: row.body, authorName: row.authorName, createdOn: row.createdOn, mine: true, published: false, status: row.status, rejectReason: row.rejectReason })),
  ];
  return items.sort((a, b) => a.createdOn.getTime() - b.createdOn.getTime() || a.commentId.localeCompare(b.commentId));
}

/** Комментарии, ждущие модерации, в пространствах, где у сотрудника уровень 3. Старый первым; after: строки после курсора. */
export async function pendingCommentsTx(tx: Tx, spaceIds: readonly string[], q: string | undefined, page: { after?: ListCursor; limit: number }): Promise<(PendingComment & { micros: string })[]> {
  if (spaceIds.length === 0) return [];
  const rows = await tx
    .select({
      commentId: kbComments.commentId,
      articleNumber: kbComments.articleNumber,
      // Заголовок копии языка комментария; копии уже нет (архив): пусто.
      articleTitle: sql<string>`coalesce((select p.title from hdk_published p where p.article_id = ${kbComments.articleId} and p.locale = ${kbComments.locale}), '')`,
      locale: kbComments.locale,
      body: kbComments.body,
      authorName: kbComments.authorName,
      createdOn: kbComments.createdOn,
      micros: microsOf(kbComments.createdOn),
    })
    .from(kbComments)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbComments.articleId))
    .where(and(eq(kbComments.status, 'pending'), inArray(kbArticles.spaceId, [...spaceIds]),
      q ? searchText(sql`concat_ws(' ',${kbComments.articleNumber},${kbComments.authorName},${kbComments.body},
        (select p.title from hdk_published p where p.article_id = ${kbComments.articleId} and p.locale = ${kbComments.locale}))`,q) : undefined,
      page.after ? sql`(${kbComments.createdOn}, ${kbComments.commentId}) > (${cursorTime(page.after)}, ${page.after.key}::uuid)` : undefined))
    .orderBy(kbComments.createdOn, kbComments.commentId)
    .limit(page.limit);
  return rows;
}

/**
 * Решение модератора с записью журнала (kb.comment_published, kb.comment_rejected) в той же транзакции. Комментарий
 * актору не виден или уровня 3 в пространстве статьи нет: "не найдено". То же решение уже принято: "конфликт".
 */
export async function moderateCommentTx(tx: Tx, commentId: string, decision: 'published' | 'rejected', reason?: string): Promise<void> {
  if (decision === 'published' && reason !== undefined) throw new HdkError('invalid_input');
  const [current] = await tx.select({ status: kbComments.status }).from(kbComments).where(eq(kbComments.commentId, commentId)).for('update').limit(1);
  if (!current) throw new HdkError('not_found');
  if (current.status === decision) throw new HdkError('conflict');
  // Политика изменения оставляет строку только сотруднику с уровнем 3; кто и когда решил, ставит триггер.
  const [row] = await tx
    .update(kbComments)
    .set({ status: decision, rejectReason: decision === 'rejected' ? (reason?.trim() || null) : null })
    .where(eq(kbComments.commentId, commentId))
    .returning({ articleId: kbComments.articleId, articleNumber: kbComments.articleNumber });
  if (!row) throw new HdkError('not_found');
  // В журнале номер статьи и идентификатор комментария: текста клиента и его имени в журнале нет.
  await writeAudit(tx, { action: decision === 'published' ? 'kb.comment_published' : 'kb.comment_rejected', objectType: 'solution', objectId: row.articleId, diff: { number: row.articleNumber, comment: commentId } });
}

/**
 * Уведомление о комментарии на модерации (актор system): сотрудникам с уровнем 3 в пространстве статьи, только номер
 * статьи. Пока у статьи уже ждёт другой комментарий, новое уведомление не шлётся. Возвращает число адресатов.
 */
export async function notifyPendingCommentTx(tx: Tx, commentId: string): Promise<number> {
  const rows = await tx.execute<{ number: number | string; moderators: string[] | null }>(sql`
    select c.article_number as number, app.kb_comment_moderators(c.article_id)::text[] as moderators
      from hdk_comments c
     where c.comment_id = ${commentId}::uuid and c.status = 'pending'
       and not exists (select 1 from hdk_comments o where o.article_id = c.article_id and o.status = 'pending' and o.comment_id <> c.comment_id)`);
  const found = rows.rows[0];
  if (!found) return 0;
  for (const userId of found.moderators ?? []) await notifyTx(tx, { userId, kind: 'kb_comment_pending', payload: { number: Number(found.number) } });
  return found.moderators?.length ?? 0;
}

/** Имя автора в комментариях обезличенной учётной записи снимается (актор system). Возвращает число строк. */
export async function clearCommentAuthorNameTx(tx: Tx, userId: string): Promise<number> {
  const rows = await tx
    .update(kbComments)
    .set({ authorName: null })
    .where(and(eq(kbComments.authorId, userId), sql`${kbComments.authorName} is not null`))
    .returning({ commentId: kbComments.commentId });
  return rows.length;
}
