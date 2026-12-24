import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listPendingComments } from '@/modules/hdk/api/comments';
import { COMMENT_REJECT_REASON_MAX, COMMENTS_PAGE_LIMIT } from '@/modules/hdk/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { CommentBody } from '@/ui/reader/Comments';
import { moderateCommentAction } from './actions';
import { EmptyState } from '@/ui/components/EmptyState';

export const generateMetadata = localizedTitle('agent.kb.comments.title');

// Очередь модерации комментариев клиентов к статьям (веха K3, задача В2; KB-04, KB-60, K-T9; ТЗ 18.8 "Модерация:
// уровень 3"; решение 0232). В очереди комментарии пространств, где у сотрудника уровень не ниже 3: остальным список
// пуст, решение отклоняет база. Текст комментария выводится как текст, ссылки только https с rel из K-T9.

const DONE = ['published', 'rejected'] as const;
const ERRORS = ['forbidden', 'not_found', 'conflict', 'invalid_input'] as const;

export default async function KbCommentsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const find = listQuery(await searchParams);
  const query = await searchParams;
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.comments');
  const d = await getDates();
  const comments = await listPendingComments(staff,find);
  const done = DONE.find((value) => value === query.done);
  const error = ERRORS.find((value) => value === query.error);

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'comments')}>
        <SearchField q={find} name="find" total={comments.length} />
        <div className="flex flex-col gap-6" data-testid="kb-comments">
          <p className="max-w-prose text-secondary-foreground">{k('intro')}</p>
          {done && <Alert tone="success">{k(`done.${done}`)}</Alert>}
          {error && <Alert tone="danger">{k(`errors.${error}`, { max: COMMENT_REJECT_REASON_MAX })}</Alert>}
          {comments.length === 0 ? (
            <EmptyState size="compact" text={k('empty')} />
          ) : (
            <>
              <p className="text-sm text-secondary-foreground">{k('count', { count: comments.length })}</p>
              <Card>
                <ul className="divide-y divide-border">
                  {comments.map((comment) => (
                    <li key={comment.commentId} data-comment={comment.commentId} className="flex flex-col gap-3 px-4 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tabular-nums text-secondary-foreground">{k('article', { number: comment.articleNumber })}</span>
                        <Link href={`/agent/solutions/${comment.articleNumber}?locale=${comment.locale}`} className="min-w-0 break-words font-semibold text-link underline-offset-2 hover:underline">
                          {comment.articleTitle || k('untitled')}
                        </Link>
                      </div>
                      <p className="text-sm text-secondary-foreground">
                        {comment.authorName ? k('author', { name: comment.authorName }) : k('anonymous')} · {k('language', { language: k(`locales.${comment.locale}`) })} ·{' '}
                        <time dateTime={comment.createdOn.toISOString()} title={d.dateTime(comment.createdOn)}>
                          {d.relative(comment.createdOn)}
                        </time>
                      </p>
                      <CommentBody body={comment.body} />
                      <div className="flex flex-wrap items-end gap-3">
                        <form action={moderateCommentAction}>
                          <input type="hidden" name="commentId" value={comment.commentId} />
                          <input type="hidden" name="decision" value="published" />
                          <SubmitButton>{k('publish')}</SubmitButton>
                        </form>
                        <form action={moderateCommentAction} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
                          <input type="hidden" name="commentId" value={comment.commentId} />
                          <input type="hidden" name="decision" value="rejected" />
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <label htmlFor={`reason-${comment.commentId}`} className="text-sm font-medium text-foreground">
                              {k('reasonLabel')}
                            </label>
                            <Input id={`reason-${comment.commentId}`} name="reason" maxLength={COMMENT_REJECT_REASON_MAX} aria-describedby={`reason-hint-${comment.commentId}`} />
                            <p id={`reason-hint-${comment.commentId}`} className="text-sm text-muted-foreground">
                              {k('reasonHint', { max: COMMENT_REJECT_REASON_MAX })}
                            </p>
                          </div>
                          <SubmitButton variant="danger">{k('reject')}</SubmitButton>
                        </form>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
              {comments.length >= COMMENTS_PAGE_LIMIT && <p className="text-sm text-secondary-foreground">{k('limit', { count: COMMENTS_PAGE_LIMIT })}</p>}
            </>
          )}
        </div>
      </SectionNav>
    </>
  );
}
