import { localizedTitle } from '@/i18n/page-metadata';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import { ideaOfMonth, listIdeas, type BoardCard } from '@/modules/hdi/api/board';
import { BOARD_QUERY_MAX, BOARD_TABS, type BoardTab, cycleCountdown, cycleMonth, ideaRef } from '@/modules/hdi/api/constants';
import { isHdiError } from '@/modules/hdi/api/errors';
import { voteMode } from '@/modules/hdi/api/settings';
import { listActiveModules } from '@/modules/hdr/api';
import { requireClientActor } from '@/modules/hdu/api';
import { firstParam } from '@/lib/search-params';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { buttonVariants } from '@/ui/components/button-variants';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { PageTitle, SectionLabel } from '@/ui/components/typography';
import { IDEA_STATUS_TONE } from '../../idea-status';
import { VoteButton } from './VoteButton';

export const generateMetadata = localizedTitle('client.ideas.board.title');

// Доска идей (ТЗ 8.3 "Биржа идей", FR-IDEA-14; план M7, задача 5, решение 22): вкладки "Популярные", "Новые",
// "В работе", "Выпущенные" и "Мои" (свои идеи всех статусов, HDI1, Б1), фильтр модуля и поиск обычной формой GET
// (работают без скриптов), строка обратного отсчёта до отбора месяца, карточки со счётчиком, статусом и отметкой
// "Вы проголосовали", следующая страница по ключу. HDI1, часть Д: на телефоне первым экраном идут идеи, а не фильтры:
// вкладки одной строкой с прокруткой вбок, поиск и кнопка "Фильтр" одной строкой (модуль раскрывается без скрипта),
// строка отбора одной ссылкой, "Идея месяца" карточкой над списком популярных. Скрипт на странице только у кнопки голоса.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Search = { tab?: string; module?: string; q?: string; after?: string };

export default async function ClientIdeasPage({ searchParams }: { searchParams: Promise<Search> }) {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('client.ideas');
  const d = await getClientDates();
  const search = await searchParams;
  const tab: BoardTab = (BOARD_TABS as readonly string[]).includes(firstParam(search.tab) ?? '') ? (firstParam(search.tab) as BoardTab) : 'popular';
  const moduleId = UUID.test(firstParam(search.module) ?? '') ? firstParam(search.module) : undefined;
  const q = (firstParam(search.q) ?? '').trim().slice(0, BOARD_QUERY_MAX);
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
  const query = (extra: Record<string, string>) => `?${new URLSearchParams({ ...(tab !== 'popular' ? { tab } : {}), ...(moduleId ? { module: moduleId } : {}), ...(q ? { q } : {}), ...extra })}`;
  const countLabel = t.raw(perOrg ? 'board.orgVotes' : 'board.votes') as string;
  const voteLabels = { vote: t('similar.vote'), voted: t('similar.voted'), count: countLabel, error: t('similar.error') };
  const mine = tab === 'mine';
  const emptyKey = q || moduleId ? 'notFound' : mine ? 'mine' : 'empty';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('board.title')}</PageTitle>
        <Button asChild>
          <Link href="/ideas/new">
            <Plus className="size-4 shrink-0" aria-hidden />
            {t('board.new')}
          </Link>
        </Button>
      </div>
      <nav aria-label={t('board.tabsLabel')} className="flex gap-2 overflow-x-auto pb-1 tablet:flex-wrap" data-testid="ideas-tabs">
        {BOARD_TABS.map((value) => (
          <Link
            key={value}
            href={`/ideas${value === 'popular' ? '' : `?tab=${value}`}`}
            aria-current={value === tab ? 'page' : undefined}
            className={`inline-flex min-h-control shrink-0 items-center rounded-chip border px-4 text-sm font-medium ${value === tab ? 'border-primary bg-selected text-selected-foreground' : 'border-border bg-card text-foreground hover:bg-card-soft'}`}
          >
            {t(`board.tabs.${value}`)}
          </Link>
        ))}
      </nav>
      <form method="get" className="flex flex-col gap-2" role="search" aria-label={t('board.search')}>
        {tab !== 'popular' && <input type="hidden" name="tab" value={tab} />}
        <Label htmlFor="ideas-q" className="sr-only">
          {t('board.search')}
        </Label>
        <div className="flex gap-2">
          <Input id="ideas-q" name="q" type="search" maxLength={BOARD_QUERY_MAX} defaultValue={q} placeholder={t('board.search')} className="min-w-0 flex-1" />
          <Button type="submit" variant="secondary">
            {t('board.find')}
          </Button>
        </div>
        <details className="group" open={Boolean(moduleId)} data-testid="ideas-filter">
          <summary className={cn(buttonVariants({ variant: 'ghost', size: 'small' }), 'cursor-pointer list-none self-start')}>
            <SlidersHorizontal className="size-4 shrink-0" aria-hidden />
            {moduleId && moduleName.has(moduleId) ? t('board.filterActive', { module: moduleName.get(moduleId) ?? '' }) : t('board.filter')}
          </summary>
          <div className="mt-2 flex flex-col gap-2 tablet:flex-row tablet:items-end">
            <div className="flex flex-col gap-1 tablet:min-w-64">
              <Label htmlFor="ideas-module">{t('board.module')}</Label>
              <Select id="ideas-module" name="module" defaultValue={moduleId ?? ''}>
                <option value="">{t('board.moduleAll')}</option>
                {modules.map((m) => (
                  <option key={m.moduleId} value={m.moduleId}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="secondary" className="self-start tablet:self-end">
              {t('board.apply')}
            </Button>
          </div>
        </details>
      </form>
      {!mine && (
        <Link
          href="/ideas/cycles"
          className="flex min-h-11 items-center justify-between gap-2 rounded-card border border-border bg-card-soft px-4 py-2 text-sm hover:bg-card"
          data-testid="cycle-countdown"
        >
          <span>{t('board.countdown', { month: d.month(countdown.month), days: countdown.daysLeft })}</span>
          <span className="shrink-0 text-link underline underline-offset-2">{t('cycles.link')}</span>
        </Link>
      )}
      {month && (
        <section aria-labelledby="board-idea-of-month" className="flex flex-col gap-1 rounded-card border border-primary bg-selected p-4" data-testid="idea-of-month">
          <SectionLabel id="board-idea-of-month">{t('month.title')}</SectionLabel>
          <Link href={`/ideas/${month.card.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
            {month.card.title}
          </Link>
          <p className="text-sm text-secondary-foreground tabular-nums">
            {countLabel.replace('{count}', String(month.card.score))} · {ideaRef(month.card.number)} · {t('board.selectedIn', { month: d.month(cycleMonth(month.cycle)) })}
          </p>
        </section>
      )}
      {limited && <Alert tone="danger">{t('errors.rate_limited')}</Alert>}
      {page.items.length === 0 ? (
        <Card>
          <EmptyState
            title={emptyKey === 'notFound' ? t('board.notFound') : emptyKey === 'mine' ? t('board.mineEmpty') : t('emptyTitle')}
            text={emptyKey === 'notFound' ? t('board.notFoundText') : emptyKey === 'mine' ? t('board.mineEmptyText') : t('emptyText')}
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="ideas-board">
          {page.items.map((item) => (
            <li key={item.number} data-idea={item.number} className="flex gap-3 rounded-card border border-border bg-card p-3">
              <VoteButton number={item.number} voted={item.voted} count={item.score} perOrg={perOrg} disabled={item.status !== 'open' && item.status !== 'shortlisted'} labels={voteLabels} />
              <div className="flex min-w-0 flex-col gap-1">
                <Link href={`/ideas/${item.number}`} className="inline-flex min-h-11 items-center break-words font-semibold text-link underline-offset-2 hover:underline">
                  {item.title}
                </Link>
                <p className="text-sm text-secondary-foreground">
                  {ideaRef(item.number)}
                  {item.moduleId && moduleName.has(item.moduleId) ? ` · ${moduleName.get(item.moduleId)}` : ''}
                  {` · ${t('board.comments', { count: item.commentCount })}`}
                  {item.isMachine ? ` · ${t('machine')}` : ''}
                </p>
                <span className="flex flex-wrap gap-1">
                  <StatusLabel tone={IDEA_STATUS_TONE[item.status]}>
                    {item.status === 'selected' && item.selectedCycle
                      ? t('board.selectedIn', { month: d.month(cycleMonth(item.selectedCycle)) })
                      : item.status === 'released' && item.releasedIn
                        ? t('board.releasedIn', { version: item.releasedIn })
                        : t(`statuses.${item.status}`)}
                  </StatusLabel>
                  {item.voted && <StatusLabel tone="green">{t('similar.voted')}</StatusLabel>}
                </span>
                {item.mergedInto && (
                  <p className="text-sm text-secondary-foreground">{t('page.merged', { ref: ideaRef(item.mergedInto) })}</p>
                )}
                {item.declineReason && <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-secondary-foreground">{t('page.declineReason', { reason: item.declineReason })}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {page.next !== null && (
        <Link href={`/ideas${query({ after: String(page.next) })}`} className="inline-flex min-h-11 items-center self-center text-link underline-offset-2 hover:underline">
          {t('board.more')}
        </Link>
      )}
    </>
  );
}
