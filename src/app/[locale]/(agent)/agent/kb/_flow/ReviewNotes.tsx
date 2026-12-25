import { getTranslations } from 'next-intl/server';
import type { ReviewPageData } from '@/modules/hdk/api/review-page';
import { Card, CardContent } from '@/ui/components/card';
import { CommentThread } from '../review/[number]/CommentThread';
import { SectionTitle } from '@/ui/components/typography';
import { KB_LEVELS } from '@/modules/hdk/api/constants';
import { EmptyState } from '@/ui/components/EmptyState';

// Панель "ЗАМЕЧАНИЯ РЕЦЕНЗЕНТА" (веха K2, задача 7; ТЗ 18.9 строки 4537-4559, UX-W-14; решение 0214): открытые замечания
// сверху, у каждого абзац по номеру или "Абзац удалён", ответить и закрыть по одному. На странице рецензии показывает
// замечания к удалённым абзацам (остальные стоят у своих абзацев); в редактор её встраивает поток Д со всеми.

export async function ReviewNotes({
  data,
  names,
  userId,
  only,
  back,
}: {
  data: ReviewPageData;
  names: Record<string, string>;
  userId: string;
  only?: 'detached';
  /** Веха K2, поток Д: панель в редакторе, итог ответа и закрытия возвращается в редактор. */
  back?: 'editor';
}) {
  const r = await getTranslations('agent.kb.review.comments');
  const position = new Map(data.version.doc.blocks.map((block, i) => [block.attrs.id, i + 1]));
  const indexOf = (commentId: string): number | null => {
    const block = data.commentBlocks[commentId];
    return block ? (position.get(block) ?? null) : null;
  };
  const comments = data.review.comments
    .filter((c) => only !== 'detached' || indexOf(c.commentId) === null)
    .sort((a, b) => Number(b.open) - Number(a.open));
  if (only === 'detached' && comments.length === 0) return null;
  const open = comments.filter((c) => c.open).length;
  return (
    <section aria-labelledby="review-notes" className="flex flex-col gap-2" data-testid="review-notes">
      <SectionTitle id="review-notes" className="flex flex-wrap items-baseline gap-2">
        {r('title')}
        <span className="text-sm font-normal text-secondary-foreground">{r('openCount', { count: open })}</span>
      </SectionTitle>
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          {comments.length === 0 ? (
            <EmptyState size="compact" text={r('empty')} />
          ) : (
            comments.map((comment) => (
              <CommentThread
                key={comment.commentId}
                comment={comment}
                index={indexOf(comment.commentId)}
                number={data.number}
                locale={data.locale}
                names={names}
                canReply={data.level >= KB_LEVELS.author}
                canResolve={data.isAuthor || comment.authorId === userId}
                {...(back ? { back } : {})}
              />
            ))
          )}
        </CardContent>
      </Card>
    </section>
  );
}
