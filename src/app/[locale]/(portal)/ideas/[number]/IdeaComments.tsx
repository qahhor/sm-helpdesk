import { getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listComments } from '@/modules/hdi/api/comments';
import { COMMENT_MAX } from '@/modules/hdi/api/constants';
import type { ClientActor } from '@/db/with-actor';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { IdeaCommentForm } from './IdeaCommentForm';

// Комментарии к идее у клиента (ТЗ FR-IDEA-07; план M7, задача 7, решения 8, 13): старые сверху, по 50, текст только
// текстовыми узлами без ссылок. Свои на проверке с пометкой "На проверке", скрытые модератором с причиной, ответ Smartup
// со значком. Свой комментарий правится первые 15 минут. Формы сохраняют набранное при ошибке (HDI1, часть В). Пока
// идея на проверке, комментариев нет и у автора: ответить на них некому (HDI1, Б5).

export async function IdeaComments({
  actor,
  number,
  after,
  canComment,
  pendingReview = false,
}: {
  actor: ClientActor;
  number: number;
  after: string | undefined;
  canComment: boolean;
  /** Идея на проверке: вместо формы пояснение, что комментарии откроются после проверки. */
  pendingReview?: boolean;
}) {
  const t = await getTranslations('client.ideas.comments');
  const e = await getTranslations('client.ideas.errors');
  const errors = Object.fromEntries((['invalid_input', 'rate_limited', 'not_found', 'forbidden', 'comments_closed', 'not_editable'] as const).map((code) => [code, e(code)]));
  const d = await getClientDates();
  const page = await listComments(actor, { number, ...(after ? { after } : {}) });
  return (
    <section aria-labelledby="idea-comments" className="flex flex-col gap-3" data-testid="idea-comments">
      <h2 id="idea-comments" className="text-lg font-semibold">
        {t('title')}
      </h2>
      {page.items.length === 0 && !after && !pendingReview && <p className="text-sm text-secondary-foreground">{t('empty')}</p>}
      <ul className="flex flex-col gap-2">
        {page.items.map((c) => (
          <li key={c.commentId} data-comment={c.commentId} className={`flex flex-col gap-1 rounded-card border p-3 ${c.isOfficial ? 'border-primary bg-selected' : 'border-border bg-card'}`}>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">{c.authorName}</span>
              {c.isOfficial && <StatusLabel tone="blue">{t('official')}</StatusLabel>}
              {c.status === 'pending' && <StatusLabel tone="orange">{t('pending')}</StatusLabel>}
              {c.status === 'hidden' && <StatusLabel tone="danger">{t('hidden')}</StatusLabel>}
              <span className="text-secondary-foreground">{d.dateTime(c.createdOn)}</span>
            </p>
            <p className="whitespace-pre-wrap break-words">{c.body}</p>
            {c.status === 'hidden' && c.hideReason && <p className="whitespace-pre-wrap break-words text-sm text-secondary-foreground">{t('hideReason', { reason: c.hideReason })}</p>}
            {c.editable && (
              <details>
                <summary className="cursor-pointer text-sm text-link">{t('edit')}</summary>
                <div className="mt-2">
                  <IdeaCommentForm
                    number={number}
                    commentId={c.commentId}
                    initialBody={c.body}
                    fieldId={`edit-${c.commentId}`}
                    max={COMMENT_MAX}
                    variant="secondary"
                    size="small"
                    labels={{ label: t('label'), submit: t('save'), errors }}
                  />
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
      {page.next && (
        <Link href={`/ideas/${number}?after=${page.next}#idea-comments`} className="self-center text-link underline-offset-2 hover:underline">
          {t('more')}
        </Link>
      )}
      {pendingReview ? (
        <p className="text-sm text-secondary-foreground" data-testid="comments-after-review">
          {t('afterReview')}
        </p>
      ) : (
        canComment && <IdeaCommentForm number={number} fieldId="new-comment" max={COMMENT_MAX} labels={{ label: t('label'), hint: t('hint'), submit: t('send'), errors }} />
      )}
    </section>
  );
}
