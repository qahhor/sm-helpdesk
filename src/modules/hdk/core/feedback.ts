import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { HdkError } from '../error';
import { FEEDBACK_APPLY_BATCH, FEEDBACK_BAD_THRESHOLD, FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, FEEDBACK_WINDOW_DAYS, type FeedbackReason, READER_TYPES } from '../pref';
import { kbArticles, kbPublished } from '../schema';
import { addresseesTx, markNeedsReviewTx } from './freshness';

// Модуль hdk, слой core: оценки статей (веха K3, задача В1; решения 8 и 9 плана K3, решение 0232; KB-03, KB-62).
// Оценка это строка hdk_feedback (миграция 0188): посетитель и клиент только добавляют строку под своим актором,
// счётчики статьи и порог "требует проверки" считает система (задача kb.feedback_apply и шаг после оценки клиента).

export type AddFeedbackInput = {
  articleNumber: number;
  locale: Locale;
  helpful: boolean;
  /** Обязательна при плохой оценке, при хорошей не принимается. */
  reason?: FeedbackReason;
  /** Свободный текст до 500 знаков: только от вошедшего клиента. */
  comment?: string;
  /** Посетитель: HMAC адреса и строки браузера с суточной солью. У клиента нет: читателя задаёт актор транзакции. */
  visitorHash?: string;
  /** Посетитель: HMAC только адреса с суточной солью, по нему порог различает читателей. Обязателен вместе с visitorHash. */
  readerHash?: string;
};

/**
 * Строка оценки от актора транзакции (посетитель или клиент) к видимой ему копии. Копия не видна: ошибка "не
 * найдено", как для несуществующей статьи. Повторный голос читателя за ту же версию: counted = false.
 */
export async function addFeedbackTx(tx: Tx, input: AddFeedbackInput): Promise<{ counted: boolean }> {
  // Те же правила держат ограничения таблицы (hdk_feedback_c2, c3): здесь ответ "неверные данные", а не ошибка базы.
  const reasonOk = input.helpful ? input.reason === undefined : input.reason !== undefined && (FEEDBACK_REASONS as readonly string[]).includes(input.reason);
  const comment = input.comment?.trim();
  const commentOk = input.comment === undefined || (input.visitorHash === undefined && comment !== undefined && comment.length >= 1 && comment.length <= FEEDBACK_COMMENT_MAX);
  if (!reasonOk || !commentOk) throw new HdkError('invalid_input');

  if (input.visitorHash !== undefined) {
    if (input.readerHash === undefined) throw new HdkError('invalid_input');
    // Посетитель таблицу не пишет: строку добавляет функция базы, она же ищет копию с аудиторией public.
    const rows = await tx.execute<{ added: boolean | null }>(
      sql`select app.kb_feedback_add_public(${input.articleNumber}::bigint, ${input.locale}, ${input.helpful}, ${input.reason ?? null}, ${input.visitorHash}, ${input.readerHash}) as added`,
    );
    const added = rows.rows[0]?.added ?? null;
    if (added === null) throw new HdkError('not_found');
    return { counted: added };
  }

  // Клиент: копия читается под его актором (политики оставляют public и clients), строку проверяет политика вставки.
  const [copy] = await tx
    .select({ articleId: kbPublished.articleId, versionId: kbPublished.versionId })
    .from(kbPublished)
    .where(and(eq(kbPublished.articleNumber, input.articleNumber), eq(kbPublished.locale, input.locale), inArray(kbPublished.type, [...READER_TYPES])))
    .limit(1);
  if (!copy) throw new HdkError('not_found');
  // Без RETURNING и без ON CONFLICT: оба требуют у клиента чтения таблицы оценок, а его нет (ТЗ 18.8). Повторный голос
  // отклоняет уникальный индекс; точка сохранения оставляет транзакцию клиента рабочей.
  try {
    await tx.transaction((point) =>
      point.execute(sql`
        insert into hdk_feedback (article_id, version_id, user_id, article_number, locale, helpful, reason, comment)
        values (${copy.articleId}::uuid, ${copy.versionId}::uuid, app.user_id()::uuid, ${input.articleNumber}::bigint, ${input.locale}, ${input.helpful}, ${input.reason ?? null}, ${comment ?? null})`),
    );
    return { counted: true };
  } catch (error) {
    if (uniqueViolation(error)) return { counted: false };
    throw error;
  }
}

/** Отказ уникального индекса (23505); код лежит в самой ошибке pg или в причине ошибки запроса Drizzle. */
function uniqueViolation(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && typeof e === 'object' && depth < 3; e = (e as { cause?: unknown }).cause, depth += 1)
    if ('code' in e && (e as { code: unknown }).code === '23505') return true;
  return false;
}

type Applied = { article_id: string; helpful: boolean; reason: FeedbackReason | null };

/**
 * Учёт оценок (актор system; задача kb.feedback_apply и шаг после оценки клиента): неучтённые строки переносятся в
 * счётчики статей. Плохая оценка: владелец статьи (или управляющие пространства) получает уведомление с причиной. Три
 * плохие оценки разных читателей за 30 суток, ещё не учтённые в пометке: "требует проверки" с журналом и задачей
 * владельцу в той же транзакции. Идемпотентна: строка учитывается один раз. Одна порция: не больше limit строк.
 */
export async function applyFeedbackTx(tx: Tx, now: Date, scope: { articleId?: string; limit?: number } = {}): Promise<{ applied: number; marked: number }> {
  const at = now.toISOString();
  const limit = Math.max(1, scope.limit ?? FEEDBACK_APPLY_BATCH);
  const taken = await tx.execute<Applied>(sql`
    update hdk_feedback f set applied_on = ${at}::timestamptz
     where f.feedback_id in (
       select q.feedback_id from hdk_feedback q
        where q.applied_on is null ${scope.articleId ? sql`and q.article_id = ${scope.articleId}::uuid` : sql``}
        order by q.created_on limit ${limit} for update skip locked)
    returning f.article_id, f.helpful, f.reason`);
  if (taken.rows.length === 0) return { applied: 0, marked: 0 };

  const byArticle = new Map<string, { helped: number; bad: number; reason: FeedbackReason | null }>();
  for (const row of taken.rows) {
    const sum = byArticle.get(row.article_id) ?? { helped: 0, bad: 0, reason: null };
    if (row.helpful) sum.helped += 1;
    else {
      sum.bad += 1;
      sum.reason = row.reason;
    }
    byArticle.set(row.article_id, sum);
  }

  let marked = 0;
  // Порядок статей постоянный: две задачи не блокируют строки статей навстречу друг другу.
  for (const [articleId, sum] of [...byArticle].sort(([a], [b]) => a.localeCompare(b))) {
    const [article] = await tx
      .update(kbArticles)
      .set({ helpedCount: sql`${kbArticles.helpedCount} + ${sum.helped}`, notHelpedCount: sql`${kbArticles.notHelpedCount} + ${sum.bad}` })
      .where(eq(kbArticles.articleId, articleId))
      .returning({ articleId: kbArticles.articleId, number: kbArticles.number, spaceId: kbArticles.spaceId, ownerId: kbArticles.ownerId, status: kbArticles.status, needsReviewReason: kbArticles.needsReviewReason });
    if (!article || sum.bad === 0 || article.status !== 'active') continue;

    const since = new Date(now.getTime() - FEEDBACK_WINDOW_DAYS * 24 * 60 * 60_000).toISOString();
    const fresh = sql`article_id = ${articleId}::uuid and not helpful and applied_on is not null and marked_on is null and created_on > ${since}::timestamptz`;
    // Читатель: клиент или адрес посетителя (reader_hash, решение 0239). Строки прежнего кода без reader_hash считаются
    // по отпечатку повторного голоса, как до миграции 0216.
    const readers = await tx.execute<{ readers: number }>(sql`select count(distinct coalesce(user_id::text, reader_hash, visitor_hash))::int as readers from hdk_feedback where ${fresh}`);
    if (Number(readers.rows[0]?.readers ?? 0) >= FEEDBACK_BAD_THRESHOLD && (await markNeedsReviewTx(tx, { reason: 'feedback', articleIds: [articleId] })) > 0) {
      // Оценки вошли в пометку: после подтверждения владельца следующую пометку ставят три новые.
      await tx.execute(sql`update hdk_feedback set marked_on = ${at}::timestamptz where ${fresh}`);
      marked += 1;
      continue;
    }
    // До порога владелец узнаёт причину; у статьи с пометкой задача уже есть.
    if (article.needsReviewReason === null && sum.reason)
      for (const userId of await addresseesTx(tx, article)) await notifyTx(tx, { userId, kind: 'kb_feedback_bad', payload: { number: article.number, reason: sum.reason, count: sum.bad } });
  }
  return { applied: taken.rows.length, marked };
}
