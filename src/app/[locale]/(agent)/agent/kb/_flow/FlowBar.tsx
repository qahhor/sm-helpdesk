import { getTranslations } from 'next-intl/server';
import type { ReviewPageData } from '@/modules/hdk/api/review-page';
import type { StaffMember } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { publishApprovedAction, rejectVersionAction, submitForReviewAction, withdrawApprovalAction } from '../review/actions';
import { LiveRevision } from './LiveRevision';
import { STATE_TONE } from './tones';

// Панель согласования версии (веха K2, задача 7; ТЗ 18.7, 18.9 строки 4537-4559 "[На проверку]"; решение 0214): состояние,
// правило пространства и действия, доступные сотруднику по уровню. Стоит на странице рецензии; в редактор её
// встраивает поток Д (back="editor": итог действий возвращается в редактор, версия строки для "На проверку" идёт за
// автосохранением, LiveRevision). Кнопки показываются по уровню, а права всё равно проверяют api и база.
// "Опубликовать" вызывает publishSolution: сразу или по дате, в пространстве, открытом до public, с решением открыть
// статью всем (поток В, решение 0212). Срочная правка публикуется из редактора (её черновик не проходит проверку).

export type FlowBarData = Pick<
  ReviewPageData,
  'number' | 'locale' | 'version' | 'review' | 'canSubmit' | 'canWithdraw' | 'canPublish' | 'canReject' | 'isAuthor' | 'spaceMaxAudience' | 'audience' | 'originalLocale'
>;

export async function FlowBar({ data, reviewers, back }: { data: FlowBarData; reviewers: StaffMember[]; back?: 'editor' }) {
  const f = await getTranslations('agent.kb.flow');
  const ref = (
    <>
      <input type="hidden" name="number" value={data.number} />
      <input type="hidden" name="locale" value={data.locale} />
      <input type="hidden" name="versionId" value={data.version.versionId} />
      {back && <input type="hidden" name="back" value={back} />}
    </>
  );
  return (
    <Card data-testid="kb-flow-bar" data-state={data.version.state}>
      <CardContent className="flex flex-col gap-4 pt-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{f('title')}</h2>
          <span className="sr-only">{f('state')}:</span>
          <StatusLabel tone={STATE_TONE[data.version.state]}>{f(`states.${data.version.state}`)}</StatusLabel>
          <span className="text-sm text-secondary-foreground">{f('policy', { steps: data.review.policy.steps })}</span>
        </div>

        {data.canSubmit && (
          <form action={submitForReviewAction} className="flex flex-col gap-2" aria-labelledby="flow-submit-title">
            <h3 id="flow-submit-title" className="font-semibold">
              {f('submit.title')}
            </h3>
            {ref}
            {back === 'editor' ? (
              <LiveRevision number={data.number} locale={data.locale} versionId={data.version.versionId} initial={data.version.revision} />
            ) : (
              <input type="hidden" name="revision" value={data.version.revision} />
            )}
            {reviewers.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{f('submit.none')}</p>
            ) : (
              <>
                <Label htmlFor="flow-reviewer">{f('submit.reviewer')}</Label>
                <div className="flex flex-col gap-2 tablet:flex-row">
                  <Select id="flow-reviewer" name="reviewerId" required defaultValue="" className="tablet:max-w-sm">
                    <option value="" disabled>
                      {f('submit.choose')}
                    </option>
                    {reviewers.map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {member.name}
                      </option>
                    ))}
                  </Select>
                  <SubmitButton className="self-start">{f('submit.submit')}</SubmitButton>
                </div>
                <p className="text-sm text-secondary-foreground">{f('submit.hint')}</p>
              </>
            )}
          </form>
        )}

        {data.canPublish && (
          <form action={publishApprovedAction} className="flex flex-col gap-2" aria-labelledby="flow-publish-title">
            <h3 id="flow-publish-title" className="font-semibold">
              {f('publish.title')}
            </h3>
            <p className="text-sm text-secondary-foreground">{f('publish.hint')}</p>
            {ref}
            <input type="hidden" name="revision" value={data.version.revision} />
            <label className="flex min-h-control-small items-center gap-2 text-sm">
              <input type="checkbox" name="confirmFindings" className="size-4 accent-primary" />
              {f('publish.confirm')}
            </label>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-semibold">{f('publish.when')}</legend>
              <label className="flex min-h-control-small items-center gap-2 text-sm">
                <input type="radio" name="mode" value="now" defaultChecked className="size-4 accent-primary" />
                {f('publish.now')}
              </label>
              <label className="flex min-h-control-small items-center gap-2 text-sm">
                <input type="radio" name="mode" value="schedule" className="size-4 accent-primary" />
                {f('publish.schedule')}
              </label>
              <label className="flex flex-col gap-1 text-sm" htmlFor="flow-publish-at">
                {f('publish.at')}
                <Input id="flow-publish-at" name="scheduledAt" type="datetime-local" className="max-w-xs" aria-describedby="flow-publish-at-hint" />
              </label>
              <p id="flow-publish-at-hint" className="text-sm text-secondary-foreground">
                {f('publish.atHint')}
              </p>
            </fieldset>
            {data.spaceMaxAudience === 'public' && data.audience !== 'public' && data.locale === data.originalLocale && (
              <label className="flex min-h-control-small items-center gap-2 text-sm">
                <input type="checkbox" name="makePublic" className="size-4 accent-primary" />
                {f('publish.makePublic')}
              </label>
            )}
            <SubmitButton className="self-start">{f('publish.submit')}</SubmitButton>
          </form>
        )}

        {(data.canWithdraw || data.canReject) && (
          <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap">
            {data.canWithdraw && (
              <form action={withdrawApprovalAction} className="flex flex-col gap-1">
                {ref}
                <SubmitButton variant="secondary" className="self-start">
                  {f('withdraw.submit')}
                </SubmitButton>
                <p className="max-w-prose text-sm text-secondary-foreground">{f('withdraw.hint')}</p>
              </form>
            )}
            {data.canReject && (
              <form action={rejectVersionAction} className="flex flex-col gap-1">
                {ref}
                <SubmitButton variant="danger" className="self-start">
                  {f('reject.submit')}
                </SubmitButton>
                <p className="max-w-prose text-sm text-secondary-foreground">{f('reject.hint')}</p>
              </form>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
