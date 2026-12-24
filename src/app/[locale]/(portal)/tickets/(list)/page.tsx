import { MessageCircleReply, Plus, RotateCcw, Search as SearchIcon, SlidersHorizontal, X } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { isHdtError, listTickets, TICKET_STATUSES, TICKET_TYPES, turnOf } from '@/modules/hdt/api';
import { Segmented } from '@/ui/components/Segmented';
import { requireClientActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { FiltersToggle } from '../FiltersToggle';
import { TicketList } from '../TicketList';
import { Select } from '@/ui/components/select';
import { PageTitle } from '@/ui/components/typography';
import { Pagination } from '@/ui/components/Pagination';

export const generateMetadata = localizedTitle('client.nav.tickets');

// Список обращений клиента (FR-TK-06): организации или мои, статус, тип, поиск по номеру и тексту, по 20 на страницу.
// Фильтры обычной формой GET: работают без скриптов, адрес со списком можно сохранить.

type Search = { scope?: string; status?: string; type?: string; q?: string; cursor?: string };

export default async function ClientTicketsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const client = await requireClientActor();
  const t = await getTranslations('client');
  const c = await getTranslations('common');
  const d = await getClientDates();
  const search = await searchParams;
  const filters = { scope: search.scope === 'mine' ? 'mine' : 'org', status: search.status, type: search.type, q: search.q, cursor: search.cursor };
  let page: Awaited<ReturnType<typeof listTickets>> = { items: [], nextCursor: null, searchTooShort: false, searchLimited: false };
  try {
    page = await listTickets(client, filters);
  } catch (error) {
    // Испорченный адрес (чужой статус, курсор): пустой список, как при отсутствии совпадений.
    if (!isHdtError(error)) throw error;
  }
  const filtered = Boolean(search.status || search.type || search.q || search.scope === 'mine');
  const clientTurn = search.status === 'client_turn';
  const href = (changes: Search) => {
    const params = new URLSearchParams();
    const next = { ...filters, cursor: undefined, ...changes };
    for (const key of ['scope', 'status', 'type', 'q', 'cursor'] as const) {
      const value = next[key];
      if (value && (key !== 'scope' || value === 'mine')) params.set(key, value);
    }
    return params.size ? '/tickets?' + params.toString() : '/tickets';
  };

  return (
    // Список на всю сетку кабинета (решение 0302): строкам и фильтрам нужна ширина, а не ширина чтения.
    <div data-wide className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('nav.tickets')}</PageTitle>
        <Button asChild className="max-tablet:px-3">
          <Link href="/tickets/new"><Plus aria-hidden className="hidden size-5 tablet:block" />{t('tickets.list.new')}</Link>
        </Button>
      </div>
      <Card className="min-w-0">
        {(filtered || page.items.length > 0) && (
          <div className="flex flex-col gap-2 border-b border-border p-3 tablet:gap-3 tablet:p-4">
            <div className="flex flex-wrap items-center gap-2 tablet:gap-3">
              <Segmented
                soft
                label={t('tickets.list.scope')}
                items={(['mine', 'org'] as const).map((scope) => ({
                  key: scope,
                  href: href({ scope }),
                  label: t(`tickets.list.scopes.${scope}`),
                  active: filters.scope === scope,
                }))}
              />
              <Link
                href={href({ status: clientTurn ? undefined : 'client_turn' })}
                prefetch={false}
                aria-current={clientTurn ? 'true' : undefined}
                className="inline-flex min-h-control items-center gap-1.5 rounded-control px-2 text-sm font-semibold text-secondary-foreground hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring aria-current:bg-selected aria-current:text-selected-foreground aria-current:shadow-primary-ring tablet:px-3"
              >
                <MessageCircleReply className="size-4 shrink-0" aria-hidden />
                {t('tickets.list.turn.client')}
                {clientTurn && <X className="size-4" aria-hidden />}
              </Link>
              {filtered && page.items.length > 0 && (
                <Link href="/tickets" className="ms-auto inline-flex min-h-control items-center gap-1.5 rounded-control text-sm font-medium text-link underline-offset-2 hover:underline">
                  <RotateCcw className="size-4" aria-hidden />
                  {t('tickets.list.reset')}
                </Link>
              )}
            </div>
            {/* Статус и тип применяет та же кнопка поиска. Новые условия сбрасывают курсор.
                Ключ обновляет поля при переходе по быстрым ссылкам и при возврате назад. */}
            <form
              key={href({})}
              method="get"
              data-testid="ticket-filters"
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 tablet:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto] laptop:gap-3"
            >
              <input type="hidden" name="scope" value={filters.scope} />
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="filter-q" className="text-secondary-foreground">{t('tickets.list.search')}</Label>
                <div className="relative">
                  <SearchIcon aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="filter-q" className="ps-9" name="q" type="search" placeholder={t('tickets.list.placeholder')} maxLength={100} defaultValue={search.q ?? ''} />
                </div>
              </div>
              <FiltersToggle id="filters-open" controls="ticket-filters-more" defaultOpen={Boolean(search.status || search.type)} />
              <label
                htmlFor="filters-open"
                className="inline-flex min-h-control cursor-pointer items-center justify-center gap-1.5 rounded-control px-2 text-sm font-semibold text-secondary-foreground shadow-hairline peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring tablet:hidden"
              >
                <SlidersHorizontal className="size-4" aria-hidden />
                {t('tickets.list.filters')}
              </label>
              <div id="ticket-filters-more" className="col-span-2 hidden grid-cols-1 gap-2 peer-checked:grid tablet:contents tablet:peer-checked:contents">
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="filter-status" className="text-secondary-foreground">{t('tickets.list.status')}</Label>
                  <Select id="filter-status" name="status" defaultValue={search.status ?? ''}>
                    <option value="">{t('tickets.list.all')}</option>
                    <option value="client_turn">{t('tickets.list.turn.client')}</option>
                    {TICKET_STATUSES.map((value) => (
                      <option key={value} value={value}>{t(`tickets.statuses.${value}`)}</option>
                    ))}
                  </Select>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="filter-type" className="text-secondary-foreground">{t('tickets.list.type')}</Label>
                  <Select id="filter-type" name="type" defaultValue={search.type ?? ''}>
                    <option value="">{t('tickets.list.all')}</option>
                    {TICKET_TYPES.map((value) => (
                      <option key={value} value={value}>{t(`tickets.types.${value}`)}</option>
                    ))}
                  </Select>
                </div>
              </div>
              <Button type="submit" variant="secondary" className="col-span-2 h-field tablet:col-span-1">
                {t('tickets.list.find')}
              </Button>
            </form>
          </div>
        )}
        {page.searchBasic && <p className="text-sm text-muted-foreground" role="status">{c('searchBasicClient')}</p>}
        {page.items.length === 0 ? (
          filtered ? (
            // Путь назад из пустого результата (UX6, К6): сброс всех условий одной ссылкой. Общий EmptyState, как у
            // сотрудника (план HDT1, И8).
            <EmptyState
              kind="no-results"
              size="compact"
              className="items-center px-4 py-8 text-center"
              text={t(page.searchLimited ? 'tickets.list.limited' : page.searchTooShort ? 'tickets.list.tooShort' : 'tickets.list.nothing')}
              reset={{ href: '/tickets', label: t('tickets.list.reset') }}
            />
          ) : (
            <EmptyState withTez title={t('tickets.emptyTitle')} text={t('tickets.emptyText')} />
          )
        ) : (
          <TicketList
            columns={{
              number: t('tickets.list.columns.number'),
              title: t('tickets.list.columns.title'),
              status: t('tickets.list.status'),
              turn: t('tickets.list.columns.turn'),
              when: t('tickets.list.columns.when'),
            }}
            items={page.items.map((item) => {
              const turn = turnOf(item.status);
              return {
                number: item.number,
                title: item.title,
                status: item.status,
                statusLabel: t(`tickets.statuses.${item.status}`),
                when: d.relative(item.modifiedOn),
                privateLabel: item.visibility === 'private' ? t('tickets.list.private') : null,
                typeLabel: t(`tickets.types.${item.type}`),
                // У закрытого хода нет: колонка пустая, статус уже говорит "Закрыто".
                turn: turn === 'none' ? undefined : {
                  label: t(`tickets.list.turn.${turn}`),
                  mine: turn === 'client',
                  action: turn === 'client' ? t(item.status === 'resolved' ? 'tickets.list.review' : 'tickets.list.reply') : undefined,
                },
              };
            })}
          />
        )}
      </Card>
      <Pagination
        label={c('pagination.label')}
        labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
        firstHref={search.cursor ? href({}) : undefined}
        nextHref={page.nextCursor ? href({ cursor: page.nextCursor }) : undefined}
      />
    </div>
  );
}
