import { ArrowLeft, ArrowRight, ChevronDown, FileText, GitMerge, MessagesSquare, ShieldAlert } from 'lucide-react';
import { listActiveModules } from '@/modules/hdr/api';
import { buttonVariants } from '@/ui/components/button';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { SectionTitle } from '@/ui/components/typography';
import { candidateHref, ids, queueParams, type QueueParams, readQueue, tones } from '../queue';
import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { candidateCard, candidateCursor, canWorkCandidates, listCandidates } from '@/modules/hda/api/candidate-actions';
import { CANDIDATE_REJECT_REASONS, CANDIDATE_RETURN_SOURCES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AiMark } from '@/ui/components/AiMark';
import { Textarea } from '@/ui/components/textarea';
import { candidateToDraftAction, mergeCandidateAction, rejectCandidateAction } from '../actions';
import { TicketRef } from '@/ui/components/TicketRef';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.candidates.title');

// Карточка кандидата (ТЗ 8.12, FR-CAND-04, 09; план M5c, задача 10, решение 29): черновик AI с подсветкой находок
// (телефоны, почта и другие), обращения-источники только сотрудникам, похожее опубликованное решение по вектору и
// три действия: сделать черновиком решения, объединить с решением, отклонить с причиной. Текст модели показывается
// текстом: ни ссылок, ни разметки он получить не может.
// HDA2, У10 (решение 0568): при сходстве с опубликованным решением не ниже порога основное действие "Объединить", а
// "Сделать черновиком" второстепенное (иначе появляется дубль). Объединение меняет опубликованное решение (его
// источники), поэтому всегда спрашивает подтверждение с номером и заголовком решения.

const layout = 'grid min-w-0 grid-cols-1 items-start gap-4 laptop:grid-cols-3 laptop:grid-rows-[auto_1fr]';
const layoutWithNotice = 'grid min-w-0 grid-cols-1 items-start gap-4 laptop:grid-cols-3 laptop:grid-rows-[auto_auto_1fr]';
const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found']);
const DONE = new Set(['merged', 'rejected']);

/** Текст с подсвеченными находками: каждая находка отдельным элементом mark. */
function Highlighted({ text, marks }: { text: string; marks: readonly string[] }) {
  const found = marks.filter((m) => m && text.includes(m));
  if (found.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${found.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return (
    <>
      {text.split(pattern).map((part, i) =>
        found.includes(part) ? (
          <mark key={i} className="rounded-control bg-warning-bg px-0.5 text-foreground" data-finding>
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export default async function AgentCandidatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<QueueParams> }) {
  const staff = await requireStaffActor();
  if (!(await canWorkCandidates(staff))) notFound();
  const { id } = await params;
  if (!ids.test(id)) notFound();
  const search = await searchParams;
  const queue = readQueue(search);
  const card = await candidateCard(staff, { id });
  if (!card) notFound();
  const page = await getLocale();
  const [modules, following, d] = await Promise.all([
    listActiveModules(staff.actor, page),
    listCandidates(staff, { ...queue, after: candidateCursor(card, queue.sort), limit: 1 }),
    getDates(),
  ]);
  const next = following.rows[0];
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.candidates');
  const desk = await getTranslations('agent.candidates.desk');
  const c = await getTranslations('common');
  const done = firstParam(search.done);
  const error = firstParam(search.error);
  const notice = error || (done && DONE.has(done));
  const marks = [...new Set(card.findings.map((f) => f.text))].sort((a, b) => b.length - a.length);
  const open = card.status === 'new' || card.status === 'rejected';
  const fields = { id: card.candidateId, queue: queueParams(queue).toString() };
  const similarNumber = card.similar?.number ?? null;
  const mergeFirst = card.similarAbove && similarNumber !== null;
  const similarRef = card.similar && similarNumber ? (card.similar.title ? s('similarRef', { number: similarNumber, title: card.similar.title }) : s('similarNumber', { number: similarNumber })) : '';
  const source = ({ number, title }: (typeof card.sources)[number]) => (
    <li key={number} className="relative flex flex-col items-start gap-1 rounded-control p-2 text-sm hover:bg-accent focus-within:bg-accent">
      <TicketRef number={number} className="after:absolute after:inset-0" />
      <span className="line-clamp-2 text-caption wrap-anywhere text-secondary-foreground">{title}</span>
    </li>
  );
  return (
    <>
      <PageHeader
        title={<span lang={card.locale} className="wrap-anywhere"><Highlighted text={card.title} marks={marks} /></span>}
        breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title'), href: candidateHref(queue) }, { label: s('card') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        meta={<>
          <StatusLabel tone={tones[card.status]}>{s(`statuses.${card.status}`)}</StatusLabel>
          <span>{card.moduleId ? modules.find((m) => m.moduleId === card.moduleId)?.name ?? desk('inactive') : desk('noModule')}</span>
          <span>{card.locale.toUpperCase()}</span>
          <time dateTime={card.createdOn.toISOString()} title={d.dateTime(card.createdOn)}>{s('createdOn', { date: d.date(card.createdOn) })}</time>
        </>}
        action={<>
          <Link className={buttonVariants({ variant: 'ghost', size: 'small' })} href={candidateHref(queue)}>
            <ArrowLeft aria-hidden className="size-4" />{desk('back')}
          </Link>
          {next && <Link className={buttonVariants({ variant: 'secondary', size: 'small' })} href={candidateHref(queue, next.candidateId)}>
            <span className="max-tablet:hidden">{desk('next')}</span><span className="tablet:hidden">{desk('forward')}</span><ArrowRight aria-hidden className="size-4" />
          </Link>}
        </>}
      />
      <div className={notice ? layoutWithNotice : layout} data-testid="agent-candidate">
        {notice && (
          <FocusNotice className="scroll-mt-header laptop:col-span-3" dropParams={['error', 'done']}>
            {error ? <Alert tone="danger">{error === 'conflict' ? desk('conflict') : s(`errors.${ERRORS.has(error) ? error : 'forbidden'}`)}</Alert>
              : <Alert tone="success">{s(`done.${done}`)}</Alert>}
          </FocusNotice>
        )}
        <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
          {card.status !== 'new' && (
            <Card className="flex min-w-0 flex-col items-start gap-2 p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <SectionTitle>{desk('result')}</SectionTitle>
                {card.decidedOn && <time dateTime={card.decidedOn.toISOString()} className="text-caption text-secondary-foreground">{d.dateTime(card.decidedOn)}</time>}
              </div>
              {card.status === 'rejected' && card.rejectReason ? (
                <>
                  <p><span className="text-secondary-foreground">{s('rejectReason')}</span> · <strong>{s(`reasons.${card.rejectReason}`)}</strong></p>
                  {card.rejectComment && <p className="whitespace-pre-line wrap-anywhere">{card.rejectComment}</p>}
                  <p className="text-secondary-foreground">{desk('return', { count: card.newSources, limit: CANDIDATE_RETURN_SOURCES })}</p>
                </>
              ) : card.articleNumber ? (
                <Link className="inline-flex min-h-control-small items-center gap-2 font-semibold text-link hover:underline" href={`/agent/solutions/${card.articleNumber}`}>
                  <FileText aria-hidden className="size-4" />{desk('attached', { number: card.articleNumber })}
                </Link>
              ) : <p>{s(`statuses.${card.status}`)}</p>}
            </Card>
          )}
          <Card className="flex min-w-0 flex-col gap-4 p-4 tablet:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionTitle>{desk('problem')}</SectionTitle>
              <AiMark label={s('aiDraft')} className="whitespace-normal" />
            </div>
            <p className="whitespace-pre-line wrap-anywhere" lang={card.locale}>
              <Highlighted text={card.problem || card.title} marks={marks} />
            </p>
            <SectionTitle className="border-t border-border pt-4">{desk('steps')}</SectionTitle>
            {card.steps.length ? (
              <ol className="flex flex-col gap-3" lang={card.locale} data-testid="candidate-steps">
                {card.steps.map((step, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-chip bg-selected text-caption font-semibold text-selected-foreground">{i + 1}</span>
                    <span className="min-w-0 whitespace-pre-line wrap-anywhere"><Highlighted text={step} marks={marks} /></span>
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm text-secondary-foreground">{desk('noSteps')}</p>}
            {card.findings.length > 0 && (
              <section aria-labelledby="candidate-findings" className="flex flex-col gap-2 rounded-control bg-warning-bg p-3">
                <SectionTitle id="candidate-findings" className="flex items-center gap-2">
                  <ShieldAlert aria-hidden className="size-4" />{s('findings')} ({card.findings.length})
                </SectionTitle>
                <p className="text-sm">{desk('findings')}</p>
                <ul className="flex flex-wrap gap-2 text-sm" data-testid="candidate-findings">
                  {card.findings.map((item, i) => (
                    <li key={i} className="min-w-0 rounded-control bg-card px-2 py-1 wrap-anywhere">
                      <span className="text-secondary-foreground">{s.has(`kinds.${item.kind}`) ? s(`kinds.${item.kind}`) : desk('fragment')}</span>{' '}
                      <code className="break-all">{item.text}</code>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </Card>
        </div>
        <aside className="flex min-w-0 flex-col gap-4 laptop:col-start-3 laptop:row-span-2" aria-label={s('info')}>
          <Card className="flex min-w-0 flex-col gap-2 p-4">
            <SectionTitle className="flex items-center gap-2"><GitMerge aria-hidden className="size-4" />{s('similar')}</SectionTitle>
            {card.similar ? (
              <div data-testid="candidate-similar" className="flex flex-col items-start gap-2 text-sm">
                {similarNumber ? (
                  <>
                    <Link href={`/agent/solutions/${similarNumber}`} className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline">{similarRef}</Link>
                    <span className={mergeFirst ? 'font-semibold text-label-orange-fg' : 'text-secondary-foreground'}>{s('similarPercent', { percent: Math.round(card.similar.similarity * 100) })}</span>
                  </>
                ) : s('similarValue', { percent: Math.round(card.similar.similarity * 100) })}
              </div>
            ) : <p className="text-sm text-secondary-foreground">{desk('noMatch')}</p>}
          </Card>
          <Card className="min-w-0 p-4">
            <SectionTitle className="flex items-center gap-2"><MessagesSquare aria-hidden className="size-4" />{s('sources')}</SectionTitle>
            <p className="mt-1 text-sm text-secondary-foreground">{s('counts', { sources: card.sourceCount, orgs: card.orgCount })}</p>
            <div className="mt-2" data-testid="candidate-sources">
              {card.sources.length ? <ul className="divide-y divide-border">{card.sources.slice(0, 4).map(source)}</ul> : <p className="text-sm">{desk('unavailable')}</p>}
              {card.sources.length > 4 && (
                <details className="group">
                  <summary className="inline-flex min-h-control-small cursor-pointer items-center gap-2 rounded-control px-2 text-sm font-semibold text-link hover:underline">
                    {desk('showMore', { count: card.sources.length - 4 })}<ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                  </summary>
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto">{card.sources.slice(4).map(source)}</ul>
                </details>
              )}
            </div>
          </Card>
        </aside>
        {open && (
          <Card className="flex min-w-0 flex-col gap-3 p-4 laptop:col-span-2">
            <SectionTitle>{desk('decision')}</SectionTitle>
            {mergeFirst && similarNumber !== null && (
              <div className="flex min-w-0 flex-col gap-2 wrap-anywhere" data-testid="candidate-merge-similar">
                <p className="text-sm text-secondary-foreground">{s('mergeSimilarHint', { ref: similarRef })}</p>
                <ConfirmDialog
                  action={mergeCandidateAction}
                  fields={{ ...fields, articleNumber: String(similarNumber) }}
                  tone="primary"
                  triggerVariant="primary"
                  testId="candidate-merge-open"
                  labels={{ open: s('mergeShort'), title: s('mergeTitle', { number: similarNumber }), text: s('mergeText', { ref: similarRef }), confirm: s('mergeShort'), cancel: s('cancel'), close: c('close') }}
                />
              </div>
            )}
            <p className="text-sm text-secondary-foreground">{s('toDraftHint')}</p>
            <div className="flex flex-wrap items-start gap-2">
              <form action={candidateToDraftAction} className="max-w-full">
                <input type="hidden" name="id" value={fields.id} />
                <input type="hidden" name="queue" value={fields.queue} />
                <SubmitButton className="h-auto min-h-control max-w-full py-2 whitespace-normal" variant={mergeFirst ? 'secondary' : 'primary'}>
                  {s('toDraft')}
                </SubmitButton>
              </form>
              <ConfirmDialog
                action={mergeCandidateAction}
                fields={fields}
                tone="primary"
                triggerVariant="secondary"
                className="h-auto min-h-control max-w-full py-2 whitespace-normal"
                testId="candidate-merge-number-open"
                labels={{ open: mergeFirst ? s('mergeOther') : s('merge'), title: s('mergeNumberTitle'), text: s('mergeNumberText'), confirm: s('mergeShort'), cancel: s('cancel'), close: c('close') }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor="candidate-article">{s('mergeNumber')}</Label>
                  <Input id="candidate-article" name="articleNumber" type="number" min={1} max={999999999999} required />
                </div>
              </ConfirmDialog>
              {card.status === 'new' && (
                <ConfirmDialog
                  action={rejectCandidateAction}
                  fields={fields}
                  tone="danger"
                  triggerVariant="ghost"
                  className="text-destructive-on-bg"
                  testId="candidate-reject-open"
                  labels={{ open: s('reject'), title: s('rejectTitle'), text: s('rejectText'), confirm: s('reject'), cancel: s('cancel'), close: c('close') }}
                >
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="candidate-reason">{s('rejectReason')}</Label>
                    <Select id="candidate-reason" name="reason" required defaultValue="">
                      <option value="" disabled>
                        {s('chooseReason')}
                      </option>
                      {CANDIDATE_REJECT_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {s(`reasons.${reason}`)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="candidate-comment">{s('rejectComment')}</Label>
                    <Textarea id="candidate-comment" name="comment" maxLength={1000} rows={2} />
                  </div>
                </ConfirmDialog>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
