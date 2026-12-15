import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listComments } from '@/modules/hdi/api/comments';
import { COMMENT_MAX, DECLINE_REASON_MAX } from '@/modules/hdi/api/constants';
import type { StaffActor } from '@/db/with-actor';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { moderateCommentAction, staffReplyAction } from '../actions';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Комментарии идеи на рабочем месте (ТЗ FR-IDEA-07; план M7, задача 7, решение 8): все, включая скрытые и на проверке.
// Тексты клиентов только текстовыми узлами. Ответить со значком Smartup может любой сотрудник, опубликовать удержанный и
// скрыть с причиной только product и admin. Организация автора комментария не показывается. Скрытие идёт через
// подтверждение с полем причины, а не открытым полем у каждого комментария (HDI1, У1).

export async function StaffComments({ actor, number, after, canModerate, canReply }: { actor: StaffActor; number: number; after: string | undefined; canModerate: boolean; canReply: boolean }) {
  const t = await getTranslations('agent.ideas.comments');
  const ct = await getTranslations('client.ideas.comments');
  const c = await getTranslations('common');
  const d = await getDates();
  const page = await listComments(actor, { number, ...(after ? { after } : {}) });
  return (
    <Card>
      <CardHeader>
        <h2 id="idea-comments" className="text-lg font-semibold">
          {ct('title')}
        </h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-3" data-testid="staff-comments">
        {page.items.length === 0 && !after && <p className="text-sm text-secondary-foreground">{ct('empty')}</p>}
        <ul className="flex flex-col gap-2">
          {page.items.map((comment) => (
            <li key={comment.commentId} data-comment={comment.commentId} className="flex flex-col gap-1 rounded-card border border-border p-3">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">{comment.authorName}</span>
                {comment.isOfficial && <StatusLabel tone="blue">{ct('official')}</StatusLabel>}
                {comment.status === 'pending' && <StatusLabel tone="orange">{ct('pending')}</StatusLabel>}
                {comment.status === 'hidden' && <StatusLabel tone="danger">{ct('hidden')}</StatusLabel>}
                <span className="text-secondary-foreground">{d.dateTime(comment.createdOn)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words">{comment.body}</p>
              {canModerate && comment.status !== 'hidden' && (
                <div className="flex flex-col gap-2 tablet:flex-row tablet:items-end">
                  {comment.status === 'pending' && (
                    <form action={moderateCommentAction}>
                      <input type="hidden" name="number" value={number} />
                      <input type="hidden" name="commentId" value={comment.commentId} />
                      <input type="hidden" name="action" value="publish" />
                      <SubmitButton size="small">
                        {t('publish')}
                      </SubmitButton>
                    </form>
                  )}
                  <ConfirmDialog
                    action={moderateCommentAction}
                    fields={{ number: String(number), commentId: comment.commentId, action: 'hide' }}
                    tone="danger"
                    triggerVariant="ghost"
                    size="small"
                    testId="comment-hide-open"
                    labels={{ open: t('hide'), title: t('hideTitle'), text: t('hideText'), confirm: t('hideConfirm'), cancel: t('cancel'), close: c('close') }}
                  >
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`hide-${comment.commentId}`}>{t('hideReason')}</Label>
                      <Input id={`hide-${comment.commentId}`} name="reason" required maxLength={DECLINE_REASON_MAX} />
                    </div>
                  </ConfirmDialog>
                </div>
              )}
            </li>
          ))}
        </ul>
        {page.next && (
          <Link href={`/agent/ideas/${number}?after=${page.next}#idea-comments`} className="self-center text-link underline-offset-2 hover:underline">
            {ct('more')}
          </Link>
        )}
        {canReply && (
          <form action={staffReplyAction} className="flex flex-col gap-2">
            <input type="hidden" name="number" value={number} />
            <Label htmlFor="staff-reply">{t('reply')}</Label>
            <Textarea id="staff-reply" name="body" required rows={3} maxLength={COMMENT_MAX} />
            <SubmitButton className="self-start">
              {t('send')}
            </SubmitButton>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
