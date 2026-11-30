import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { ReviewView } from '@/modules/hdk/api/approval';
import { REVIEW_COMMENT_MAX } from '@/modules/hdk/api/constants';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { InlineForm } from '../../_flow/InlineForm';
import { replyCommentAction, resolveCommentAction } from '../actions';

// Замечание рецензента к абзацу с ответами (веха K2, задача 7; UX-W-14; ТЗ 18.9 "ЗАМЕЧАНИЯ РЕЦЕНЗЕНТА", "[Ответить]
// [Закрыть]"; решение 0214). Ответить может автор и рецензент (уровень 2), закрыть автор замечания или автор версии,
// по одному. Состояние названо текстом: "Открыто", "Закрыто", "Абзац удалён".

export type ThreadComment = ReviewView['comments'][number];

export async function CommentThread({
  comment,
  index,
  number,
  locale,
  names,
  canReply,
  canResolve,
  back,
}: {
  /** Веха K2, поток Д: замечание в редакторе, итог возвращается в редактор. */
  back?: 'editor';
  comment: ThreadComment;
  /** Номер абзаца по порядку в рабочей версии; null: абзаца больше нет. */
  index: number | null;
  number: number;
  locale: string;
  names: Record<string, string>;
  canReply: boolean;
  canResolve: boolean;
}) {
  const r = await getTranslations('agent.kb.review.comments');
  const d = await getDates();
  const who = (id: string | null) => (id ? (names[id] ?? r('unknown')) : r('unknown'));
  const place = index === null ? r('detached') : String(index);
  return (
    <article
      className="flex flex-col gap-2 rounded-control border border-border bg-card-soft p-3"
      data-comment={comment.commentId}
      data-open={comment.open ? 'yes' : 'no'}
      aria-label={index === null ? r('detached') : r('onBlock', { index })}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusLabel tone={comment.open ? 'orange' : 'green'}>{comment.open ? r('open') : r('resolved')}</StatusLabel>
        {comment.detached && <StatusLabel tone="gray">{r('detached')}</StatusLabel>}
        <span className="text-secondary-foreground">{r('by', { name: who(comment.authorId), when: d.dateTime(comment.createdOn) })}</span>
      </div>
      <p className="break-words whitespace-pre-line">{comment.body}</p>
      {comment.replies.length > 0 && (
        <ul className="flex flex-col gap-2 border-s-2 border-border ps-3">
          {comment.replies.map((reply) => (
            <li key={reply.commentId} className="flex flex-col gap-1 text-sm">
              <span className="text-secondary-foreground">{r('by', { name: who(reply.authorId), when: d.dateTime(reply.createdOn) })}</span>
              <p className="break-words whitespace-pre-line">{reply.body}</p>
            </li>
          ))}
        </ul>
      )}
      {comment.open && (canReply || canResolve) && (
        <div className="flex flex-wrap items-start gap-2">
          {canReply && (
            <InlineForm
              action={replyCommentAction}
              hidden={{ number: String(number), locale, commentId: comment.commentId, ...(back ? { back } : {}) }}
              toggle={r('reply')}
              toggleName={r('replyOf', { index: place })}
              field={r('replyLabel')}
              submit={r('sendReply')}
              maxLength={REVIEW_COMMENT_MAX}
            />
          )}
          {canResolve && (
            <form action={resolveCommentAction}>
              <input type="hidden" name="number" value={number} />
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="commentId" value={comment.commentId} />
              {back && <input type="hidden" name="back" value={back} />}
              <SubmitButton variant="secondary" size="small" aria-label={r('resolveOf', { index: place })}>
                {r('resolve')}
              </SubmitButton>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
