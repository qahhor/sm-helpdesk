import 'server-only';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';

// Модуль hdk, слой core: комментарии клиентов к статьям (веха K3; задача 0 даёт сигнатуры, поток В пишет тела, задача
// В2; решение 10 плана K3; KB-04, KB-60, K-T9). Текст комментария это простой текст без разметки. Клиент читает
// опубликованные комментарии через представление hdk_comments_shown (без организации и идентификатора автора), из
// таблицы видит только свои строки. Посетитель и агент не видят ничего. В AI комментарии не отправляются.

// Параметры принимаются, чтобы сигнатуры заготовок не расходились с договором; тело пишет поток.
function notImplemented(name: string, ...args: unknown[]): never {
  void args;
  throw new Error(`не реализовано: ${name} (веха K3, поток В, задача В2)`);
}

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
  return notImplemented('addCommentTx', tx, input);
}

/** Комментарии статьи для клиента: опубликованные через hdk_comments_shown и свои. */
export async function shownCommentsTx(tx: Tx, articleNumber: number, locale: Locale): Promise<ShownComment[]> {
  return notImplemented('shownCommentsTx', tx, articleNumber, locale);
}

/** Комментарии, ждущие модерации, в пространствах, где у сотрудника уровень 3. */
export async function pendingCommentsTx(tx: Tx, spaceIds: readonly string[]): Promise<PendingComment[]> {
  return notImplemented('pendingCommentsTx', tx, spaceIds);
}

/** Решение модератора с записью журнала (kb.comment_published, kb.comment_rejected) в той же транзакции. */
export async function moderateCommentTx(tx: Tx, commentId: string, decision: 'published' | 'rejected', reason?: string): Promise<void> {
  return notImplemented('moderateCommentTx', tx, commentId, decision, reason);
}
