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

/** Адрес переключателя "Мои" и "Организации": прочие условия сохраняются, курсор листания сбрасывается. */
function scopeQuery(search: Search, scope: 'mine' | 'org'): string {
  const query = new URLSearchParams();
  for (const key of ['q', 'status', 'type'] as const) if (search[key]) query.set(key, search[key]);
  if (scope === 'mine') query.set('scope', 'mine');
  return query.toString();
}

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
  // Листание общим Pagination по курсору (HDT2, И21; решение 0298): "Далее" и "В начало" с теми же условиями.
  const kept = Object.fromEntries(Object.entries({ ...filters, cursor: undefined }).filter((entry): entry is [string, string] => Boolean(entry[1])));
  const listHref = (cursor?: string) => {
    const query = new URLSearchParams(cursor ? { ...kept, cursor } : kept).toString();
    return query ? `/tickets?${query}` : '/tickets';
  };

  return (
    // Список на всю сетку кабинета (решение 0302): строкам и фильтрам нужна ширина, а не ширина чтения.
    <div data-wide className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('nav.tickets')}</PageTitle>
        <Button asChild>
          <Link href="/tickets/new">{t('tickets.list.new')}</Link>
        </Button>
      </div>
      {/* Без обращений фильтровать нечего: форма появляется с первым обращением или при заданном фильтре. На телефоне
          виден только поиск, остальные фильтры раскрывает "Фильтры" (проверка интерфейса, U15). Раскрытие сделано
          флажком и CSS: форма по-прежнему работает без скриптов. */}
      {/* "Мои" и "Организации" переключателем над фильтрами (холст, метка О1; план U2, шаг U2-5з): прочие условия
          сохраняются, листание начинается сначала. */}
      {(filtered || page.items.length > 0) && (
        <Segmented
          label={t('tickets.list.scope')}
          className="self-start"
          items={(['mine', 'org'] as const).map((scope) => ({
            key: scope,
            href: `/tickets?${scopeQuery(search, scope)}`,
            label: t(`tickets.list.scopes.${scope}`),
            active: filters.scope === scope,
          }))}
        />
      )}
      {(filtered || page.items.length > 0) && (
        <form method="get" className="flex flex-col gap-3 tablet:grid tablet:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] tablet:items-end" data-testid="ticket-filters">
          {/* "Чьи обращения" выбирает переключатель над формой: форма сохраняет выбор при поиске и фильтрах. */}
          <input type="hidden" name="scope" value={filters.scope} />
          {/* Поиск первым и в разметке, и на экране: порядок Tab совпадает с видимым (второй проход, F12). */}
          <div className="flex flex-col gap-1">
            <Label htmlFor="filter-q">{t('tickets.list.search')}</Label>
            <div className="flex gap-2">
              <Input id="filter-q" name="q" type="search" maxLength={100} defaultValue={search.q ?? ''} />
              <Button type="submit" variant="secondary">
                {t('tickets.list.find')}
              </Button>
            </div>
          </div>
          <FiltersToggle id="filters-open" controls="ticket-filters-more" defaultOpen={Boolean(search.status || search.type)} />
          <label
            htmlFor="filters-open"
            className="inline-flex min-h-11 cursor-pointer items-center self-start font-medium text-link underline underline-offset-2 peer-focus-visible:ring-2 peer-focus-visible:ring-ring tablet:hidden"
          >
            {t('tickets.list.filters')}
          </label>
          <div id="ticket-filters-more" className="hidden flex-col gap-3 peer-checked:flex tablet:contents">
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-status">{t('tickets.list.status')}</Label>
              <Select id="filter-status" name="status" defaultValue={search.status ?? ''}>
                <option value="">{t('tickets.list.all')}</option>
                {TICKET_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`tickets.statuses.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-type">{t('tickets.list.type')}</Label>
              <Select id="filter-type" name="type" defaultValue={search.type ?? ''}>
                <option value="">{t('tickets.list.all')}</option>
                {TICKET_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {t(`tickets.types.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </form>
      )}
      <Card>
        {page.items.length === 0 ? (
          filtered ? (
            // Путь назад из пустого результата (UX6, К6): сброс всех условий одной ссылкой. Общий EmptyState, как у
            // сотрудника (план HDT1, И8).
            <EmptyState
              kind="no-results"
              size="compact"
              className="p-4"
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
                turn: turn === 'none' ? undefined : { label: t(`tickets.list.turn.${turn}`), mine: turn === 'client' },
              };
            })}
          />
        )}
      </Card>
      <Pagination
        label={c('pagination.label')}
        labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
        firstHref={search.cursor ? listHref() : undefined}
        nextHref={page.nextCursor ? listHref(page.nextCursor) : undefined}
      />
    </div>
  );
}
