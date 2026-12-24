import { localizedTitle } from '@/i18n/page-metadata';
import { ArrowRight, Lightbulb, MessageSquare, Plus, Search as SearchIcon, Trophy, Vote, X } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import { ideaOfMonth, listIdeas, type BoardCard } from '@/modules/hdi/api/board';
import { BOARD_QUERY_MAX, BOARD_TABS, cycleCountdown, cycleMonth, ideaRef } from '@/modules/hdi/api/constants';
import { isHdiError } from '@/modules/hdi/api/errors';
import { voteMode } from '@/modules/hdi/api/settings';
import { listActiveModules } from '@/modules/hdr/api';
import { requireClientActor } from '@/modules/hdu/api';
import { firstParam } from '@/lib/search-params';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { IDEA_STATUS_TONE } from '../../idea-status';
import { boardFilters, boardQuery, type BoardSearch } from './board-path';
import { VoteButton } from './VoteButton';

export const generateMetadata = localizedTitle('client.ideas.board.title');

// Фильтры доски работают без JavaScript. При смене вкладки сбрасываем только страницу выдачи.
export default async function ClientIdeasPage({ searchParams }: { searchParams: Promise<BoardSearch & { after?: string }> }) {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('client.ideas');
  const d = await getClientDates();
  const search = await searchParams;
  const { tab, q, moduleId } = boardFilters(search);
  const after = Number(firstParam(search.after));
  let page: { items: BoardCard[]; next: number | null } = { items: [], next: null };
  let limited = false;
  try {
    page = await listIdeas(client, { tab, locale, ...(moduleId ? { moduleId } : {}), ...(q ? { q } : {}), ...(Number.isSafeInteger(after) && after > 0 ? { after } : {}) });
  } catch (error) {
    if (!isHdiError(error)) throw error;
    limited = error.code === 'rate_limited';
  }
  const [modules, perOrg, month] = await Promise.all([
    listActiveModules(client.actor, locale),
    voteMode().then((mode) => mode === 'per_org'),
    tab === 'popular' && !q && !moduleId ? ideaOfMonth(client, { locale }) : Promise.resolve(null),
  ]);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const countdown = cycleCountdown(new Date());
  const filters = { tab, moduleId, q };
  const reset = '/ideas' + boardQuery({ tab, moduleId: undefined, q: '' });
  const create = '/ideas/new' + boardQuery({ ...filters, tab: 'popular' });
  const detail = boardQuery(filters, after, true);
  const countLabel = t.raw(perOrg ? 'board.orgVotes' : 'board.votes') as string;
  const voteLabels = {
    vote: t('similar.vote'), count: countLabel, error: t('similar.error'),
    active: t('board.active'), withdraw: t('board.withdraw'), closed: t('board.closed'),
  };
  const mine = tab === 'mine';
  const filtered = Boolean(q || moduleId);

  return (
    <div data-wide className="grid grid-cols-1 items-start gap-5 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)] laptop:gap-x-6">
      <div className="flex flex-wrap items-center justify-between gap-3 laptop:col-span-2">
        <div className="flex items-center gap-3">
          <span className="inline-flex size-section-head-icon shrink-0 items-center justify-center rounded-card bg-selected text-link">
            <Lightbulb className="size-6" aria-hidden />
          </span>
          <PageTitle>{t('board.title')}</PageTitle>
        </div>
        <Button asChild>
          <Link href="/ideas/new">
            <Plus className="size-5 shrink-0" aria-hidden />
            {t('board.new')}
          </Link>
        </Button>
      </div>
      <Card className="min-w-0">
        <nav aria-label={t('board.tabsLabel')} className="flex flex-wrap gap-x-1 border-b border-border px-2 tablet:px-4" data-testid="ideas-tabs">
          {BOARD_TABS.map((value) => (
            <Link
              key={value}
              href={'/ideas' + boardQuery({ ...filters, tab: value })}
              aria-current={value === tab ? 'page' : undefined}
              className={cn('inline-flex min-h-control items-center border-b-2 px-2 text-sm font-medium tablet:min-h-12 tablet:px-3',
                value === tab ? 'border-primary text-link' : 'border-transparent text-secondary-foreground hover:bg-card-soft hover:text-link')}
            >
              {t(`board.tabs.${value}`)}
            </Link>
          ))}
        </nav>
        <form key={boardQuery(filters)} method="get" className="flex flex-wrap items-center gap-2 border-b border-border p-4 tablet:p-5" role="search" aria-label={t('board.search')}>
          {tab !== 'popular' && <input type="hidden" name="tab" value={tab} />}
          <div className="relative w-full min-w-0 tablet:flex-1">
            <Label htmlFor="ideas-q" className="sr-only">{t('board.search')}</Label>
            <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="ideas-q" name="q" type="search" maxLength={BOARD_QUERY_MAX} defaultValue={q} placeholder={t('board.search')} className="ps-10" />
          </div>
          <div data-testid="ideas-filter" className="min-w-0 flex-1 tablet:w-48 tablet:flex-none">
            <Label htmlFor="ideas-module" className="sr-only">{t('board.module')}</Label>
            <Select id="ideas-module" name="module" defaultValue={moduleId ?? ''}>
              <option value="">{t('board.moduleAll')}</option>
              {modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}
            </Select>
          </div>
          <Button type="submit" variant="secondary">{t('board.find')}</Button>
          {filtered && (
            <Link href={reset} className="inline-flex min-h-control items-center gap-1 text-sm text-link hover:underline" title={t('board.reset')}>
              <X className="size-4" aria-hidden />{t('board.reset')}
            </Link>
          )}
        </form>
        {limited ? (
          <Alert tone="danger" className="m-4">{t('errors.rate_limited')}</Alert>
        ) : page.items.length === 0 ? (
          <div data-testid="ideas-empty">
            <EmptyState
              title={filtered ? t('board.notFound') : mine ? t('board.mineEmpty') : t('emptyTitle')}
              text={filtered ? t('board.notFoundText') : mine ? t('board.mineEmptyText') : t('emptyText')}
              action={<Button asChild variant="secondary"><Link href={create}>{t('board.new')}</Link></Button>}
            />
          </div>
        ) : (
          <ul className="divide-y divide-border" data-testid="ideas-board">
            {page.items.map((item) => (
              <li key={item.number} data-idea={item.number} className="client-list-row flex items-start gap-3 px-3 py-4 tablet:gap-4 tablet:p-5">
                <VoteButton number={item.number} voted={item.voted} count={item.score} perOrg={perOrg} disabled={item.status !== 'open' && item.status !== 'shortlisted' && !(mine && item.status === 'pending_review')} labels={voteLabels} />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex flex-col items-start gap-2 tablet:flex-row tablet:justify-between tablet:gap-4">
                    <Link prefetch={false} href={`/ideas/${item.number}${detail}`} className="min-w-0 break-words font-semibold leading-snug text-foreground underline-offset-2 hover:text-link hover:underline">
                      {item.title}
                    </Link>
                    <StatusLabel tone={IDEA_STATUS_TONE[item.status]} className="max-w-full whitespace-normal break-words">
                      {item.status === 'selected' && item.selectedCycle
                        ? t('board.selectedIn', { month: d.month(cycleMonth(item.selectedCycle)) })
                        : item.status === 'released' && item.releasedIn
                          ? t('board.releasedIn', { version: item.releasedIn })
                          : t(`statuses.${item.status}`)}
                    </StatusLabel>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
                    <span className="tabular-nums">{ideaRef(item.number)}</span>
                    {item.moduleId && moduleName.has(item.moduleId) && <span className="break-words">{moduleName.get(item.moduleId)}</span>}
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="size-4 shrink-0" aria-hidden />{t('board.comments', { count: item.commentCount })}
                    </span>
                    {item.isMachine && <span>{t('machine')}</span>}
                  </div>
                  {item.mergedInto && <Link className="text-sm text-link hover:underline" href={`/ideas/${item.mergedInto}${detail}`}>{t('page.openTarget', { ref: ideaRef(item.mergedInto) })}</Link>}
                  {item.declineReason && <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-secondary-foreground">{t('page.declineReason', { reason: item.declineReason })}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(page.next !== null || after > 0) && (
          <div className="flex flex-wrap justify-center gap-4 border-t border-border px-4 py-2 text-sm text-link">
            {after > 0 && <Link href={'/ideas' + boardQuery(filters)} className="inline-flex min-h-control items-center hover:underline">{t('board.first')}</Link>}
            {page.next !== null && <Link href={'/ideas' + boardQuery(filters, page.next)} className="inline-flex min-h-control items-center gap-1 hover:underline">{t('board.more')}<ArrowRight className="size-4" aria-hidden /></Link>}
          </div>
        )}
      </Card>
      <aside className="flex min-w-0 flex-col gap-4">
        {month && (
          <section aria-labelledby="board-idea-of-month" className="flex flex-col gap-2 rounded-card bg-selected p-5 text-selected-foreground" data-testid="idea-of-month">
            <SectionLabel id="board-idea-of-month">{t('month.title')}</SectionLabel>
            <Link href={`/ideas/${month.card.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
              {month.card.title}
            </Link>
            <p className="text-sm tabular-nums">{countLabel.replace('{count}', String(month.card.score))} · {ideaRef(month.card.number)} · {t('board.selectedIn', { month: d.month(cycleMonth(month.cycle)) })}</p>
          </section>
        )}
        <Card className="flex flex-col gap-3 p-4 tablet:p-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <Trophy className="size-5 text-link" aria-hidden />{t('cycles.link')}
          </h2>
          <div className="rounded-control bg-selected p-3 text-sm text-selected-foreground" data-testid="cycle-countdown">
            <p className="font-semibold">{t('board.countdown', { month: d.month(countdown.month), days: countdown.daysLeft })}</p>
            <time dateTime={countdown.endsOn.toISOString()}>{t('board.starts', { date: d.dateTime(countdown.endsOn) })}</time>
          </div>
          <p className="text-sm leading-relaxed text-secondary-foreground">{t('board.selection')}</p>
          <Link href="/ideas/cycles" className="inline-flex min-h-control items-center justify-between gap-2 border-t border-border pt-2 text-sm font-medium text-link hover:underline">
            {t('board.archive')}<ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        </Card>
        <Card className="flex flex-col gap-3 p-4 text-sm leading-relaxed text-secondary-foreground tablet:p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Vote className="size-5 text-link" aria-hidden />{t('board.how')}
          </h2>
          <p>{t(perOrg ? 'board.byOrg' : 'board.byUser')}</p>
          <p>{t('board.undo')}</p>
        </Card>
      </aside>
    </div>
  );
}
