import { getTranslations } from 'next-intl/server';
import type { ReviewPageData } from '@/modules/hdk/api/review-page';
import type { StaffMember } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { cancelScheduleAction, publishApprovedAction, submitForReviewAction, withdrawApprovalAction } from '../review/actions';
import { LiveSubmit } from './LiveRevision';
import { RejectForm } from './RejectForm';
import { ScheduleFields } from './ScheduleFields';
import { STATE_TONE } from './tones';
import { SectionTitle } from '@/ui/components/typography';
import { Checkbox } from '@/ui/components/checkbox';

// Панель согласования версии (веха K2, задача 7; ТЗ 18.7, 18.9 строки 4537-4559 "[На проверку]"; решение 0214): состояние,
// правило пространства и действия, доступные сотруднику по уровню. Стоит на странице рецензии; в редактор её
// встраивает поток Д (back="editor": итог действий возвращается в редактор, версия строки для "На проверку" идёт за
// автосохранением, LiveSubmit). Кнопки показываются по уровню, а права всё равно проверяют api и база.
// "Опубликовать" вызывает publishSolution: сразу или по дате, в пространстве, открытом до public, с решением открыть
// статью всем (поток В, решение 0212). Срочная правка публикуется из редактора (её черновик не проходит проверку).

export type FlowBarData = Pick<
  ReviewPageData,
  'number' | 'locale' | 'version' | 'review' | 'canSubmit' | 'canWithdraw' | 'canPublish' | 'canReject' | 'canUnschedule' | 'isAuthor' | 'spaceMaxAudience' | 'audience' | 'originalLocale'
>;

export async function FlowBar({ data, reviewers, back, canPublishNow = false }: { data: FlowBarData; reviewers: StaffMember[]; back?: 'editor'; /** Сотрудник может опубликовать без проверки: "На проверку" не главная кнопка. */ canPublishNow?: boolean }) {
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
          <SectionTitle>{f('title')}</SectionTitle>
          <span className="sr-only">{f('state')}:</span>
          <StatusLabel tone={STATE_TONE[data.version.state]}>{f(`states.${data.version.state}`)}</StatusLabel>
          <span className="text-sm text-secondary-foreground">{f('policy', { steps: data.review.policy.steps })}</span>
        </div>

        {data.canSubmit && (
          <form action={submitForReviewAction} className="flex flex-col gap-2" aria-labelledby="flow-submit-title">
            <SectionTitle as="h3" size="sub" id="flow-submit-title">
              {f('submit.title')}
            </SectionTitle>
            {ref}
            {back !== 'editor' && <input type="hidden" name="revision" value={data.version.revision} />}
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
                  {back === 'editor' ? (
                    <LiveSubmit number={data.number} locale={data.locale} versionId={data.version.versionId} initial={data.version.revision} label={f('submit.submit')} saving={f('submit.saving')} secondary={canPublishNow} />
                  ) : (
                    <SubmitButton className="self-start">{f('submit.submit')}</SubmitButton>
                  )}
                </div>
                <p className="text-sm text-secondary-foreground">{f('submit.hint')}</p>
              </>
            )}
          </form>
        )}

        {data.canPublish && (
          <form action={publishApprovedAction} className="flex flex-col gap-2" aria-labelledby="flow-publish-title">
            <SectionTitle as="h3" size="sub" id="flow-publish-title">
              {f('publish.title')}
            </SectionTitle>
            <p className="text-sm text-secondary-foreground">{f('publish.hint')}</p>
            {ref}
            <input type="hidden" name="revision" value={data.version.revision} />
            <label className="flex min-h-control-small items-center gap-2 text-sm">
              <Checkbox name="confirmFindings" />
              {f('publish.confirm')}
            </label>
            <ScheduleFields
              labels={{ when: f('publish.when'), now: f('publish.now'), schedule: f('publish.schedule'), at: f('publish.at'), atHint: f('publish.atHint') }}
              publicChoice={data.spaceMaxAudience === 'public' && data.audience !== 'public' && data.locale === data.originalLocale
                ? { label: f('publish.makePublic'), scheduleHint: f('publish.publicScheduleHint') }
                : undefined}
            />
            <SubmitButton className="self-start">{f('publish.submit')}</SubmitButton>
          </form>
        )}

        {data.canUnschedule && (
          <form action={cancelScheduleAction} className="flex flex-col gap-1">
            {ref}
            <SubmitButton variant="secondary" className="self-start">{f('unschedule.submit')}</SubmitButton>
            <p className="max-w-prose text-sm text-secondary-foreground">{f('unschedule.hint')}</p>
          </form>
        )}

        {(data.canWithdraw || data.canReject) && (
          <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap">
            {data.canWithdraw && (
              <form action={withdrawApprovalAction} className="flex flex-col gap-1">
                {ref}
                <ConfirmSubmit className="self-start" label={f('withdraw.submit')} question={f('withdraw.question')} confirm={f('withdraw.confirm')} cancel={f('withdraw.cancel')} />
                <p className="max-w-prose text-sm text-secondary-foreground">{f('withdraw.hint')}</p>
              </form>
            )}
            {data.canReject && (
              <RejectForm
                refs={{ number: data.number, locale: data.locale, versionId: data.version.versionId, ...(back ? { back } : {}) }}
                labels={{ submit: f('reject.submit'), hint: f('reject.hint'), question: f('reject.question', { number: data.version.number }), confirm: f('reject.confirm'), cancel: f('reject.cancel') }}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
