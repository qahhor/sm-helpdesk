import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import type { BlockReviewView } from '@/modules/hdk/api/reusable-reviews';
import type { StaffMember } from '@/modules/hdu/api/staff-lookup';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { Checkbox } from '@/ui/components/checkbox';
import { decideBlockReviewAction, requestBlockReviewAction } from '../actions';
import { SectionTitle } from '@/ui/components/typography';

// Проверка черновика языка блока, который стоит в публичной статье (W15, строка A2.1; решение 0225): текст проходит
// шаги правила пространства, как статья. Автор выбирает рецензента шага 1, назначенный рецензент утверждает (и
// назначает следующего) или возвращает с причиной. Права и правило проверяет модуль hdk и база; здесь формы и итог.

const TONES = { requested: 'blue', approved: 'green', changes_requested: 'orange', cancelled: 'gray' } as const;

export async function BlockReviewPanel({
  blockId,
  locale,
  review,
  userId,
  canRequest,
  names,
  firstReviewers,
  nextReviewers,
}: {
  blockId: string;
  locale: Locale;
  review: BlockReviewView;
  userId: string;
  /** Автор пространства блока и есть черновик: можно отправить на проверку. */
  canRequest: boolean;
  names: Map<string, string>;
  firstReviewers: StaffMember[];
  nextReviewers: StaffMember[];
}) {
  const r = await getTranslations('agent.kb.reusable.review');
  const rows = review.reviews.filter((row) => row.round === review.round);
  const pending = rows.find((row) => row.state === 'requested');
  const mine = pending && pending.reviewerId === userId ? pending : undefined;
  const name = (id: string) => names.get(id) ?? r('unknown');
  const id = `block-review-${locale}`;

  return (
    <Card asChild className="flex flex-col gap-3 p-4">
    <section aria-labelledby={id} data-testid={`block-review-${locale}`}>
      <SectionTitle as="h3" size="sub" id={id}>
        {r('title')}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{r('intro', { steps: review.steps })}</p>
      {review.versionId === null ? (
        <p className="text-sm text-secondary-foreground">{r('noDraft')}</p>
      ) : (
        <>
          {rows.length === 0 ? (
            <p className="text-sm text-secondary-foreground">{r('none')}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {rows.map((row) => (
                <li key={row.reviewId} className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span>
                      {r('step', { step: row.step })}: {name(row.reviewerId)}
                    </span>
                    <StatusLabel tone={TONES[row.state]}>{r(`states.${row.state}`)}</StatusLabel>
                    {(row.state === 'approved' || row.state === 'requested') && !row.current && <StatusLabel tone="orange">{r('stale')}</StatusLabel>}
                  </span>
                  {row.note && <span className="text-secondary-foreground">{r('note', { note: row.note })}</span>}
                </li>
              ))}
            </ul>
          )}
          {review.cleared && <p className="text-sm">{r('cleared')}</p>}

          {mine && (
            <div className="flex flex-col gap-3">
              {/* Утверждается только текст запроса: правка после отправки требует новой отправки (проверка W15, M3).
                  Следующего рецензента назначить некому: причина на экране вместо пустого списка (M4). */}
              {!mine.current ? (
                <p className="text-sm">{r('staleRequest')}</p>
              ) : mine.step < review.steps && nextReviewers.length === 0 ? (
                <p className="text-sm">{r('noNextReviewers')}</p>
              ) : (
              <form action={decideBlockReviewAction} className="flex flex-col gap-3" aria-label={r('decide.approveForm')}>
                <input type="hidden" name="blockId" value={blockId} />
                <input type="hidden" name="reviewId" value={mine.reviewId} />
                <input type="hidden" name="decision" value="approve" />
                {mine.step < review.steps && (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`${id}-next`}>{r('decide.next')}</Label>
                    <Select id={`${id}-next`} name="nextReviewerId" defaultValue="" required className="tablet:max-w-sm">
                      <option value="">{r('chooseReviewer')}</option>
                      {nextReviewers.map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {member.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                {review.finalSteps.includes(mine.step) && (
                  <label className="flex min-h-control-small items-center gap-2 text-sm">
                    <Checkbox name="customerDataChecked" required />
                    {r('decide.customerData')}
                  </label>
                )}
                <SubmitButton size="small" className="self-start">
                  {r('decide.approve')}
                </SubmitButton>
              </form>
              )}
              <form action={decideBlockReviewAction} className="flex flex-col gap-2" aria-label={r('decide.returnForm')}>
                <input type="hidden" name="blockId" value={blockId} />
                <input type="hidden" name="reviewId" value={mine.reviewId} />
                <input type="hidden" name="decision" value="return" />
                <Label htmlFor={`${id}-note`}>{r('decide.note')}</Label>
                <Textarea id={`${id}-note`} name="note" required maxLength={2000} className="min-h-20 tablet:max-w-prose" />
                <SubmitButton size="small" variant="secondary" className="self-start">
                  {r('decide.return')}
                </SubmitButton>
              </form>
            </div>
          )}

          {canRequest && !review.cleared && !mine && firstReviewers.length === 0 && <p className="text-sm">{r('noFirstReviewers')}</p>}
          {canRequest && !review.cleared && !mine && firstReviewers.length > 0 && (
            <form action={requestBlockReviewAction} className="flex flex-col gap-2" aria-label={r('request.form')}>
              <input type="hidden" name="blockId" value={blockId} />
              <input type="hidden" name="locale" value={locale} />
              <Label htmlFor={`${id}-reviewer`}>{r('request.reviewer')}</Label>
              <Select id={`${id}-reviewer`} name="reviewerId" defaultValue="" required className="tablet:max-w-sm" aria-describedby={`${id}-hint`}>
                <option value="">{r('chooseReviewer')}</option>
                {firstReviewers.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </Select>
              <span id={`${id}-hint`} className="text-xs text-secondary-foreground">
                {pending ? r('request.again') : r('request.hint')}
              </span>
              <SubmitButton size="small" variant="secondary" className="self-start">
                {r('request.submit')}
              </SubmitButton>
            </form>
          )}
        </>
      )}
    </section>
    </Card>
  );
}
