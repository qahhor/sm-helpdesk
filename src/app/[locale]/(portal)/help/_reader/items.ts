import type { Dates } from '@/i18n/dates';
import type { ShownComment } from '@/modules/hdk/api/comments';
import type { CommentItem } from '@/ui/reader/Comments';

/** Комментарий для компонента Comments: время на языке и в поясе читателя. */
export function commentItem(comment: ShownComment, dates: Dates): CommentItem {
  return {
    id: comment.commentId,
    body: comment.body,
    authorName: comment.authorName,
    createdLabel: dates.dateTime(comment.createdOn),
    createdIso: comment.createdOn.toISOString(),
    mine: comment.mine,
    status: comment.status,
    rejectReason: comment.rejectReason,
  };
}
