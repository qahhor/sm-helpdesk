import { ArrowDownWideNarrow, Columns3, Download, Eye, Inbox, ListStart, Plus, RotateCcw, Search as SearchIcon, X } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { getDates } from '@/i18n/dates';
import { redirect } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import {
  canExportQueue,
  getQueueView,
  QUEUE_HIDEABLE_COLUMNS,
  HDT_ERROR_CODES,
  hasQueueFilters,
  listQueue,
  PRIORITIES,
  QUEUE_SORTS,
  queueHref,
  queueTicketHref,
  triageTicketHref,
  readQueueLocation,
  queueSidebar,
  searchAllHref,
  QUEUE_KEYS,
  QUEUE_PAGE_SIZE,
  queueKeysFor,
  type QueueRow,
  type QueueTarget,
  TICKET_SOURCES,
  TICKET_STATUSES,
  TRANSFER_REASONS,
  canWriteTickets,
} from '@/modules/hdt/api';
import { listTags } from '@/modules/hdr/api';
import { getOrganization, HUMAN_STAFF_ROLES, listAssignableStaff, listStaffDirectory, requireStaffActor, searchOrganizations, type StaffContext } from '@/modules/hdu/api';
import { KeysPending, KeysReady } from '@/ui/agent/KeysPending';
import { TagChip } from '@/ui/agent/TagChip';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { queueColumns, queueSortHeader, queueSummary, SLA_SOON_MINUTES, slaSoon, type QueueColumn } from '@/ui/agent/queue-list';
import { TezTip } from '@/ui/components/TezTip';
import { listFooter } from '@/ui/components/list-footer';
import { listRange } from '@/ui/hotkeys/rows';
import { QueueNavSkeleton, QueuePreviewSkeleton, QueueRowsSkeleton } from '@/ui/agent/WorkspaceSkeletons';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { buttonVariants } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { ListPage } from '@/ui/components/ListPage';
import { QueueFilters, QuickFilters } from './QueueFilters';
import { Pagination } from '@/ui/components/Pagination';
import { Select } from '@/ui/components/select';
import { StatusCounters } from '@/ui/components/StatusCounters';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { ticketStatusTone } from '@/ui/ticket-status';
import { cn } from '@/ui/cn';
import { saveFilterAction, saveQueueViewAction } from './actions';
import { BULK_FORM_ID, BulkBar, SelectAllRows } from './BulkBar';
import { bulkErrorLabels } from './bulk-labels';
import { HDP_ERROR_CODES } from '@/modules/hdp/api';
import { QueueNav } from './QueueNav';
import { WorkButton } from './WorkButton';
import { QueuePreview } from './QueuePreview';
import { DialogList, QueueViewSwitch } from './DialogList';
import { QueueKeys } from './QueueKeys';
import { QueueLive } from '@/ui/realtime/QueueLive';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { priorityText } from '@/ui/ticket-status';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

export const generateMetadata = localizedTitle('agent.queues.title');

// Очереди рабочего места (FR-AG-01, FR-AG-10, FR-AG-14, FR-AG-18, UX-A-08, UX-A-09; экран 8.4 "Очередь").
// Шаблон ListPage по образцу "Список" Smartup Web 3.15 (план U1, решение 6; решение 0303): слева очереди со счётчиками и
// сохранённые списки, над таблицей карточки статусов, поиск и отбор по приоритету, статусу, исполнителю и каналу (в
// адресе страницы, отбирает сервер), таблица с подложкой шапки и сортировкой в заголовке, строка итогов. Предпросмотр
// обращения стоит рядом только когда строка выбрана (стрелки или нажатие на строку на широком экране).
// Загрузка частями (UX7-г, П4; решение 0320): заголовок, колонка очередей, панель отбора и служебное под списком
// видны сразу, строки списка и обращение рядом идут под своими границами Suspense. Ключ границы списка - адрес без
// ?open=: стрелка или нажатие на строку меняют только панель рядом (её граница с ключом по номеру), строки и фокус
// остаются. Клавиши очереди (QueueKeys) вне границ; KeysPending держит отметку готовности, пока строк нет на экране.
// Отбор по организации (план UX8, решение 4): в адресе org; организацию выбирают из найденных по названию или ИНН
// (orgq, поиск организаций модуля hdu). Это отбор внутри видимого сотруднику под RLS, а не чья-то идентичность.

type Search = {
  view?: string;
  queue?: string;
  sort?: string;
  q?: string;
  tag?: string;
  priority?: string;
  status?: string;
  assignee?: string;
  channel?: string;
  org?: string;
  /** Поиск организации для отбора: название или ИНН. В адрес списка не попадает. */
  orgq?: string;
  page?: string;
  after?: string;
  done?: string;
  error?: string;
  open?: string;
  peek?: string;
  from?: string;
};

type Location = ReturnType<typeof readQueueLocation>;
type List = Awaited<ReturnType<typeof listQueue>>;

export default async function QueuesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const params = await searchParams;
  // Очереди по роли (EXT1-5, решение 0348): у продаж начальная очередь "Продажи", чужая очередь в адресе ведёт в неё.
  const keys = queueKeysFor(staff.actor.staffRole);
  const fallback = keys[0] === 'sales' ? 'sales' : 'new';
  const location = readQueueLocation(keys.some((key) => key === params.queue) ? params : { ...params, queue: undefined }, fallback);
  const { queue, sort, q, tag, priority, status, assignee, channel, org, page, after } = location;
  const orgQuery = org ? '' : (params.orgq?.trim().slice(0, 100) ?? '');
  const filtered = hasQueueFilters(location);
  const canWrite = canWriteTickets(staff.actor.staffRole);
  // Карточки статусов только у рабочих очередей: их строки ограничены открытыми обращениями и "Моими". У "Все" число по
  // статусам равно размеру базы, его не считаем (как и счётчик "Все" в колонке очередей, аудит 23.11.2026, P2).
  const withCounts = queue !== 'all';
  // Список читается один раз: обещание ждут граница строк и плашка "показаны не все". Отказ чтения
  // дойдёт до них же (до границы ошибки страницы); пустой catch только отмечает обещание обработанным, пока они не ждут.
  const list = listQueue(staff, { queue, sort, q, tag, priority, status, assignee, channel, org, ...(after ? { after } : { page }) }, { statusCounts: withCounts });
  list.catch(() => undefined);
  // Поиск в рабочей очереди ничего не нашёл: тот же запрос во всех обращениях (FR-AG-10; аудит 06.12.2026, Р-1). Список
  // ждём до начала потока, только когда такой переход возможен: перенаправление до потока остаётся ответом сервера, а не
  // переходом в браузере. С отбором не уводит (searchAllHref, решение 0303).
  const everywhere = page === 1 && !after && !orgQuery ? searchAllHref(location) : null;
  if (everywhere) {
    const found = await list;
    if (found.items.length === 0 && !found.searchTooShort) redirect(`/${await getLocale()}${everywhere}`);
  }
  const [tags, people, orgChosen, orgFound, view] = await Promise.all([
    listTags(staff),
    listStaffDirectory(staff, { writersOnly: true }),
    org ? getOrganization(staff, org) : null,
    orgQuery ? searchOrganizations(staff, { query: orgQuery }) : null,
    getQueueView(staff),
  ]);
  const locale = await getLocale();
  const canExport = canExportQueue(staff);
  const searchedIn = queue === 'all' && q ? QUEUE_KEYS.find((key) => key !== 'all' && key === params.from) : undefined;
  const peek = !location.dialogs && Number.isSafeInteger(Number(params.peek)) && Number(params.peek) > 0 ? Number(params.peek) : null;
  const openNumber = !location.dialogs && Number(params.open) > 0 && Number.isInteger(Number(params.open)) ? Number(params.open) : null;
  const href = (next: QueueTarget) => queueHref(location, next);
  // Ключ границ списка: адрес списка без ?open=, ?done= и ?error=. Смена очереди, отбора, сортировки или страницы
  // показывает заготовку строк, смена обращения рядом и итог действия нет.
  const listKey = href(after ? { after } : { page });
  // Рядом с открытым предпросмотром таблица компактная: номер, тема, приоритет, статус, срок.
  const columns = queueColumns({ canWrite, compact: openNumber !== null, hidden: view.hidden });
  // Подписи колонок: в шапке таблицы и в шапке заготовки строк.
  const header: Record<QueueColumn, string> = {
    select: t('queues.bulk.selectColumn'),
    number: t('queues.columns.number'),
    title: t('queues.columns.titleClient'),
    priority: t('queues.columns.priority'),
    status: t('queues.columns.status'),
    sla: t('queues.columns.sla'),
    assignee: t('queues.columns.assignee'),
  };
  const reset = href({ q: undefined, tag: undefined, priority: undefined, status: undefined, assignee: undefined, channel: undefined, org: undefined, page: 1 });
  const searching = Boolean(filtered || q);

  // Ключ зависит только от условий. Сброс и переход по сохранённому списку обновляют
  // defaultValue, а открытие предпросмотра не стирает незавершённый ввод.
  const field = 'min-w-0 max-w-full tablet:flex-1 tablet:max-laptop:min-w-24';
  // Подпись над выбранным значением помещается в высоту соседних полей.
  const named = 'relative rounded-control [&>label]:absolute [&>label]:start-0 [&>label]:top-0.5 [&>label]:text-xs [&>label]:leading-3 [&>select]:pt-3';
  const select = cn(PILL_SELECT, 'w-full min-w-0 truncate ps-2.5 pe-1');
  const applied = [
    { key: 'q', value: q },
    { key: 'priority', value: priority && priorityText(priority) },
    { key: 'status', value: status && t(`queues.statuses.${status}`) },
    { key: 'assignee', value: assignee && (assignee === 'me' ? t('queues.filters.me') : assignee === 'none' ? t('queues.filters.none') : people.find((p) => p.userId === assignee)?.name ?? t('queues.filters.assignee')) },
    { key: 'channel', value: channel && t(`metrics.sources.names.${channel}`) },
    { key: 'tag', value: tag && (tags.find((item) => item.tagId === tag)?.name ?? t('queues.tag')) },
    { key: 'org', value: org && (orgChosen?.name ?? t('queues.orgNotFound')) },
  ] as const;
  const toolbar = (
    <Card className="min-w-0 px-3 py-2">
      <form
        key={href({ page: 1 }) + ':' + orgQuery}
        id="queue-search"
        method="get"
        role="search"
        aria-label={t('queues.filters.label')}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 tablet:grid-cols-[minmax(0,1fr)_minmax(0,auto)_auto]"
      >
        <input type="hidden" name="queue" value={queue} />
        {location.dialogs && <input type="hidden" name="view" value="dialogs" />}
        <div className="relative min-w-0">
          <label htmlFor="queue-q" className="sr-only">{t('queues.search')}</label>
          <SearchIcon className="pointer-events-none absolute start-3 top-1/2 hidden size-4 -translate-y-1/2 text-muted-foreground tablet:block" aria-hidden />
          <Input id="queue-q" name="q" type="search" defaultValue={q ?? ''} placeholder={t('queues.searchHint')} title={t('queues.searchHint')} className="peer text-ellipsis tablet:ps-9 laptop:max-burger:placeholder:text-xs max-laptop:placeholder:text-transparent" />
          <span aria-hidden className="pointer-events-none absolute inset-x-3 top-1/2 hidden -translate-y-1/2 truncate text-sm text-muted-foreground tablet:ps-6 max-laptop:peer-placeholder-shown:block">{t('queues.workspace.search')}</span>
        </div>
        <SubmitButton className="max-tablet:size-11 max-tablet:px-0 tablet:col-start-3 tablet:row-start-1">
          <SearchIcon className="size-5 tablet:hidden" aria-hidden />
          <span className="max-tablet:sr-only">{t('queues.show')}</span>
        </SubmitButton>
        <QueueFilters
          label={t('queues.workspace.moreFilters')}
          sort={
            <div className="relative min-w-0 flex-1 tablet:w-52">
              <label htmlFor="queue-sort" className="sr-only">{t('queues.sort')}</label>
              <ArrowDownWideNarrow className="pointer-events-none absolute start-3 top-1/2 hidden size-4 -translate-y-1/2 text-muted-foreground tablet:block" aria-hidden />
              <Select id="queue-sort" name="sort" defaultValue={sort} className="truncate pe-1 ps-2 text-sm tablet:ps-9" title={t(`queues.sorts.${sort}`)}>
                {QUEUE_SORTS.map((key) => <option key={key} value={key} title={t(`queues.sorts.${key}`)}>{t(`queues.workspace.sorts.${key}`)}</option>)}
              </Select>
            </div>
          }
        >
          <QuickFilters
            className="col-span-full flex tablet:hidden"
            urgent={priority === 'p1'}
            unassigned={assignee === 'none'}
            urgentLabel={t('queues.workspace.urgent')}
            unassignedLabel={t('queues.filters.none')}
          />
          <FilterPill id="queue-priority" label={t('queues.filters.priority')} active={Boolean(priority)} className={cn(field, 'tablet:grow-[1.12] tablet:max-laptop:min-w-32')}>
            <Select id="queue-priority" name="priority" defaultValue={priority ?? ''} className={select}>
              <option value="">{t('queues.filters.priority')}</option>
              {PRIORITIES.map((value) => <option key={value} value={value}>{priorityText(value)}</option>)}
            </Select>
          </FilterPill>
          <FilterPill id="queue-status" label={t('queues.filters.status')} active={Boolean(status)} className={cn(field, 'tablet:grow-[0.9]')}>
            <Select id="queue-status" name="status" defaultValue={status ?? ''} className={select}>
              <option value="">{t('queues.filters.status')}</option>
              {TICKET_STATUSES.map((value) => <option key={value} value={value}>{t(`queues.statuses.${value}`)}</option>)}
            </Select>
          </FilterPill>
          <FilterPill id="queue-assignee" label={t('queues.filters.assignee')} active={Boolean(assignee)} shownLabel={Boolean(assignee)} className={cn(field, 'tablet:grow-[1.3] tablet:max-laptop:min-w-40', assignee && named)}>
            <Select id="queue-assignee" name="assignee" defaultValue={assignee ?? ''} className={select}>
              <option value="">{t('queues.filters.assignee')}</option>
              <option value="me">{t('queues.filters.me')}</option>
              <option value="none">{t('queues.filters.none')}</option>
              {people.filter((person) => person.userId !== staff.actor.userId || person.userId === assignee).map((person) => (
                <option key={person.userId} value={person.userId}>{person.name}</option>
              ))}
            </Select>
          </FilterPill>
          <FilterPill id="queue-channel" label={t('queues.filters.channel')} active={Boolean(channel)} shownLabel={Boolean(channel)} className={cn(field, 'tablet:grow-[0.86]', channel && named)}>
            <Select id="queue-channel" name="channel" defaultValue={channel ?? ''} className={select}>
              <option value="">{t('queues.filters.channel')}</option>
              {TICKET_SOURCES.filter((value) => value !== 'test' || channel === 'test').map((value) => (
                <option key={value} value={value}>{t(`metrics.sources.names.${value}`)}</option>
              ))}
            </Select>
          </FilterPill>
          {org ? <input type="hidden" name="org" value={org} /> : (
            <FilterPill id="queue-org" label={t('queues.filters.org')} active={Boolean(orgQuery)} className={cn(field, 'col-span-full tablet:grow-[1.52] tablet:max-laptop:min-w-44')}>
              <input
                id="queue-org" name="orgq" defaultValue={orgQuery} maxLength={100}
                placeholder={t('queues.filters.orgSearch')} title={t('queues.filters.org')}
                className="field-sizing-content h-full min-w-0 flex-auto text-ellipsis bg-transparent px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </FilterPill>
          )}
          {(queue === 'all' || tag) && tags.length > 0 && (
            <FilterPill id="queue-tag" label={t('queues.tag')} active={Boolean(tag)} className={field}>
              <Select id="queue-tag" name="tag" defaultValue={tag ?? ''} className={select}>
                <option value="">{t('queues.tag')}</option>
                {tags.map((item) => <option key={item.tagId} value={item.tagId}>{item.name}</option>)}
              </Select>
            </FilterPill>
          )}
        </QueueFilters>
      </form>
      {(searching || orgQuery) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
          {applied.map(({ key, value }) => value && (
            <span key={key} className="max-w-full" {...(key === 'org' ? { role: 'group', 'aria-label': t('queues.filters.org'), 'data-org-filter': org } : {})}>
              <Link
                href={href({ [key]: undefined, page: 1 })}
                aria-label={key === 'org' ? t('queues.filters.orgClear', { name: value }) : t('queues.workspace.clearOne', { value })}
                data-remove-filter={key}
                title={value}
                className="inline-flex min-h-control-small max-w-full items-center gap-2 rounded-chip bg-selected px-3 text-sm font-medium text-selected-foreground hover:underline"
              >
                <span className="truncate">{value}</span><X className="size-4 shrink-0" aria-hidden />
              </Link>
            </span>
          ))}
          <Link href={reset} className="inline-flex min-h-control-small items-center gap-1 rounded-control px-1 text-sm text-link hover:underline" data-reset-filters="">
            <RotateCcw className="size-4" aria-hidden />{c('list.resetFilters')}
          </Link>
        </div>
      )}
    </Card>
  );

  return (
    <>
      <ListPage
        className="max-tablet:gap-2"
        title={<span className="inline-flex items-center gap-2"><Inbox aria-hidden className="size-6 text-link" />{t('queues.title')}</span>}
        breadcrumbs={[{ label: t('nav.groups.work') }, { label: t('queues.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          <>
            <QueueViewSwitch location={location} />
            <WorkButton user={staff.user.id} />
            {/* Режим разбора очереди (CR-9, решение 0529): первое обращение списка с полосой разбора. */}
            <Suspense key={listKey} fallback={null}>
              <QueueTriage list={list} location={location} label={t('queues.triageStart')} shortLabel={t('queues.workspace.process')} />
            </Suspense>
            {canWrite && (
              <Link href="/agent/tickets/new" className={buttonVariants({ variant: 'primary' })} title={t('newTicket.open')}>
                <Plus className="size-4" aria-hidden />
                <span className="hidden tablet:inline">{t('newTicket.open')}</span>
                <span className="tablet:hidden">{t('queues.workspace.create')}</span>
              </Link>
            )}
          </>
        }
        aside={
          <Suspense fallback={<QueueNavSkeleton />}>
            <QueueAside staff={staff} location={location} />
          </Suspense>
        }
        notices={
          <>
            {/* Новые обращения без сдвига строк (веха C0; решение 0261, ответ 2): плашка с кнопкой обновления. */}
            <QueueLive labels={{ fresh: t('queues.live.fresh'), refresh: t('queues.live.refresh'), close: c('close') }} />
            {/* Итог действия получает фокус (HDT2, И18): программа экранного доступа читает его после перехода. */}
            {(params.done || params.error) && (
              <FocusNotice className="flex flex-col gap-2 empty:hidden">
                {params.done === 'filter_saved' && <Alert tone="success">{t('queues.done.filterSaved')}</Alert>}
                {params.done === 'filter_renamed' && <Alert tone="success">{t('queues.done.filterRenamed')}</Alert>}
                {params.done === 'filter_deleted' && <Alert tone="success">{t('queues.done.filterDeleted')}</Alert>}
                {params.error === 'filter_missing' && <Alert tone="danger">{t('queues.errors.filterMissing')}</Alert>}
                {params.done === 'queue_done' && <Alert tone="info">{t('queues.done.queue_done')}</Alert>}
                {params.error === 'filter_invalid' && <Alert tone="danger">{t('queues.errors.filterInvalid')}</Alert>}
              </FocusNotice>
            )}
            {orgFound && (
              <div className="flex flex-col gap-2 rounded-card border border-border bg-card p-3" data-org-results="">
                {orgFound.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{orgFound.searchTooShort ? t('orgs.searchTooShort') : t('queues.orgNotFound')}</p>
                ) : (
                  <>
                    <h2 id="queue-org-results" className="text-sm font-medium">
                      {t('queues.orgResults')}
                    </h2>
                    <ul aria-labelledby="queue-org-results" className="flex flex-col gap-1">
                      {orgFound.items.map((item) => (
                        <li key={item.orgId}>
                          <Link href={href({ org: item.orgId, page: 1 })} className="text-link underline-offset-2 hover:underline">
                            {item.name}
                          </Link>
                          {item.inn && <span className="text-sm text-muted-foreground"> · {t('ticket.inn', { inn: item.inn })}</span>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {searchedIn && (
              <Alert tone="info">
                <span data-searched-all="">{t('queues.searchedAll', { queue: t(`queues.names.${searchedIn}`) })}</span>
              </Alert>
            )}
            <Suspense key={listKey} fallback={null}>
              <QueueTruncated list={list} text={t('queues.searchTruncated')} basic={c('searchBasicAgent')} />
            </Suspense>
          </>
        }
        toolbar={toolbar}
      >
        <KeysPending>
          <Suspense key={listKey} fallback={<QueueRowsSkeleton label={c('loading')} headers={columns.map((column) => (column === 'select' ? '' : header[column]))} />}>
            <QueueList staff={staff} location={location} list={list} openNumber={openNumber} canWrite={canWrite} header={header} searching={searching} reset={reset} hidden={view.hidden} />
            {/* Панель под таблицей появляется вместе со строками, иначе загрузка списка уводит её за край окна. */}
            <div className="flex flex-wrap items-start gap-2">
              {/* Столбцы и выгрузка очереди в CSV (MR12, решение 0509; правило интерфейса 5 ТЗ). */}
              <div className="contents">
                {!location.dialogs && <details className="min-w-0 max-w-full rounded-control bg-card px-3 shadow-hairline open:basis-full open:pb-3" data-queue-columns="">
                  <DisclosureSummary className="text-sm font-medium"><Columns3 className="size-4" aria-hidden />{t('queues.columnsTitle')}</DisclosureSummary>
                  <form action={saveQueueViewAction} className="mt-2 flex flex-wrap items-center gap-3">
                    <input type="hidden" name="queue" value={queue} />
                    <input type="hidden" name="sort" value={sort} />
                    {q && <input type="hidden" name="q" value={q} />}
                    {tag && <input type="hidden" name="tag" value={tag} />}
                    {org && <input type="hidden" name="org" value={org} />}
                    {priority && <input type="hidden" name="priority" value={priority} />}
                    {status && <input type="hidden" name="status" value={status} />}
                    {assignee && <input type="hidden" name="assignee" value={assignee} />}
                    {channel && <input type="hidden" name="channel" value={channel} />}
                    <p className="text-sm text-muted-foreground">{t('queues.columnsHint')}</p>
                    {QUEUE_HIDEABLE_COLUMNS.map((column) => (
                      <label key={column} className="flex items-center gap-2 text-sm">
                        <Checkbox name="show" value={column} defaultChecked={!view.hidden.includes(column)} />
                        {t(`queues.columns.${column}`)}
                      </label>
                    ))}
                    <SubmitButton variant="secondary">{t('queues.columnsSave')}</SubmitButton>
                  </form>
                </details>}
                {canExport && (
                  <a href={`/${locale}${href({ page: 1 }).replace('/agent/queues?', '/agent/queues/export?')}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-queue-export="">
                    <Download aria-hidden className="size-4" />{t('queues.exportCsv')}
                  </a>
                )}
              </div>
              {(staff.actor.staffRole === 'admin' || staff.actor.staffRole === 'care') && (
                <Link href="/agent/queues/shift" prefetch={false} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                  {t('zc4.title')}
                </Link>
              )}
              <details className="min-w-0 max-w-full rounded-control bg-card px-3 shadow-hairline open:basis-full open:pb-3">
                <DisclosureSummary className="text-sm font-medium">{t('queues.saveTitle')}</DisclosureSummary>
                <form action={saveFilterAction} className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="queue" value={queue} />
                  <input type="hidden" name="sort" value={sort} />
                  <input type="hidden" name="q" value={q ?? ''} />
                  {tag && <input type="hidden" name="tag" value={tag} />}
                  {org && <input type="hidden" name="org" value={org} />}
                  {priority && <input type="hidden" name="priority" value={priority} />}
                  {status && <input type="hidden" name="status" value={status} />}
                  {assignee && <input type="hidden" name="assignee" value={assignee} />}
                  {channel && <input type="hidden" name="channel" value={channel} />}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor="filter-name" className="text-sm font-medium">
                      {t('queues.filterName')}
                    </label>
                    <Input id="filter-name" name="name" required maxLength={80} />
                  </div>
                  <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                    {t('zc4.audience')}
                    <Select name="audience" defaultValue="">
                      <option value="">{t('zc4.mine')}</option>
                      <option value="all">{t('queues.shareFilter')}</option>
                      {HUMAN_STAFF_ROLES.map((role) => <option key={role} value={role}>{t(`settings.staff.roles.${role}`)}</option>)}
                    </Select>
                  </label>
                  <SubmitButton variant="secondary">
                    {t('queues.saveFilter')}
                  </SubmitButton>
                </form>
              </details>
            </div>
          </Suspense>
        </KeysPending>
      </ListPage>
      {/* Метка "рядом помещается предпросмотр": видна только на широком экране, по ней стрелки открывают строку рядом. */}
      <div data-preview-slot="" aria-hidden="true" className="hidden wide:block" />
      <QueueKeys />
      {peek && <Suspense key={peek} fallback={null}>
        <QueuePreview modal staff={staff} location={location} number={peek} />
      </Suspense>}
    </>
  );
}

/** Колонка очередей со счётчиками и сохранёнными списками: своя граница, строки её не ждут. */
async function QueueAside({ staff, location }: { staff: StaffContext; location: Location }) {
  const { counts, filters, unidentified } = await queueSidebar(staff);
  return <QueueNav location={location} keys={queueKeysFor(staff.actor.staffRole)} counts={counts} filters={filters} unidentified={unidentified} />;
}

/** Счёт "N из M" в панели отбора: приходит вместе со списком. */
async function QueueCount({ list, status }: { list: Promise<List>; status: Location['status'] }) {
  const c = await getTranslations('common');
  const { items, statusCounts } = await list;
  const countsTotal = statusCounts ? Object.values(statusCounts).reduce((sum, n) => sum + n, 0) : null;
  const total = statusCounts && countsTotal !== null ? (status ? (statusCounts[status] ?? 0) : countsTotal) : null;
  return total !== null && items.length > 0 ? c('list.count', { shown: items.length, total }) : null;
}

/** "Разобрать по очереди" (CR-9, решение 0529): ведёт на первое обращение текущего списка в режиме разбора. */
async function QueueTriage({ list, location, label, shortLabel }: { list: Promise<List>; location: Location; label: string; shortLabel: string }) {
  const first = (await list).items[0];
  if (!first) return null;
  return (
    <Link href={triageTicketHref(first.number, location)} className={buttonVariants({ variant: 'secondary' })} data-triage-start="">
      <ListStart className="size-4" aria-hidden />
      <span className="hidden tablet:inline">{label}</span>
      <span className="tablet:hidden">{shortLabel}</span>
    </Link>
  );
}

/** Поиск упёрся в предел строк: плашка над списком. */
async function QueueTruncated({ list, text, basic }: { list: Promise<List>; text: string; basic: string }) {
  const result = await list;
  if (result.searchBasic) return <Alert tone="info">{basic}</Alert>;
  return result.searchTruncated ? <Alert tone="info">{text}</Alert> : null;
}

/**
 * Строки очереди: карточки статусов, панель массовых действий, таблица или пустое состояние, страницы. KeysReady
 * отпускает отметку готовности клавиш: строки на экране, стрелки очереди находят их.
 */
async function QueueList({
  staff,
  location,
  list: pending,
  openNumber,
  canWrite,
  header,
  searching,
  reset,
  hidden,
}: {
  staff: StaffContext;
  location: Location;
  list: Promise<List>;
  openNumber: number | null;
  canWrite: boolean;
  header: Record<QueueColumn, string>;
  searching: boolean;
  reset: string;
  hidden: readonly string[];
}) {
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const d = await getDates();
  const locale = await getLocale();
  const [list, assignable] = await Promise.all([pending, canWrite && !location.dialogs ? listAssignableStaff(staff) : Promise.resolve([])]);
  const { queue, sort, q, priority, assignee, status, page, after } = location;
  const filtered = hasQueueFilters(location);
  const href = (next: QueueTarget) => queueHref(location, next);
  const slaText = (minutesLeft: number | null, overdue: boolean, clock: 'business' | '24x7') => {
    const label = slaLabelKey(minutesLeft, overdue, clock);
    return t(`queues.sla.${label.key}`, { value: label.value });
  };
  const columns = queueColumns({ canWrite, compact: openNumber !== null, hidden });
  const summary = queueSummary(list.items);
  const soon = slaSoon(list.items);
  const statusCounts = list.statusCounts;
  const countsTotal = statusCounts ? Object.values(statusCounts).reduce((sum, n) => sum + n, 0) : null;
  const sortHeader = (column: QueueColumn) => queueSortHeader(column, sort, (next) => href({ sort: next, page: 1 }));
  // Строка итогов (образец 3.15): число строк под номером и темой, P1 под приоритетом, нарушенные под сроком, без
  // исполнителя под исполнителем. Колонки, которой нет в компактном виде, нет и в итогах.
  const totals: Partial<Record<QueueColumn, string>> = {
    ...(summary.urgent > 0 ? { priority: t('queues.summary.urgent', { count: summary.urgent }) } : {}),
    ...(summary.breached > 0 ? { sla: t('queues.summary.breached', { count: summary.breached }) } : {}),
    ...(summary.unassigned > 0 ? { assignee: t('queues.summary.unassigned', { count: summary.unassigned }) } : {}),
  };

  const counters =
    statusCounts && countsTotal ? (
      <StatusCounters
        compact
        label={t('queues.counters.label')}
        current={status ?? 'all'}
        items={[
          { key: 'all', label: t('queues.counters.all'), count: countsTotal, href: href({ status: undefined, page: 1 }) },
          ...TICKET_STATUSES.filter((value) => (statusCounts[value] ?? 0) > 0 || value === status).map((value) => ({
            key: value,
            label: t(`queues.statuses.${value}`),
            count: statusCounts[value] ?? 0,
            href: href({ status: value, page: 1 }),
            tone: ticketStatusTone(value),
          })),
        ]}
      />
    ) : undefined;

  const emptyText = list.searchTooShort ? t('queues.searchTooShort') : filtered ? t('queues.emptyFiltered') : q ? t('queues.emptySearch') : t('queues.emptyText');
  const empty =
    list.items.length === 0 ? (
      <EmptyState kind={searching ? 'no-results' : 'empty'} title={t(searching ? 'queues.noResultsTitle' : 'queues.emptyTitle')} text={emptyText} {...(searching ? { reset: { href: reset, label: c('list.resetFilters') } } : {})} />
    ) : undefined;

  // Пометки под темой (вторая линия, отложено, причина передачи AI, метки, "вернулось", "просят закрыть"): в строке
  // таблицы и в карточке телефона одни и те же.
  const titleExtras = (row: QueueRow) => (
    <>
      {(row.line === 'l2' || row.snoozedUntil) && (
        <span className="block text-xs text-muted-foreground">
          {[row.line === 'l2' ? t('queues.lineL2') : null, row.snoozedUntil ? t('queues.snoozed', { time: d.calendar(row.snoozedUntil) }) : null].filter(Boolean).join(' · ')}
        </span>
      )}
      {/* Причина передачи помощником в строке очереди "После AI" (FR-AG-19). */}
      {queue === 'after_ai' && row.aiHandoffReason && (
        <span className="block text-xs text-secondary-foreground" data-ai-reason={row.aiHandoffReason}>
          {t('queues.aiReason', { reason: t(`ticket.aiReasons.${row.aiHandoffReason}`) })}
        </span>
      )}
      {row.tags.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-1" data-row-tags>
          {row.tags.map((item) => (
            <Link key={item.tagId} href={href({ queue: 'all', tag: item.tagId, page: 1 })} title={t('queues.byTag', { name: item.name })}>
              <TagChip color={item.color}>{item.name}</TagChip>
            </Link>
          ))}
        </span>
      )}
      {/* Вернулось из отложенных: пометка стоит до первого действия сотрудника (FR-AG-13). */}
      {row.snoozeReturned && (
        <span data-snooze-returned className="mt-1 block">
          <StatusLabel tone="orange">{t('queues.snoozeReturned')}</StatusLabel>
        </span>
      )}
      {/* Клиент попросил закрыть (решение 0317): пометка до закрытия или нового сообщения клиента. */}
      {row.closeRequested && (
        <span data-close-requested className="mt-1 block">
          <StatusLabel tone="blue">{t('queues.closeRequested')}</StatusLabel>
        </span>
      )}
    </>
  );

  const preview = (number: number) => (
    <Link data-peek={number} href={href(after ? { after } : { page }) + '&peek=' + number}
      replace scroll={false} prefetch={false} aria-haspopup="dialog" title={t('zc2.peek')}
      aria-label={t('zc2.peek') + ' ' + formatTicketRef(number)}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-link hover:bg-selected laptop:size-control wide:hidden">
      <Eye aria-hidden className="size-4" />
    </Link>
  );
  const cell = (row: QueueRow, column: QueueColumn) => {
    switch (column) {
      case 'select':
        return (
          <Checkbox
            name="numbers"
            value={row.number}
            form={BULK_FORM_ID}
            aria-label={t('queues.bulk.select', { number: formatTicketRef(row.number) })}
          />
        );
      case 'number':
        return (
          <span className="inline-flex items-center gap-1">
            <TicketRef
              number={row.number}
              href={queueTicketHref(row.number, location, location)}
              attrs={{
                'data-row-link': '',
                'data-preview': `/${locale}${href(after ? { after } : { page })}&open=${row.number}`,
                'data-open': openNumber === row.number ? '' : undefined,
              }}
            />
            {preview(row.number)}
          </span>
        );
      case 'title':
        // Тема одной строкой, под ней "организация · канал" (холст, метка М3; план U2, шаг U2-11а).
        return (
          <>
            <span className="block truncate font-semibold group-hover:text-link" title={row.title}>
              {row.title}
            </span>
            <span className="block truncate text-caption text-muted-foreground" data-row-meta="">
              {[row.orgName, t(`metrics.sources.names.${row.source}`)].filter(Boolean).join(' · ')}
            </span>
            {titleExtras(row)}
          </>
        );
      case 'priority':
        return <PriorityBadge priority={row.priority} className={row.priority === 'p1' ? '[&>span]:bg-destructive-bg' : undefined} />;
      case 'status':
        return <TicketStatusLabel className="inline-flex w-max max-w-28 burger:max-w-32" status={row.status} label={t(`queues.statuses.${row.status}`)} />;
      case 'sla':
        return (
          <SlaBadge
            phase={row.slaPhase}
            label={row.status === 'waiting_customer' ? t('queues.sla.paused') : slaText(row.minutesLeft, row.overdue, row.slaClock)}
            wasBreached={row.wasBreached ? t('queues.sla.wasBreached') : undefined}
          />
        );
      case 'assignee':
        return row.assigneeName ? (
          <span className="block max-w-28 truncate font-medium wide:max-w-40" title={row.assigneeName}>
            {row.assigneeName}
          </span>
        ) : (
          <span className="text-caption text-muted-foreground">{t('queues.unassigned')}</span>
        );
    }
  };

  // Подсказка Теза о сроках (холст, метка М2; решение 0389 п. 27): по строкам страницы, ссылки на два ближайших.
  // "Показать" сортирует очередь по сроку, если сейчас сортировка другая.
  const soonTip =
    soon.count > 0 ? (
      <TezTip
        lead={t('queues.soon.lead', { count: soon.count, minutes: SLA_SOON_MINUTES })}
        text={
          <>
            {t('queues.soon.start')}{' '}
            {soon.first.map((number, index) => (
              <span key={number}>
                {index > 0 && ` ${t('queues.soon.and')} `}
                <Link href={queueTicketHref(number, location, location)} className="font-semibold text-link underline underline-offset-2">
                  {formatTicketRef(number)}
                </Link>
              </span>
            ))}
            .
          </>
        }
        action={
          sort !== 'sla' ? (
            <Link href={href({ sort: 'sla', page: 1 })} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
              {t('queues.soon.show')}
            </Link>
          ) : undefined
        }
      />
    ) : null;

  return (
    <>
      <div className={cn('flex items-center gap-2 tablet:flex-wrap', !counters && 'max-tablet:hidden')}>
        {counters}
        <QuickFilters
          className={cn('hidden tablet:flex', counters && 'ms-auto')}
          urgent={priority === 'p1'}
          unassigned={assignee === 'none'}
          urgentLabel={t('queues.workspace.urgent')}
          unassignedLabel={t('queues.filters.none')}
        />
        {counters && (
          <span className="text-caption font-medium tabular-nums text-muted-foreground max-tablet:ms-auto max-tablet:shrink-0">
            <QueueCount list={pending} status={status} />
          </span>
        )}
      </div>
      {!empty && soonTip && <div data-testid="queue-sla-soon">{soonTip}</div>}
      {empty ? (
        <Card>{empty}</Card>
      ) : location.dialogs ? (
        <div className="overflow-hidden rounded-card border border-border bg-card">
          <DialogList rows={list.items} location={location} />
        </div>
      ) : (
        <>
          {/* Выбор нескольких строк есть только у таблицы (от 1024 px): на телефоне карточки без флажков (решение 0351). */}
          {canWrite && (
            <div className="max-laptop:hidden has-[form.hidden]:hidden">
              <BulkBar
                selfId={staff.actor.userId}
                staff={assignable.map((person) => ({ value: person.userId, label: person.name }))}
                reasons={TRANSFER_REASONS.map((value) => ({ value, label: t(`ticket.transfer.reasons.${value}`) }))}
                labels={{
                  title: t('queues.bulk.title'),
                  self: t('queues.workspace.self'),
                  action: t('queues.bulk.action'),
                  actions: {
                    assign: t('queues.bulk.actions.assign'),
                    unassign: t('queues.workspace.unassign'),
                    queue_l2: t('queues.bulk.actions.queue_l2'),
                    queue_l1: t('queues.bulk.actions.queue_l1'),
                    duplicate: t('queues.bulk.actions.duplicate'),
                    link_problem: t('queues.bulk.actions.link_problem'),
                  },
                  assignee: t('ticket.controls.assignee'),
                  choose: t('queues.workspace.choose'),
                  unassignText: t.raw('queues.workspace.unassignText') as string,
                  reason: t('ticket.transfer.reason'),
                  reasonHint: t('ticket.transfer.reasonHint'),
                  checked: t('ticket.transfer.checked'),
                  needed: t('ticket.transfer.needed'),
                  explanation: t('ticket.return.explanation'),
                  into: t('ticket.merge.into'),
                  problem: t('queues.bulk.problem'),
                  submit: t('queues.bulk.submit'),
                  selected: t.raw('queues.bulk.selected') as string,
                  selectAll: t('queues.bulk.selectAllButton'),
                  clear: t('queues.bulk.clearButton'),
                  confirm: {
                    title: t('queues.bulk.confirm.title'),
                    text: t.raw('queues.bulk.confirm.text') as string,
                    confirm: t('queues.bulk.confirm.confirm'),
                    cancel: t('queues.bulk.confirm.cancel'),
                    close: c('close'),
                  },
                  done: t.raw('queues.bulk.done') as string,
                  noneDone: t('queues.bulk.noneDone'),
                  refused: t.raw('queues.bulk.refused') as string,
                  errors: bulkErrorLabels(t, { hdt: HDT_ERROR_CODES, hdp: HDP_ERROR_CODES }),
                }}
              />
            </div>
          )}
          {/* Подвал "Показано" с клавишами строк (холст, метка М3; решение 0389 п. 28): клавиши ведёт QueueKeys. По курсору
              номер первой строки неизвестен, тогда подвала нет. */}
          {/* Панель сужает только таблицу. Фильтры и счётчики остаются на той же высоте. */}
          <div className="hidden min-w-0 items-start gap-3 laptop:flex">
          <TableFrame
            label={t(`queues.names.${queue}`)}
            className="flex-1"
            footer={after ? undefined : await listFooter({ ...listRange(page, QUEUE_PAGE_SIZE, list.items.length), ...(statusCounts && countsTotal !== null ? { total: status ? (statusCounts[status] ?? 0) : countsTotal } : {}), select: canWrite, ownKeys: true })}
          >
            {/* С открытой панелью на 1440 px оставляем в поле зрения столбец срока. */}
            <Table data-queue-table="" className={cn(
              'max-burger:[&_th]:px-1 max-burger:[&_td]:px-1 burger:max-wide:[&_th]:px-1.5 burger:max-wide:[&_td]:px-1.5',
              '[&_[data-sla=breached]>span]:bg-destructive-bg [&_[data-sla=soon]>span]:font-bold',
              openNumber !== null && 'wide:[&_th]:px-1.5 wide:[&_td]:px-1.5',
            )}>
              <caption className="sr-only">{t(`queues.names.${queue}`)}</caption>
              <THead>
                <tr>
                  {columns.map((column) => (
                    <Th key={column} sort={sortHeader(column)} data-column={column}>
                      {column === 'select' ? (
                        <>
                          <span className="sr-only">{header.select}</span>
                          <SelectAllRows label={t('queues.bulk.selectPage')} />
                        </>
                      ) : column === 'priority' ? (
                        // Р-12 (ответ владельца на вопрос 1): коротко "P", полное название в подсказке и для программы
                        // экранного доступа.
                        <abbr title={header.priority}>
                          <span aria-hidden="true">{t('queues.columns.priorityShort')}</span>
                          <span className="sr-only">{header.priority}</span>
                        </abbr>
                      ) : (
                        header[column]
                      )}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {list.items.map((row) => (
                  <Tr
                    key={row.number}
                    data-number={row.number}
                    selected={openNumber === row.number}
                    className="group cursor-pointer has-checked:bg-selected has-checked:text-selected-foreground"
                  >
                    {columns.map((column) => (
                      <Td key={column} className={cn(
                        column === 'title' ? 'w-full max-w-0 min-w-32 burger:min-w-36' : 'whitespace-nowrap',
                        column === 'select' && 'cursor-default',
                      )} title={column === 'title' ? t('queues.workspace.quickPreview') : undefined}>
                        {cell(row, column)}
                      </Td>
                    ))}
                  </Tr>
                ))}
              </tbody>
              {/* Строка итогов страницы (образец "Список" 3.15): число строк и то, что требует внимания. */}
              <tfoot data-queue-summary="" className="border-t border-border bg-card-soft text-secondary-foreground">
                <tr>
                  {/* Приоритет стоит до темы (план U2, шаг U2-11а): итог "P1: N" под ним, "Итого" под темой. */}
                  {columns.map((column) =>
                    column === 'title' ? (
                      <th key={column} scope="row" className="h-row px-3 text-start text-caption font-semibold">
                        {t('queues.summary.shown', { count: summary.shown })}
                      </th>
                    ) : (
                      <Td key={column} className={cn(
                        'text-caption',
                        column === 'assignee' && 'whitespace-nowrap',
                        openNumber === null && column === 'sla' && 'wide:whitespace-nowrap',
                        column === 'sla' && totals.sla && 'font-semibold text-destructive-on-bg',
                        column === 'priority' && totals.priority && 'font-semibold text-destructive-on-bg',
                      )} data-summary={totals[column] ? column : undefined}>
                        {totals[column] ?? ''}
                      </Td>
                    ),
                  )}
                </tr>
              </tfoot>
            </Table>
          </TableFrame>
          {openNumber !== null && (
            <Suspense key={openNumber} fallback={<QueuePreviewSkeleton label={c('loading')} />}>
              <QueuePreview number={openNumber} location={location} staff={staff} />
            </Suspense>
          )}
          </div>
          {/* Ниже 1024 px очередь карточками (ТЗ UX-S-11; холст "4 · Рабочее место", метка М3; план CMP1-2, шаг 2a). Те же
              строки, второго запроса нет. Тема карточки ведёт в обращение, цель нажатия не меньше 44 px. */}
          <ul data-queue-cards="" aria-label={t(`queues.names.${queue}`)} className="flex flex-col overflow-hidden rounded-card border border-border bg-card laptop:hidden">
            {list.items.map((row) => (
              <li key={row.number} data-card={row.number} className="flex min-w-0 flex-col gap-1 border-b border-border px-3 py-2 last:border-b-0 [&_[data-sla=breached]>span]:bg-destructive-bg">
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span data-card-priority="">{cell(row, 'priority')}</span>
                  <TicketRef number={row.number} href={queueTicketHref(row.number, location, location)} />
                  {preview(row.number)}
                  <span data-card-status="" className="ms-auto">
                    {cell(row, 'status')}
                  </span>
                </span>
                <Link href={queueTicketHref(row.number, location, location)} className="flex min-h-11 items-center rounded-control text-base font-semibold wrap-anywhere hover:text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="line-clamp-3">{row.title}</span>
                </Link>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
                  <span data-card-sla="">{cell(row, 'sla')}</span>
                  <span data-card-org="" className="min-w-0 truncate">
                    {row.orgName}
                  </span>
                  <span className="text-caption text-muted-foreground">{t(`metrics.sources.names.${row.source}`)}</span>
                  <span className="min-w-0 truncate text-caption text-muted-foreground">{row.assigneeName ?? t('queues.unassigned')}</span>
                </span>
                {titleExtras(row)}
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination
        label={c('pagination.label')}
        labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
        firstHref={after ? href({ page: 1 }) : undefined}
        prevHref={!after && page > 1 ? href({ page: page - 1 }) : undefined}
        nextHref={list.hasMore ? (list.nextCursor ? href({ after: list.nextCursor }) : href({ page: page + 1 })) : undefined}
      />
      <KeysReady />
    </>
  );
}
