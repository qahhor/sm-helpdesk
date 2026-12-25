import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale } from '@/i18n/locales';
import { reviewersFor } from '@/modules/hdk/api/approval';
import { reviewPage } from '@/modules/hdk/api/review-page';
import { publicCopyPath } from '@/modules/hdk/api/public';
import { listStaffDirectory, requireStaffActor, type StaffMember } from '@/modules/hdu/api';
import { apiBaseOfArticle } from '@/modules/hdk/api/api-docs';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { FlowBar } from '../../_flow/FlowBar';
import { ReviewNotes } from '../../_flow/ReviewNotes';
import { closeFollowUpAction, decideReviewAction } from '../actions';
import { DECISION_ERRORS } from '../decision-error';
import { BlockDiff } from './BlockDiff';
import { SectionTitle } from '@/ui/components/typography';
import { Checkbox } from '@/ui/components/checkbox';
import { EmptyState } from '@/ui/components/EmptyState';

export const generateMetadata = localizedTitle('agent.kb.review.title');

// Страница рецензии статьи (веха K2, задача 7; ТЗ 18.9 строки 4562-4580, 18.11; UX-W-14, KB-20; решение 0214). Сюда
// ведут "Мои задачи" и колокольчик (flowNoticePath). Читает сотрудник с уровнем 1 в пространстве статьи, остальным
// "не найдено". "Было" и "Стало" по абзацам, замечания у своих абзацев, шаги правила, решение назначенного рецензента
// и панель согласования. Чужому рецензенту кнопок решения нет, база всё равно проверяет.

const DONE = new Set(['submitted', 'approved', 'returned', 'withdrawn', 'rejected', 'published', 'scheduled', 'unscheduled', 'checked', 'commented', 'replied', 'resolved']);
const ERRORS = new Set(['forbidden', 'invalid_input', 'unsaved', 'not_found', 'conflict', 'not_ready', 'decision', 'publish', 'publish_review', 'publish_four_eyes', 'publish_public', 'publish_urgent_first', 'publish_block_review', 'publish_address', ...DECISION_ERRORS]);
const NUMBER = /^\d{1,12}$/;

export default async function KbReviewPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ locale?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const { number: raw } = await params;
  if (!NUMBER.test(raw)) notFound();
  const query = await searchParams;
  const data = await reviewPage(staff, { number: Number(raw), ...(query.locale && isLocale(query.locale) ? { locale: query.locale } : {}) });
  if (!data) notFound();
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.kb.review');
  const f = await getTranslations('agent.kb.flow');
  const k = await getTranslations('agent.kb.tasks');
  const roles = await getTranslations('agent.kb.spaces.roles');
  const page = await getLocale();
  const d = await getDates();
  const directory = await listStaffDirectory(staff);
  const names = Object.fromEntries(directory.map((m) => [m.userId, m.name]));
  const submitReviewers: StaffMember[] = data.canSubmit ? await reviewersFor(staff, { number: data.number, locale: data.locale, step: 1 }) : [];
  const nextReviewers: StaffMember[] = data.myReview && !data.myReview.last ? await reviewersFor(staff, { number: data.number, locale: data.locale, step: data.myReview.step + 1 }) : [];
  const apiBase = await apiBaseOfArticle(staff, data.number);
  const title = data.version.title || r('untitled');
  const publicCopy = data.archived ? null : await publicCopyPath({ number: data.number, locale: data.locale });
  const done = query.done === 'scheduled' && data.version.state === 'published' ? 'published' : query.done;
  const notice =
    done && DONE.has(done) ? (
      <Alert tone="success">{done === 'scheduled' && data.version.scheduledAt ? f('done.scheduledAt', { time: d.dateTime(data.version.scheduledAt) }) : f(`done.${done}`)}</Alert>
    ) : query.error && ERRORS.has(query.error) ? (
      <Alert tone="danger">{f(`errors.${query.error}`)}</Alert>
    ) : null;
  const rounds = [...new Set(data.review.reviews.map((row) => row.round))].sort((a, b) => b - a);

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: k('kb') }, { label: k('title'), href: '/agent/kb/tasks' }, { label: r('breadcrumb', { number: data.number }) }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          <div className="flex flex-wrap gap-3 text-sm font-semibold text-link">
            <Link href={`/agent/solutions/${data.number}?locale=${data.locale}`} className="underline-offset-2 hover:underline">{r('editor')}</Link>
            {publicCopy && <a href={publicCopy} className="underline">{t('kb.discovery.openArticle')}</a>}
          </div>
        }
      />
      <div className="flex flex-col gap-6" data-testid="kb-review" data-number={data.number}>
        {notice && <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>{notice}</FocusNotice>}
        <p className="text-sm text-secondary-foreground">
          {r('title')} · {t('kb.number', { number: data.number })} · {r('version', { number: data.version.number })} · {k('language', { language: k(`locales.${data.locale}`) })}
        </p>

        {apiBase && (
          <Alert tone="info" live={false}>
            {t('kb.apiDocs.fromReview')}{' '}
            <Link href={`/agent/kb/spaces/${apiBase}/api`} className="font-semibold underline">{t('kb.apiDocs.openDocs')}</Link>
          </Alert>
        )}
        {data.followUpId && (
          <Card data-testid="review-follow-up">
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle>{f('followUp.title')}</SectionTitle>
              <p className="text-sm text-secondary-foreground">{f('followUp.hint')}</p>
              <form action={closeFollowUpAction}>
                <input type="hidden" name="number" value={data.number} />
                <input type="hidden" name="locale" value={data.locale} />
                <input type="hidden" name="reviewId" value={data.followUpId} />
                <SubmitButton>{f('followUp.submit')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}
        <FlowBar data={data} reviewers={submitReviewers} />

        {data.myReview ? (
          <Card data-testid="review-decision">
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle>{r('decide.title')}</SectionTitle>
              <p className="text-sm text-secondary-foreground">
                {r('decide.step', { step: data.myReview.step })} {r('decide.hint')}
              </p>
              <form action={decideReviewAction} className="flex flex-col gap-3">
                <input type="hidden" name="number" value={data.number} />
                <input type="hidden" name="locale" value={data.locale} />
                <input type="hidden" name="reviewId" value={data.myReview.reviewId} />
                {!data.myReview.last && (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="review-next">{r('decide.next')}</Label>
                    <Select id="review-next" name="nextReviewerId" defaultValue="" className="tablet:max-w-sm">
                      <option value="">{r('decide.chooseNext')}</option>
                      {nextReviewers.map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {member.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                {data.myReview.needsCustomerData && (
                  <label className="flex min-h-control-small items-center gap-2 text-sm">
                    <Checkbox name="customerDataChecked" required />
                    {r('decide.customerData')}
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <SubmitButton name="decision" value="approve">
                    {r('decide.approve')}
                  </SubmitButton>
                  {/* Вернуть можно без отметки о данных клиентов: она нужна только для утверждения. */}
                  <SubmitButton name="decision" value="return" variant="secondary" formNoValidate aria-describedby="review-return-hint">
                    {r('decide.return')}
                  </SubmitButton>
                </div>
                <p id="review-return-hint" className="text-sm text-secondary-foreground">
                  {r('decide.returnHint')}
                </p>
              </form>
            </CardContent>
          </Card>
        ) : (
          data.version.state === 'in_review' && <p className="text-sm text-secondary-foreground">{r('notReviewer')}</p>
        )}

        <section aria-labelledby="review-steps" className="flex flex-col gap-2">
          <SectionTitle id="review-steps">
            {r('steps.title')}
          </SectionTitle>
          {data.review.policy.finalRoles.length > 0 && (
            <p className="text-sm text-secondary-foreground">{r('steps.finalRoles', { roles: data.review.policy.finalRoles.map((role) => roles(role)).join(', ') })}</p>
          )}
          {rounds.length === 0 ? (
            <EmptyState size="compact" text={r('steps.none')} />
          ) : (
            <Card>
              <ul className="divide-y divide-border" data-testid="review-steps">
                {rounds.flatMap((round) =>
                  data.review.reviews
                    .filter((row) => row.round === round)
                    .map((row) => (
                      <li key={row.reviewId} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm" data-step={row.step} data-review-state={row.state}>
                        <span className="font-semibold">
                          {r('steps.round', { round })} · {row.kind === 'step' ? r('steps.step', { step: row.step }) : r(`steps.kinds.${row.kind}`)}
                        </span>
                        <span>{r('steps.reviewer', { name: names[row.reviewerId] ?? r('comments.unknown') })}</span>
                        <StatusLabel tone={row.state === 'approved' ? 'green' : row.state === 'requested' ? 'blue' : row.state === 'changes_requested' ? 'orange' : 'gray'}>
                          {r(`steps.states.${row.state}`)}
                        </StatusLabel>
                        {row.decidedOn && <span className="text-secondary-foreground">{d.dateTime(row.decidedOn)}</span>}
                      </li>
                    )),
                )}
              </ul>
            </Card>
          )}
        </section>

        <BlockDiff data={data} names={names} userId={staff.actor.userId} imagePath={`/${page}/agent/solutions/${data.number}/files`} />
        <ReviewNotes data={data} names={names} userId={staff.actor.userId} only="detached" />
      </div>
    </>
  );
}
