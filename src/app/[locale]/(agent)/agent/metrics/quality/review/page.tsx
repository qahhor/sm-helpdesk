import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { firstParam } from '@/lib/search-params';
import { getQaForm, isHdtError, QA_COMMENT_MAX, QA_CRITERIA, type QaForm } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { ChoiceGroup } from '@/ui/components/choice-group';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { TextLink } from '@/ui/components/TextLink';
import { TicketRef } from '@/ui/components/TicketRef';
import { saveQaReviewAction } from '../../actions';
import { metricsText } from '../../_view/load';
import { MetricsShell } from '../../_view/MetricsShell';
import { periodCarry } from '../../sections';

export const generateMetadata = localizedTitle('agent.metrics.qa.formTitle');

// Форма проверки ответов сотрудника по чек-листу (план SQ1, шаг SQ1-5; решение 0425): обращение, ответы сотрудника
// клиенту только для чтения, пять пунктов 0-2, критическая ошибка, комментарий. Customer Care и администратор;
// остальным и для своих ответов 404. Страница обращения не меняется.

const ERRORS = ['forbidden', 'invalid_input', 'not_found'] as const;

export default async function QaReviewPage({ searchParams }: PageProps<'/[locale]/agent/metrics/quality/review'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  let form: QaForm;
  try {
    form = await getQaForm(staff, { number: firstParam(query.number), agent: firstParam(query.agent) });
  } catch (error) {
    if (isHdtError(error)) notFound();
    throw error;
  }
  const { t, d } = await metricsText();
  const back = periodCarry(query);
  const error = firstParam(query.qaError);
  const points = (value: number) => t(`metrics.qa.points.${value}`);
  return (
    <MetricsShell staff={staff} current="quality" query={query} title={t('metrics.qa.formTitle')}>
      <div className="flex flex-col gap-4" data-block="qa-form">
        {error && (ERRORS as readonly string[]).includes(error) && <Alert tone="danger">{t(`metrics.qa.errors.${error}`)}</Alert>}
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold">
              <TicketRef number={form.number} /> {form.title}
            </h2>
            <p className="text-sm text-secondary-foreground">{t('metrics.qa.formAgent', { name: form.agentName })}</p>
            {form.review && <p className="text-xs text-muted-foreground">{t('metrics.qa.formReviewed', { name: form.review.reviewerName, date: d.dateTime(form.review.reviewedOn) })}</p>}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">{t('metrics.qa.formReplies', { count: form.replies.length })}</h3>
            <ol className="flex flex-col gap-2" data-qa-replies>
              {form.replies.map((reply) => (
                <li key={reply.messageId} className="rounded-control bg-card-soft p-3 text-sm">
                  <span className="block text-xs text-muted-foreground">{d.dateTime(reply.createdOn)}</span>
                  <span className="block whitespace-pre-wrap wrap-anywhere">{reply.body}</span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.qa.checklist')}</h2>
          </CardHeader>
          <CardContent>
            <form action={saveQaReviewAction} className="flex flex-col gap-4">
              <input type="hidden" name="number" value={form.number} />
              <input type="hidden" name="agent" value={form.agentId} />
              <input type="hidden" name="back" value={back} />
              {QA_CRITERIA.map((key) => (
                <ChoiceGroup
                  key={key}
                  name={key}
                  look="segmented"
                  legend={t(`metrics.qa.criteria.${key}.label`)}
                  hint={t(`metrics.qa.criteria.${key}.hint`)}
                  options={[0, 1, 2].map((value) => ({ value: String(value), label: points(value) }))}
                  defaultValue={String(form.review?.points[key] ?? 2)}
                />
              ))}
              <div className="flex items-start gap-2">
                <input id="qa-critical" type="checkbox" name="critical" defaultChecked={form.review?.critical ?? false} aria-describedby="qa-critical-hint" className="mt-0.5 size-5 shrink-0 accent-primary" />
                <span className="flex flex-col gap-0.5">
                  <Label htmlFor="qa-critical">{t('metrics.qa.criticalLabel')}</Label>
                  <span id="qa-critical-hint" className="text-sm text-secondary-foreground">
                    {t('metrics.qa.criticalHint')}
                  </span>
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="qa-comment">{t('metrics.qa.commentLabel')}</Label>
                <Textarea id="qa-comment" name="comment" maxLength={QA_COMMENT_MAX} defaultValue={form.review?.comment ?? ''} className="min-h-24" />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <SubmitButton>{t('metrics.qa.save')}</SubmitButton>
                <TextLink href={`/agent/metrics/quality${back ? `?${back}` : ''}`} variant="standalone">
                  {t('metrics.qa.cancel')}
                </TextLink>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </MetricsShell>
  );
}
