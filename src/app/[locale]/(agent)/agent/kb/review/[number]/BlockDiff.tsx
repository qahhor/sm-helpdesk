import { getTranslations } from 'next-intl/server';
import { REVIEW_COMMENT_MAX } from '@/modules/hdk/api/constants';
import type { ReviewPageData } from '@/modules/hdk/api/review-page';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DocView, type DocViewLabels } from '@/ui/doc/DocView';
import { InlineForm } from '../../_flow/InlineForm';
import { addCommentAction } from '../actions';
import { CommentThread } from './CommentThread';
import { SectionTitle } from '@/ui/components/typography';
import { KB_LEVELS } from '@/modules/hdk/api/constants';

// "БЫЛО" и "СТАЛО" страницы рецензии (веха K2, задача 7; ТЗ 18.9 строки 4562-4580, UX-W-14; решение 0214). Сравнение
// по блокам верхнего уровня и их attrs.id (changedBlockIds этапа 1, модуль hdk); каждый блок рисует общий компонент
// документа, поэтому новые виды блоков K1 появятся здесь сами. У каждого абзаца рабочей версии его замечания и кнопка
// "Замечание к абзацу" для рецензента (уровень 3, версия на проверке).

export async function BlockDiff({ data, names, userId, imagePath }: { data: ReviewPageData; names: Record<string, string>; userId: string; imagePath: string }) {
  const r = await getTranslations('agent.kb.review');
  const s = await getTranslations('agent.solutions');
  const labels: DocViewLabels = { warning: s('view.warning'), info: s('view.info'), step: (n) => s('view.step', { n }) };
  const imageSrc = (fileId: string) => `${imagePath}/${fileId}`;
  const changed = new Set(data.changedBlockIds);
  const canReply = data.level >= KB_LEVELS.author;
  const canResolve = (authorId: string | null) => data.isAuthor || authorId === userId;
  const lang = data.locale;
  return (
    <div className="grid gap-4 laptop:grid-cols-2">
      <section aria-labelledby="review-was" className="flex min-w-0 flex-col gap-2" data-testid="review-was">
        <SectionTitle id="review-was">
          {data.base ? r('wasVersion', { number: data.base.versionNumber }) : r('was')}
        </SectionTitle>
        {data.base ? (
          <Card className="flex flex-col gap-2 p-4" lang={lang}>
            <p className="font-semibold break-words">{data.base.title}</p>
            {data.base.doc.blocks.map((block) => (
              <div key={block.attrs.id} data-block-id={block.attrs.id}>
                <DocView doc={{ version: 1, blocks: [block] }} labels={labels} imageSrc={imageSrc} />
              </div>
            ))}
          </Card>
        ) : (
          <p className="text-sm text-secondary-foreground">{r('wasNone')}</p>
        )}
        {data.removedBlocks.length > 0 && (
          <>
            <SectionTitle as="h3" size="sub">{r('removed')}</SectionTitle>
            <Card className="flex flex-col gap-2 p-4" lang={lang} data-testid="review-removed">
              {data.removedBlocks.map((block) => (
                <div key={block.attrs.id} className="rounded-control border-s-4 border-destructive ps-2 line-through">
                  <DocView doc={{ version: 1, blocks: [block] }} labels={labels} imageSrc={imageSrc} />
                </div>
              ))}
            </Card>
          </>
        )}
      </section>

      <section aria-labelledby="review-now" className="flex min-w-0 flex-col gap-2" data-testid="review-now">
        <SectionTitle id="review-now">
          {r('now', { number: data.version.number })}
        </SectionTitle>
        <Card className="flex flex-col gap-3 p-4">
          <p className="font-semibold break-words" lang={lang}>
            {data.version.title || r('untitled')}
          </p>
          <ol className="flex flex-col gap-3">
            {data.version.doc.blocks.map((block, i) => {
              const index = i + 1;
              const isChanged = changed.has(block.attrs.id);
              const comments = data.review.comments.filter((c) => data.commentBlocks[c.commentId] === block.attrs.id);
              return (
                <li
                  key={block.attrs.id}
                  data-block-id={block.attrs.id}
                  data-changed={isChanged ? 'yes' : 'no'}
                  aria-label={r('block', { index })}
                  className={isChanged ? 'flex flex-col gap-2 rounded-control border-s-4 border-warning ps-2' : 'flex flex-col gap-2 ps-3'}
                >
                  {isChanged && <StatusLabel tone="orange" className="self-start">{r('changed')}</StatusLabel>}
                  <div lang={lang}>
                    <DocView doc={{ version: 1, blocks: [block] }} labels={labels} imageSrc={imageSrc} />
                  </div>
                  {comments.map((comment) => (
                    <CommentThread key={comment.commentId} comment={comment} index={index} number={data.number} locale={data.locale} names={names} canReply={canReply} canResolve={canResolve(comment.authorId)} />
                  ))}
                  {data.canComment && (
                    <InlineForm
                      action={addCommentAction}
                      hidden={{ number: String(data.number), locale: data.locale, versionId: data.version.versionId, blockId: block.attrs.id }}
                      toggle={r('comment')}
                      toggleName={r('addComment', { index })}
                      field={r('commentLabel')}
                      submit={r('send')}
                      maxLength={REVIEW_COMMENT_MAX}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </Card>
      </section>
    </div>
  );
}
