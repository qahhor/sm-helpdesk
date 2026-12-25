import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { Logo } from '@/ui/brand/Logo';
import { TezMark } from '@/ui/brand/TezMark';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { filterList } from '@/lib/list-search';
import { SearchField } from '@/ui/components/SearchField';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { ResultRow } from '@/ui/kb/SearchResults';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { ArticleList } from '@/ui/reader/ArticleList';
import { FeedbackForm } from '@/ui/reader/FeedbackForm';
import { feedbackLabels } from '@/ui/reader/labels';
import { showcaseEnabled } from '@/ui/showcase';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { SlaBadge } from '@/ui/agent/SlaBadge';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Table, Td, Th, THead, TableFrame, Tr } from '@/ui/components/DataTable';
import { FilterChips } from '@/ui/components/FilterChips';
import { InfoList } from '@/ui/components/InfoList';
import { ListPage } from '@/ui/components/ListPage';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { PageHeader } from '@/ui/components/PageHeader';
import { Pagination } from '@/ui/components/Pagination';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { RecordPage } from '@/ui/components/RecordPage';
import { SaveBar } from '@/ui/components/SaveBar';
import { SectionCard } from '@/ui/components/SectionCard';
import { SectionNav } from '@/ui/components/SectionNav';
import { StatusCounters } from '@/ui/components/StatusCounters';
import { Tabs } from '@/ui/components/Tabs';
import { TextLink } from '@/ui/components/TextLink';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { Eyebrow, PageTitle, SectionTitle } from '@/ui/components/typography';
import { formatTicketRef } from '@/lib/ticket-ref';
import { TezMessageView, tezLabels } from '@/ui/ticket/TezMessageView';
import { formatDateTime } from '@/i18n/format';
import { moreSections, type ShowcaseSection } from './more-sections';

// Витрина компонентов: все базовые компоненты в зоне рабочего места и в зоне клиента.
// Открыта только при HUB_SHOWCASE=1 (docs/decisions/0008-showcase-flag.md).
// Подписи берутся из пространства dev (проверка main, Q14), образцы текста из сообщений. Образцы
// письменности ниже не строки интерфейса: они проверяют, что шрифт показывает знаки этих языков.

const LABEL_TONES: StatusTone[] = ['gray', 'green', 'orange', 'purple', 'blue', 'teal', 'danger'];

// Строки образца таблицы: номер, статус, приоритет и срок обращения (шаг U1-1).
const TABLE_ROWS = [
  { number: 1042, status: 'new', priority: 'p1', sla: 'soon' },
  { number: 1041, status: 'in_progress', priority: 'p2', sla: 'calm' },
  { number: 1039, status: 'waiting_customer', priority: 'p3', sla: 'breached' },
] as const;

// Время образца сообщения Теза: постоянное, снимки витрины не зависят от дня прогона.
const SAMPLE_TIME = new Date('2026-12-17T05:00:00Z');

const STATUSES = ['new', 'in_progress', 'waiting_customer', 'in_development', 'resolved', 'closed'] as const;

const TEXT_SAMPLES = [
  ['ru', 'Обращение создано. Ответим сегодня до 12:05.'],
  ['uz', "Oʻzbek tili: gʻoya, yoʻnalish, maʼlumot. Ўзбек тили: қ, ғ, ҳ, ў."],
  ['kk', 'Қазақ тілі: ә, ң, ө, ұ, ү, һ, і.'],
  ['tr', 'Türkçe: ğ, İ, ı, ş, ç, ö, ü.'],
] as const;

export default async function ShowcasePage({ searchParams }: PageProps<'/[locale]/dev/ui'>) {
  if (!showcaseEnabled(getEnv())) notFound();
  const params = await searchParams;
  const only = params.section;
  const sample = Array.from({ length: 80 }, (_, index) => index + 1);
  const demoQuery = (zone: string) => {
    const q = params['search-' + zone];
    return typeof q === 'string' ? q : '';
  };
  const t = await getTranslations();
  const names = await localeNames();
  const locale = (await getLocale()) as Locale;
  const readerFeedback = await feedbackLabels();
  const themeLabels = {
    label: t('common.theme.label'),
    light: t('common.theme.light'),
    dark: t('common.theme.dark'),
    system: t('common.theme.system'),
    appearance: t.raw('common.theme.appearance'),
  };

  const sections: ShowcaseSection[] = [
    {
      id: 'buttons',
      title: t('dev.sections.buttons'),
      body: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button>{t('client.home.report')}</Button>
          <Button variant="secondary">{t('client.home.idea')}</Button>
          <Button variant="ghost">{t('common.notFound.home')}</Button>
          <Button variant="danger">{t('client.home.report')}</Button>
          <Button size="small">{t('client.nav.tickets')}</Button>
          <Button disabled>{t('client.nav.ideas')}</Button>
        </div>
      ),
    },
    {
      id: 'labels',
      title: t('dev.sections.labels'),
      body: () => (
        <div className="flex flex-wrap items-center gap-2">
          {LABEL_TONES.map((tone) => (
            <StatusLabel key={tone} tone={tone}>
              {t(`dev.tones.${tone}`)}
            </StatusLabel>
          ))}
        </div>
      ),
    },
    {
      id: 'input',
      title: t('dev.sections.input'),
      body: (zone) => (
        <div className="flex flex-col gap-3">
          <SearchField id={'demo-q-' + zone} name={'search-' + zone} q={demoQuery(zone)} />
          <Select aria-label={t('quickSearch.pick')} name="demo">
            {filterList(sample, demoQuery(zone), n => [t('client.nav.profile'), n]).map(n =>
              <option key={n} value={n}>{t('client.nav.profile')} {n}</option>)}
          </Select>
          <Input aria-label={`${t('client.home.title')} (${zone})`} placeholder={t('client.home.title')} />
          <Input aria-label={`${t('client.nav.profile')} (${zone})`} defaultValue="SUP-1042" aria-invalid />
        </div>
      ),
    },
    {
      id: 'card',
      title: t('dev.sections.card'),
      body: () => (
        <Card>
          <CardHeader>
            <CardTitle>{t('client.nav.tickets')}</CardTitle>
          </CardHeader>
          <CardContent className="text-secondary-foreground">{t('client.tickets.empty')}</CardContent>
        </Card>
      ),
    },
    {
      id: 'menu',
      title: t('dev.sections.menu'),
      body: () => (
        <div className="flex items-center gap-2">
          <LanguageSwitcher locale={locale} names={names} label={t('common.language.label')} />
          <ThemeSwitch labels={themeLabels} />
        </div>
      ),
    },
    {
      id: 'sheet',
      title: t('dev.sections.sheet'),
      body: () => (
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="secondary" className="self-start">
              {t('client.nav.profile')}
            </Button>
          </SheetTrigger>
          <SheetContent closeLabel={t('common.close')}>
            <SheetTitle>{t('client.nav.profile')}</SheetTitle>
            <SheetDescription>{t('client.tickets.empty')}</SheetDescription>
          </SheetContent>
        </Sheet>
      ),
    },
    {
      id: 'skeleton',
      title: t('dev.sections.skeleton'),
      body: () => (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-row w-full" />
          <Skeleton className="h-row w-2/3" />
        </div>
      ),
    },
    {
      id: 'empty-state',
      title: t('dev.sections.empty-state'),
      // Крупный Тез на экране один, поэтому он показан только в зоне клиента.
      body: (zone) => (
        <Card>
          <EmptyState
            withTez={zone === 'client'}
            title={t('client.nav.tickets')}
            text={t('client.tickets.empty')}
            action={<Button>{t('client.home.report')}</Button>}
          />
          <EmptyState
            kind="no-results"
            heading="h3"
            title={t('dev.samples.noResults')}
            text={t('dev.samples.noResultsText')}
            reset={{ href: '/dev/ui?section=empty-state', label: t('common.list.resetFilters') }}
          />
        </Card>
      ),
    },
    // Основы дизайн-системы U1-1 (решение 0298): шкала, навигация раздела, таблица, метки обращения, карточки,
    // ссылки, подтверждение и полоса сохранения.
    {
      id: 'typography',
      title: t('dev.sections.typography'),
      body: () => (
        <div className="flex flex-col gap-3">
          <PageHeader
            title={formatTicketRef(1042)}
            breadcrumbs={[{ label: t('agent.nav.groups.work') }, { label: t('agent.nav.items.queues'), href: '/dev/ui?section=typography' }, { label: formatTicketRef(1042) }]}
            breadcrumbsLabel={t('agent.breadcrumbs')}
            action={<Button>{t('agent.settings.sla.save')}</Button>}
            meta={
              <>
                <TicketStatusLabel status="in_progress" label={t('agent.queues.statuses.in_progress')} />
                <PriorityBadge priority="p2" />
              </>
            }
          />
          <Eyebrow>{t('dev.samples.eyebrow')}</Eyebrow>
          <SectionTitle as="h3">{t('agent.settings.sla.title')}</SectionTitle>
          <SectionTitle as="h4" size="sub">
            {t('agent.queues.columns.client')}
          </SectionTitle>
          <p>{t('dev.samples.ticket')}</p>
        </div>
      ),
    },
    {
      id: 'tabs',
      title: t('dev.sections.tabs'),
      body: () => (
        <Tabs
          label={t('agent.clientCard.tabs.label')}
          current="tickets"
          items={[
            { key: 'tickets', href: '/dev/ui?section=tabs', label: t('agent.clientCard.tabs.tickets') },
            { key: 'people', href: '/dev/ui?section=tabs', label: t('agent.clientCard.tabs.people'), count: 3 },
            { key: 'channels', href: '/dev/ui?section=tabs', label: t('agent.clientCard.tabs.channels') },
            { key: 'settings', href: '/dev/ui?section=tabs', label: t('agent.clientCard.tabs.settings') },
          ]}
        />
      ),
    },
    {
      id: 'section-nav',
      title: t('dev.sections.section-nav'),
      body: () => (
        <SectionNav
          label={t('agent.nav.sections')}
          menuLabel={t('agent.settings.sectionsMenu', { name: t('agent.nav.items.calls') })}
          current="calls"
          groups={[
            {
              key: 'work',
              title: t('agent.nav.groups.work'),
              items: (['queues', 'chats', 'calls'] as const).map((key) => ({ key, href: '/dev/ui?section=section-nav', label: t(`agent.nav.items.${key}`) })),
            },
            {
              key: 'clients',
              title: t('agent.nav.groups.clients'),
              items: (['organizations', 'ideas'] as const).map((key) => ({ key, href: '/dev/ui?section=section-nav', label: t(`agent.nav.items.${key}`) })),
            },
          ]}
        >
          <p className="text-secondary-foreground">{t('dev.samples.ticket')}</p>
        </SectionNav>
      ),
    },
    {
      id: 'filter-chips',
      title: t('dev.sections.filter-chips'),
      body: () => (
        <FilterChips
          label={t('agent.calls.filters.label')}
          current="missed"
          items={(['all', 'missed', 'unbound', 'mine'] as const).map((key, index) => ({
            key,
            href: '/dev/ui?section=filter-chips',
            label: t(`agent.calls.filters.${key}`),
            count: [24, 3, 5, 2][index],
          }))}
        />
      ),
    },
    {
      id: 'table',
      title: t('dev.sections.table'),
      body: (zone) => (
        <div className="flex flex-col gap-3">
          <ListToolbar
            action={<Button>{t('dev.samples.create')}</Button>}
            search={<Input aria-label={`${t('client.tickets.list.search')} (${zone})`} placeholder={t('client.tickets.list.search')} />}
            count={t('common.list.count', { shown: TABLE_ROWS.length, total: 240 })}
          />
          <TableFrame label={`${t('agent.queues.names.all')} (${zone})`}>
            <Table>
              <THead>
                <tr>
                  <Th sort={{ href: '/dev/ui?section=table', direction: 'desc' }}>{t('agent.queues.columns.number')}</Th>
                  <Th>{t('agent.queues.columns.title')}</Th>
                  <Th>
                    {/* Как в очереди (решение 0321, Р-12): коротко "P", полное название в подсказке и для экранного доступа. */}
                    <abbr title={t('agent.queues.columns.priority')}>
                      <span aria-hidden="true">{t('agent.queues.columns.priorityShort')}</span>
                      <span className="sr-only">{t('agent.queues.columns.priority')}</span>
                    </abbr>
                  </Th>
                  <Th sort={{ href: '/dev/ui?section=table', direction: null }}>{t('agent.queues.columns.sla')}</Th>
                </tr>
              </THead>
              <tbody>
                {TABLE_ROWS.map((row, index) => (
                  <Tr key={row.number} selected={index === 1}>
                    <Td>
                      <TicketRef number={row.number} />
                    </Td>
                    <Td className="min-w-48">
                      <span className="block">{t('dev.samples.ticket')}</span>
                      <TicketStatusLabel status={row.status} label={t(`agent.queues.statuses.${row.status}`)} />
                    </Td>
                    <Td>
                      <PriorityBadge priority={row.priority} />
                    </Td>
                    <Td>
                      <SlaBadge phase={row.sla} label={row.sla === 'breached' ? t('agent.queues.sla.breached') : t('agent.queues.sla.minutes', { value: 41 })} />
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
          <Pagination
            label={t('common.pagination.label')}
            page={2}
            pageCount={12}
            pageHref={(page) => `/dev/ui?section=table&page=${page}`}
            labels={{ prev: t('common.pagination.prev'), next: t('common.pagination.next'), first: t('common.pagination.first'), page: t.raw('common.pagination.page') as string }}
          />
        </div>
      ),
    },
    {
      // Карточки статусов над списком и шаблон страницы списка (шаг U1-4; решение 0303).
      id: 'status-counters',
      title: t('dev.sections.status-counters'),
      body: () => (
        <StatusCounters
          label={t('agent.queues.counters.label')}
          current="in_progress"
          items={[
            { key: 'all', label: t('agent.queues.counters.all'), count: 24, href: '/dev/ui?section=status-counters' },
            ...(['new', 'in_progress', 'waiting_customer'] as const).map((status, index) => ({
              key: status,
              label: t(`agent.queues.statuses.${status}`),
              count: [7, 12, 5][index] ?? 0,
              href: '/dev/ui?section=status-counters',
              tone: (['blue', 'orange', 'purple'] as const)[index],
            })),
          ]}
        />
      ),
    },
    {
      id: 'list-page',
      title: t('dev.sections.list-page'),
      body: (zone) => (
        <ListPage
          title={t('agent.queues.title')}
          breadcrumbs={[{ label: t('agent.nav.groups.work') }, { label: t('agent.queues.title') }]}
          breadcrumbsLabel={t('agent.breadcrumbs')}
          action={<Button>{t('dev.samples.create')}</Button>}
          counters={
            <StatusCounters
              label={`${t('agent.queues.counters.label')} (${zone})`}
              current="all"
              items={[
                { key: 'all', label: t('agent.queues.counters.all'), count: 2, href: '/dev/ui?section=list-page' },
                { key: 'new', label: t('agent.queues.statuses.new'), count: 2, href: '/dev/ui?section=list-page', tone: 'blue' },
              ]}
            />
          }
          toolbar={
            <ListToolbar
              search={<Input aria-label={`${t('agent.queues.search')} (${zone})`} placeholder={t('agent.queues.searchHint')} />}
              count={t('common.list.count', { shown: 2, total: 2 })}
            />
          }
          pagination={
            <Pagination
              label={`${t('common.pagination.label')} (${zone})`}
              nextHref="/dev/ui?section=list-page"
              labels={{ prev: t('common.pagination.prev'), next: t('common.pagination.next'), first: t('common.pagination.first'), page: t.raw('common.pagination.page') as string }}
            />
          }
        >
          <TableFrame label={`${t('agent.queues.names.new')} (${zone})`}>
            <Table>
              <THead>
                <tr>
                  <Th>{t('agent.queues.columns.number')}</Th>
                  <Th>{t('agent.queues.columns.title')}</Th>
                  <Th sort={{ href: '/dev/ui?section=list-page', direction: 'asc' }}>{t('agent.queues.columns.sla')}</Th>
                </tr>
              </THead>
              <tbody>
                {TABLE_ROWS.slice(0, 2).map((row) => (
                  <Tr key={row.number}>
                    <Td>
                      <TicketRef number={row.number} />
                    </Td>
                    <Td className="min-w-48">{t('dev.samples.ticket')}</Td>
                    <Td>
                      <SlaBadge phase={row.sla} label={t('agent.queues.sla.minutes', { value: 41 })} />
                    </Td>
                  </Tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border bg-card-soft text-secondary-foreground">
                <tr>
                  <th scope="row" colSpan={2} className="h-row px-3 text-start font-semibold">
                    {t('agent.queues.summary.shown', { count: 2 })}
                  </th>
                  <Td>{t('agent.queues.summary.breached', { count: 1 })}</Td>
                </tr>
              </tfoot>
            </Table>
          </TableFrame>
        </ListPage>
      ),
    },
    {
      // Карточка объекта: шапка с метками и действием, вкладки, основная колонка и сведения справа (шаг U1-6; решение 0306).
      id: 'record-page',
      title: t('dev.sections.record-page'),
      body: (zone) => (
        <RecordPage
          title={`${formatTicketRef(1042)} ${t('dev.samples.ticket')}`}
          breadcrumbs={[{ label: t('agent.nav.groups.knowledge') }, { label: t('agent.problems.title'), href: '/dev/ui?section=record-page' }, { label: formatTicketRef(1042) }]}
          breadcrumbsLabel={t('agent.breadcrumbs')}
          labels={
            <>
              <TicketStatusLabel status="in_progress" label={t('agent.queues.statuses.in_progress')} />
              <PriorityBadge priority="p2" />
            </>
          }
          action={<Button>{t('agent.settings.sla.save')}</Button>}
          tabs={
            <Tabs
              label={`${t('agent.problems.tabs.label')} (${zone})`}
              current="description"
              items={[
                { key: 'description', href: '/dev/ui?section=record-page', label: t('agent.problems.tabs.description') },
                { key: 'tickets', href: '/dev/ui?section=record-page&tab=tickets', label: t('agent.problems.tabs.tickets', { count: 3 }) },
              ]}
            />
          }
          asideLabel={`${t('agent.problems.info.title')} (${zone})`}
          aside={
            <SectionCard title={t('agent.problems.info.title')}>
              {/* Половина витрины уже ноутбука: сведения названием над значением, как в узкой колонке. */}
              <InfoList
                layout="stacked"
                items={[
                  { label: t('agent.queues.columns.client'), value: t('dev.samples.org') },
                  { label: t('agent.queues.columns.assignee'), value: t('agent.queues.unassigned') },
                ]}
              />
            </SectionCard>
          }
        >
          <SectionCard title={t('agent.problems.tabs.description')}>
            <p>{t('dev.samples.noResultsText')}</p>
          </SectionCard>
        </RecordPage>
      ),
    },
    {
      id: 'ticket-meta',
      title: t('dev.sections.ticket-meta'),
      body: (zone) => (
        <div className="flex flex-col gap-3">
          <TicketRef number={1042} zone={zone} copy={{ label: t('client.tickets.page.copy', { number: formatTicketRef(1042) }), copied: t('client.tickets.page.copied') }} />
          <div className="flex flex-wrap gap-2">
            {(['p1', 'p2', 'p3', 'p4'] as const).map((priority) => (
              <PriorityBadge key={priority} priority={priority} />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((status) => (
              <TicketStatusLabel key={status} status={status} label={zone === 'agent' ? t(`agent.queues.statuses.${status}`) : t(`client.tickets.statuses.${status}`)} />
            ))}
          </div>
        </div>
      ),
    },
    {
      id: 'info-list',
      title: t('dev.sections.info-list'),
      body: () => (
        <SectionCard
          title={t('agent.queues.columns.client')}
          headingLevel="h3"
          action={
            <TextLink href="/dev/ui?section=info-list" variant="standalone">
              {t('agent.nav.items.organizations')}
            </TextLink>
          }
        >
          <InfoList
            items={[
              { label: t('agent.queues.columns.client'), value: t('dev.samples.org') },
              { label: t('agent.queues.columns.priority'), value: <PriorityBadge priority="p2" /> },
              { label: t('agent.queues.columns.assignee'), value: t('agent.queues.unassigned') },
              { label: t('agent.queues.columns.sla'), value: null },
            ]}
          />
        </SectionCard>
      ),
    },
    {
      id: 'links',
      title: t('dev.sections.links'),
      body: () => (
        <div className="flex flex-col gap-2">
          <p>
            {t('dev.samples.inlineText')} <TextLink href="/dev/ui?section=links">{t('agent.settings.sla.title')}</TextLink>
          </p>
          <TextLink href="/dev/ui?section=links" variant="standalone" className="self-start">
            {t('client.help.link')}
          </TextLink>
        </div>
      ),
    },
    {
      id: 'confirm',
      title: t('dev.sections.confirm'),
      body: () => (
        <div className="flex flex-col gap-3">
          <ConfirmDialog
            action={`/${locale}/dev/ui`}
            fields={{ section: 'confirm' }}
            labels={{
              open: t('dev.samples.confirm'),
              title: t('dev.samples.confirmTitle'),
              text: t('dev.samples.confirmText'),
              confirm: t('dev.samples.confirm'),
              cancel: t('dev.samples.cancel'),
              close: t('common.close'),
            }}
          />
          {/* Полоса закреплена внизу экрана (sticky) и в общем блоке поднималась поверх кнопки подтверждения, пока блок
              ниже края экрана (снимок витрины). В своей обёртке ей некуда сдвигаться. */}
          <div>
            <SaveBar status={t('dev.samples.unsaved')}>
              <Button>{t('agent.settings.sla.save')}</Button>
            </SaveBar>
          </div>
        </div>
      ),
    },
    {
      // Сообщение Теза в обращении клиента (HDA2, Д9 и У5): один компонент у портала и виджета. Уточнение с длинными
      // заголовками вариантов (заголовок текстом, кнопка "Выбрать") и ответ с отправкой у нажатой кнопки.
      id: 'tez',
      title: t('dev.sections.tez'),
      body: () => {
        const labels = tezLabels((key) => t(`client.tez.${key}` as never));
        const options = [t('dev.tez.option1'), t('dev.tez.option2')];
        return (
          <div className="flex flex-col gap-4">
            <TezMessageView
              kind="clarify"
              when={formatDateTime(SAMPLE_TIME, locale)}
              labels={labels}
              body={{ kind: 'clarify', question: t('client.tez.clarify', { a: options[0]!, b: options[1]! }) }}
              actions={{
                options: options.map((title) => ({
                  key: title,
                  title,
                  pick: (
                    <Button variant="secondary" aria-label={t('client.tez.pick', { title })}>
                      {t('client.tez.pickShort')}
                    </Button>
                  ),
                })),
                buttons: [
                  <Button key="staff" variant="secondary">
                    {t('client.tez.actions.needStaff')}
                  </Button>,
                ],
              }}
            />
            <TezMessageView
              kind="answer"
              when={formatDateTime(SAMPLE_TIME, locale)}
              labels={labels}
              body={{
                kind: 'answer',
                solution: { intro: t('client.tez.intro.likely_solution'), notes: [t('client.tez.machine')], title: options[1]!, locale, steps: <p>{t('dev.tez.steps')}</p>, link: null },
              }}
              actions={{
                buttons: [
                  <Button key="helped">{t('client.tez.actions.helped')}</Button>,
                  // Отправка видна только у нажатой кнопки, остальные не гаснут.
                  <Button key="not-helped" variant="secondary" disabled aria-busy>
                    {t('client.tez.actions.notHelped')}
                  </Button>,
                  <Button key="staff" variant="secondary">
                    {t('client.tez.actions.needStaff')}
                  </Button>,
                ],
              }}
            />
          </div>
        );
      },
    },
    {
      id: 'brand',
      title: t('dev.sections.brand'),
      body: () => (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-4">
            <Logo withProductName />
            <TezMark size={24} />
            <TezMark size={40} />
          </div>
          <div className="flex items-center gap-4 rounded-control bg-header p-3 text-header-foreground">
            <Logo onDark withProductName />
            <TezMark size={24} onDark />
            <TezMark size={40} onDark />
          </div>
        </div>
      ),
    },
    {
      // Чтение справки (веха K3, задача Б3; проход исправлений K3 и K4): строка выдачи поиска с разделом и датой, список
      // статей, постоянная пометка и форма оценки. Снимки витрины ловят изменения их вида.
      id: 'reader',
      title: t('dev.sections.reader'),
      body: () => (
        <div className="flex flex-col gap-3">
          <Alert tone="info" live={false}>
            {t('kbReader.article.machine')}
          </Alert>
          <div className="rounded-card border border-border bg-card">
            <ResultRow
              card={{ number: 12, slug: 'a12', title: t('dev.reader.title1'), summary: t('dev.reader.summary1'), locale, type: 'instruction', section: t('dev.reader.section'), updatedOn: '2026-11-02T09:00:00.000Z' }}
              href="#reader"
              locale={locale}
              labels={{ updated: t.raw('kb.search.page.updated') as string }}
            />
          </div>
          <ArticleList testId="showcase-articles" items={[{ href: '#reader', title: t('dev.reader.title2'), summary: t('dev.reader.summary2') }]} />
          <FeedbackForm number={12} locale={locale} labels={readerFeedback} />
        </div>
      ),
    },
    {
      id: 'text',
      title: t('dev.sections.text'),
      body: () => (
        <div className="flex flex-col gap-2">
          {TEXT_SAMPLES.map(([lang, text]) => (
            <p key={lang} lang={lang}>
              {text}
            </p>
          ))}
          <p className="text-muted-foreground">{t('dev.numbers')}</p>
        </div>
      ),
    },
    ...(await moreSections(locale)),
  ];

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 p-4 tablet:p-6">
      <PageTitle>{t('dev.title')}</PageTitle>
      {sections
        .filter((section) => !only || section.id === only)
        .map((section) => (
          <section key={section.id} id={section.id} className="flex flex-col gap-3">
            <SectionTitle>{section.title}</SectionTitle>
            <div className="grid grid-cols-1 gap-4 laptop:grid-cols-2">
              {(['agent', 'client'] as const).map((zone) => (
                <div
                  key={zone}
                  data-zone={zone === 'client' ? 'client' : undefined}
                  className="flex min-w-0 flex-col gap-2 rounded-card border border-border bg-background p-3 text-base tablet:p-4"
                >
                  <Eyebrow>{t(`dev.zones.${zone}`)}</Eyebrow>
                  {section.body(zone)}
                </div>
              ))}
            </div>
          </section>
        ))}
    </main>
  );
}
