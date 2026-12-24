import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { siteVisitors } from '@/modules/hdh/api/visitor-staff';
import { canWriteTickets, listUnidentified } from '@/modules/hdt/api';
import { requireStaffActor, searchOrganizations } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { cn } from '@/ui/cn';
import { Pagination } from '@/ui/components/Pagination';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { BindPanel } from './BindPanel';
import { formatTicketRef } from '@/lib/ticket-ref';

export const generateMetadata = localizedTitle('agent.queues.unidentified.title');

// "Неопознанные" (FR-EM-04, решения 12-14 вехи M4): письма с адресов, которых портал не узнал. Слева список (номер,
// от кого, тема, срок привязки), справа панель привязки выбранного письма. Посетитель чата на сайте (веха C4, решение
// 8 плана C4): имя, телефон и метка "Чат на сайте" вместо адреса.

type Search = { number?: string; q?: string; page?: string; done?: string; error?: string };

const DONE = ['bound', 'boundNoInvite', 'boundVisitor', 'notClient', 'spam', 'spamVisitor'] as const;
const ERRORS = ['forbidden', 'not_found', 'transition_refused', 'invalid_input'] as const;

export default async function UnidentifiedPage({ searchParams }: { searchParams: Promise<Search> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const d = await getDates();
  const params = await searchParams;
  const page = Math.max(1, Math.min(1000, Number(params.page) || 1));
  const { items, count, hasMore } = await listUnidentified(staff, { page, q:find });
  const visitors = await siteVisitors(staff, items.map((item) => item.authorId));
  const selected = items.find((item) => String(item.number) === params.number) ?? null;
  const canWrite = canWriteTickets(staff.actor.staffRole);
  const q = params.q?.trim().slice(0, 100) ?? '';
  const search = selected && canWrite && q ? await searchOrganizations(staff, { query: q }) : null;
  const found = search?.items ?? null;
  const done = DONE.find((code) => code === params.done);
  const error = params.error ? (ERRORS.find((code) => code === params.error) ?? 'other') : null;
  const c = await getTranslations('common');
  // Страница списка остаётся во всех ссылках и формах (HDH1, У1; решение 0600): выбор письма, поиск организации и
  // итог действия не возвращают на первую страницу. Якорь #bind ведёт к панели привязки на узком экране.
  const pageOf = (n: number) => (n > 1 ? `page=${n}` : '');
  const hrefOf = (query: { number?: number; page: number }) => {
    const parts = [query.number !== undefined ? `number=${query.number}` : '', pageOf(query.page),find ? 'find=' + encodeURIComponent(find) : ''].filter(Boolean);
    return `/agent/queues/unidentified${parts.length > 0 ? `?${parts.join('&')}` : ''}${query.number !== undefined ? '#bind' : ''}`;
  };

  return (
    <>
      <PageHeader
        title={t('queues.unidentified.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: '/agent/queues' }, { label: t('queues.unidentified.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
        <SearchField q={find} name="find" />
      <div className="flex flex-col gap-3">
        <p className="max-w-3xl text-secondary-foreground">{t('queues.unidentified.intro')}</p>
        {/* Итог действия получает фокус (HDT2, И18): программа экранного доступа читает его после перехода. */}
        {(done || error) && (
          <FocusNotice className="flex flex-col gap-2">
            {done && <Alert tone={done === 'boundNoInvite' ? 'info' : 'success'}>{t(`queues.unidentified.done.${done}`)}</Alert>}
            {error && <Alert tone="danger">{t(`queues.unidentified.errors.${error}`)}</Alert>}
          </FocusNotice>
        )}
        {count === 0 ? (
          <Card>
            <EmptyState title={t('queues.unidentified.emptyTitle')} text={t('queues.unidentified.emptyText')} />
          </Card>
        ) : (
          <div className="grid gap-4 laptop:grid-cols-2">
            <Card>
              <CardContent className="pt-6">
                <ul className="flex flex-col divide-y divide-border" aria-label={t('queues.unidentified.listLabel')}>
                  {items.map((item) => (
                    <li key={item.number} data-number={item.number}>
                      <Link
                        href={hrefOf({ number: item.number, page })}
                        aria-current={selected?.number === item.number ? 'true' : undefined}
                        className={cn('flex flex-col gap-1 rounded-control px-2 py-3 text-sm hover:bg-card-soft', selected?.number === item.number && 'bg-card-soft')}
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-link">{formatTicketRef(item.number)}</span>
                          {visitors.has(item.authorId) ? (
                            <>
                              <StatusLabel tone="gray">{t('queues.unidentified.siteChat')}</StatusLabel>
                              <span className="break-all">{visitors.get(item.authorId)?.name}</span>
                            </>
                          ) : (
                            <span className="break-all">{item.fromAddress ?? ''}</span>
                          )}
                          <span className="text-muted-foreground">{d.dateTime(item.createdOn)}</span>
                        </span>
                        <span className={cn('text-xs', item.bindLate ? 'text-destructive-on-bg' : 'text-muted-foreground')}>
                          {t(item.bindLate ? 'queues.unidentified.bindLate' : 'queues.unidentified.bindDue', { time: d.dateTime(item.bindDueOn) })}
                        </span>
                        <span className="break-words">{item.title}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {(page > 1 || hasMore) && (
                  <div className="pt-3">
                    <Pagination
                      label={c('pagination.label')}
                      labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
                      firstHref={page > 2 ? hrefOf({ page: 1 }) : undefined}
                      prevHref={page > 1 ? hrefOf({ page: page - 1 }) : undefined}
                      nextHref={hasMore ? hrefOf({ page: page + 1 }) : undefined}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
            {selected ? (
              <BindPanel item={selected} visitor={visitors.get(selected.authorId) ?? null} q={q} found={found} tooShort={search?.searchTooShort ?? false} canWrite={canWrite} page={page} />
            ) : (
              <Card>
                <CardContent className="pt-6 text-sm text-secondary-foreground">{t('queues.unidentified.choose')}</CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </>
  );
}
