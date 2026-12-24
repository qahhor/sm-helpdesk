import { ArrowRight, CalendarClock, Check, ChevronDown, FileCheck2, FilePenLine, Flag, Languages, ListChecks, MessageCircle, PanelsTopLeft, Send, Undo2 } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { ATTENTION_LIST_MAX, listAttention } from '@/modules/hdk/api/attention';
import { listPendingComments } from '@/modules/hdk/api/comments';
import { KB_LEVELS, TASKS_GROUP_LIMIT } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { blockNoticePath } from '@/modules/hdk/api/reusable-reviews';
import { myTasks } from '@/modules/hdk/api/tasks';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { STATE_TONE } from '../_flow/tones';
import { kbSectionNav } from '../section-nav';
import { confirmVerifiedAction } from './actions';
import { buildInbox, type Entry, groups, type Query, readFilters, taskHref } from './inbox';
import { TaskFilters } from './TaskFilters';

export const generateMetadata = localizedTitle('agent.kb.tasks.title');

const actions = {
  waitingReview: [FileCheck2, 'review'], blockReviews: [PanelsTopLeft, 'review'], followUp: [ListChecks, 'review'],
  returned: [Undo2, 'revise'], drafts: [FilePenLine, 'draft'], waitingPublish: [Send, 'publish'],
  verification: [CalendarClock, 'open'], outcomes: [MessageCircle, 'revise'], translations: [Languages, 'translate'],
} as const;

function destination({ group, row }: Entry) {
  if ('blockId' in row) return blockNoticePath(row.blockId, row.locale);
  const review = group === 'waitingReview' || group === 'followUp' || group === 'waitingPublish';
  return `${review ? '/agent/kb/review' : '/agent/solutions'}/${row.number}?locale=${row.locale}`;
}

const link = 'inline-flex min-h-control-small items-center gap-1 rounded-control text-sm font-semibold text-link underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring';

export default async function KbTasksPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const filters = readFilters(query);
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.tasks');
  const desk = await getTranslations('agent.kb.tasks.desk');
  const f = await getTranslations('agent.kb.flow');
  const c = await getTranslations('agent.kb.comments');
  const tr = await getTranslations('agent.kb.translations');
  const [tasks, comments, spaces, d, config] = await Promise.all([
    myTasks(staff, { q: filters.q, locale: filters.lang }), listPendingComments(staff), visibleSections(staff),
    getDates(), loadSlaConfigForRequest(staff.actor),
  ]);
  const attention = spaces.some((space) => space.level >= KB_LEVELS.author) ? (await listAttention(staff, { mine: true })).length : null;
  const { entries, counts } = buildInbox(tasks, filters, d.now, config.calendar);
  const limited = groups.some((group) => (!filters.group || filters.group === group) && tasks[group].length >= TASKS_GROUP_LIMIT);
  const params = taskHref(filters).split('?')[1] ?? '';
  const filtered = !!(filters.q || filters.group || filters.lang || filters.state || filters.priority || filters.due !== 'all');

  function taskLine(entry: Entry) {
    const { group, row, date, due, priority, since } = entry;
    const [Icon, action] = actions[group];
    const href = destination(entry);
    const title = ('name' in row ? row.name : row.title) || k('untitled');
    const details = [k(`locales.${row.locale}`)];
    if ('step' in row) details.push(k('step', { step: row.step, steps: row.steps }));
    if ('openComments' in row) details.push(k('openComments', { count: row.openComments }));
    if ('reason' in row) {
      details.push(k(`verification.reasons.${row.reason}`));
      if (row.escalated) details.push(k('verification.escalated'));
    }
    if ('changedBlocks' in row && row.changedBlocks !== null) details.push(tr('changedBlocks', { count: row.changedBlocks }));
    return (
      <li key={entry.key} className="first:rounded-t-card last:rounded-b-card hover:bg-card-soft focus-within:bg-card-soft">
        <section data-group={group}>
          <div data-task={entry.number ?? undefined} data-block-task={'blockId' in row ? row.blockId : undefined} data-locale={row.locale}
            data-priority={priority} data-due={due}
            className="grid min-w-0 items-center gap-x-4 gap-y-2 px-4 py-3 @lg:grid-cols-[minmax(0,1fr)_auto] @3xl:grid-cols-[minmax(0,1fr)_auto_auto]">
            <div className="flex min-w-0 flex-col items-start gap-1 @lg:col-span-2 @3xl:col-span-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-secondary-foreground">
                <span className={cn('inline-flex items-center gap-1 font-medium', group === 'translations' && 'text-label-purple-fg', group === 'returned' && 'text-label-orange-fg')}>
                  <Icon aria-hidden className="size-4 shrink-0" />{desk(`kind.${group}`)}
                </span>
                {'number' in row && <span className="tabular-nums">{t('kb.number', { number: row.number })}</span>}
                {'kind' in row ? (
                  <StatusLabel tone={row.kind === 'missing' ? 'purple' : row.kind === 'machine' ? 'blue' : 'orange'}>{tr(`kinds.${row.kind}`)}</StatusLabel>
                ) : (
                  <StatusLabel tone={'state' in row ? STATE_TONE[row.state] : 'blue'}>{f(`states.${'state' in row ? row.state : 'in_review'}`)}</StatusLabel>
                )}
              </div>
              <Link id={`task-${entry.key}`} href={href} className="max-w-full rounded-control font-semibold wrap-anywhere text-foreground underline-offset-2 hover:text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">{title}</Link>
              <p className="text-caption wrap-anywhere text-secondary-foreground">
                {details.join(' · ')}
                {since && <> · <time dateTime={since.toISOString()} title={d.dateTime(since)}>{d.relative(since)}</time></>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption @3xl:w-40 @3xl:flex-col @3xl:items-start">
              <span className={cn('inline-flex items-center gap-1 font-semibold', priority === 'urgent' ? 'text-destructive-on-bg' : priority === 'high' ? 'text-label-orange-fg' : 'text-secondary-foreground')}>
                <Flag className="size-3.5" aria-hidden /><span className="sr-only">{desk('priority')} </span>{desk(`rank.${priority}`)}
              </span>
              {date ? (
                <time dateTime={date} className={cn('inline-flex flex-wrap items-center gap-1 tabular-nums', due === 'overdue' ? 'font-semibold text-destructive-on-bg' : due === 'today' ? 'font-semibold text-label-orange-fg' : 'text-secondary-foreground')}>
                  {due !== 'upcoming' && desk(`due.${due}`)} {d.date(date + 'T12:00:00Z', 'UTC')}
                </time>
              ) : <span className="text-secondary-foreground">{desk('due.none')}</span>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 @3xl:w-36 @3xl:flex-col">
              {'reason' in row ? (
                <>
                  <Link className={link} href={href}>{desk('action.open')}<ArrowRight aria-hidden className="size-4" /></Link>
                  <form action={confirmVerifiedAction}>
                    <input type="hidden" name="number" value={row.number} />
                    <input type="hidden" name="filters" value={params} />
                    <SubmitButton variant="secondary" size="small" aria-describedby={`task-${entry.key}`}>
                      <Check aria-hidden className="size-4 text-label-green-fg" />{k('verification.confirm')}
                    </SubmitButton>
                  </form>
                </>
              ) : (
                <Link className={cn(link, 'gap-1.5')} href={href} aria-describedby={`task-${entry.key}`}>
                  {desk(`action.${action}`)}<ArrowRight className="size-4" aria-hidden />
                </Link>
              )}
            </div>
          </div>
        </section>
      </li>
    );
  }

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'tasks', spaces)}>
        <div className="@container flex min-w-0 flex-col gap-3" data-testid="kb-tasks">
          {query.done === 'verified' && <Alert tone="success">{k('verification.done')}</Alert>}
          {(query.error === 'forbidden' || query.error === 'not_found' || query.error === 'invalid_input') && <Alert tone="danger">{k(`verification.errors.${query.error}`)}</Alert>}
          <Card className="min-w-0 px-3 pt-3 pb-2 tablet:px-4">
            <TaskFilters filters={filters} counts={counts} />
          </Card>
          {limited && <Alert live={false}>{desk('limit', { count: TASKS_GROUP_LIMIT })}</Alert>}
          <Card className="min-w-0">
            {entries.length > 0 ? (
              <ul aria-label={k('title')} className="divide-y divide-border">{entries.map(taskLine)}</ul>
            ) : filtered ? (
              <EmptyState kind="no-results" title={query.done === 'verified' ? desk('finished') : desk('noResults')} text={query.done === 'verified' ? desk('otherTasks') : desk('tryAgain')} reset={{ href: '/agent/kb/tasks', label: desk('reset') }} />
            ) : (
              <EmptyState title={desk('empty')} text={k('intro')} action={<Link className={buttonVariants({ variant: 'secondary' })} href="/agent/kb">{desk('allArticles')}</Link>} />
            )}
          </Card>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {comments.length > 0 && (
              <section data-group="comments" className="flex items-center gap-2 text-sm">
                <Link href="/agent/kb/comments" className={link}>{c('tasks.open')}</Link>
                <span className="tabular-nums">{comments.length}</span>
              </section>
            )}
            {attention !== null && (
              <section data-group="attention" className="flex items-center gap-2 text-sm">
                <Link href="/agent/kb/attention?mine=1" className={link}>{k('attention.title')}</Link>
                <span className="tabular-nums">{Math.min(attention, ATTENTION_LIST_MAX)}{attention > ATTENTION_LIST_MAX && '+'}</span>
              </section>
            )}
            <Link href="/agent/kb/translations" className={link}>{tr('openLists')}</Link>
          </div>
          <details className="group text-sm text-secondary-foreground">
            <summary className="inline-flex min-h-control-small cursor-pointer items-center gap-1 font-medium hover:underline">
              {desk('rule')}<ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
            </summary>
            <p className="max-w-prose py-2">{desk('help')}</p>
          </details>
        </div>
      </SectionNav>
    </>
  );
}
