import { randomUUID } from 'node:crypto';
import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { pendingCommentsPage } from '@/modules/hdk/api/comments';
import { COMMENT_REJECT_REASON_MAX, listCursorParam } from '@/modules/hdk/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { CursorPages } from '../_flow/CursorPages';
import { KeptForm } from '../_flow/KeptForm';
import { CommentBody } from '@/ui/reader/Comments';
import { publishCommentAction, rejectCommentAction } from './actions';
import { EmptyState } from '@/ui/components/EmptyState';

export const generateMetadata = localizedTitle('agent.kb.comments.title');

// Очередь модерации комментариев клиентов к статьям (веха K3, задача В2; KB-04, KB-60, K-T9; ТЗ 18.8 "Модерация:
// уровень 3"; решение 0232). В очереди комментарии пространств, где у сотрудника уровень не ниже 3: остальным список
// пуст, решение отклоняет база. Текст комментария выводится как текст, ссылки только https с rel из K-T9.

const DONE = ['published', 'rejected'] as const;
const ERRORS = ['forbidden', 'not_found', 'conflict', 'invalid_input'] as const;

export default async function KbCommentsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; after?: string }> }) {
  const find = listQuery(await searchParams);
  const query = await searchParams;
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.comments');
  const d = await getDates();
  const after = listCursorParam(query.after, 'uuid');
  const { rows: comments, next } = await pendingCommentsPage(staff, { q: find, ...(after ? { after } : {}) });
  const paged = Boolean(after || next);
  const done = DONE.find((value) => value === query.done);
  const error = ERRORS.find((value) => value === query.error);
  const place = (commentId: string) => (
    <>
      <input type="hidden" name="commentId" value={commentId} />
      {find && <input type="hidden" name="find" value={find} />}
      {after && <input type="hidden" name="after" value={after} />}
    </>
  );

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'comments')}>
        <SearchField q={find} name="find" {...(paged ? {} : { total: comments.length })} />
        <div className="flex flex-col gap-6" data-testid="kb-comments">
          <p className="max-w-prose text-secondary-foreground">{k('intro')}</p>
          {(done || error) && (
            <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['done', 'error']}>
              {done ? <Alert tone="success">{k(`done.${done}`)}</Alert> : <Alert tone="danger">{k(`errors.${error!}`, { max: COMMENT_REJECT_REASON_MAX })}</Alert>}
            </FocusNotice>
          )}
          {comments.length === 0 ? (
            <EmptyState size="compact" text={k('empty')} />
          ) : (
            <>
              {!paged && <p className="text-sm text-secondary-foreground">{k('count', { count: comments.length })}</p>}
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
                      <div className="flex flex-wrap items-start gap-3">
                        <form action={publishCommentAction}>
                          {place(comment.commentId)}
                          <SubmitButton>{k('publish')}</SubmitButton>
                        </form>
                        {/* Причина многострочным полем: Enter в нём не отправляет форму в обход вопроса. */}
                        <KeptForm action={rejectCommentAction} errors={{ invalid_input: k('errors.invalid_input', { max: COMMENT_REJECT_REASON_MAX }) }} className="flex min-w-0 flex-1 basis-full flex-col items-start gap-2 tablet:basis-0">
                          {place(comment.commentId)}
                          <div className="flex w-full flex-col gap-1">
                            <Label htmlFor={`reason-${comment.commentId}`}>{k('reasonLabel')}</Label>
                            <Textarea id={`reason-${comment.commentId}`} name="reason" rows={2} className="min-h-control" maxLength={COMMENT_REJECT_REASON_MAX} aria-describedby={`reason-hint-${comment.commentId}`} />
                            <p id={`reason-hint-${comment.commentId}`} className="text-sm text-muted-foreground">
                              {k('reasonHint', { max: COMMENT_REJECT_REASON_MAX })}
                            </p>
                          </div>
                          <ConfirmSubmit label={k('reject')} question={k('rejectQuestion')} confirm={k('rejectConfirm')} cancel={k('cancel')} />
                        </KeptForm>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )}
          <CursorPages path="/agent/kb/comments" params={{ find }} after={after} next={next} />
        </div>
      </SectionNav>
    </>
  );
}
