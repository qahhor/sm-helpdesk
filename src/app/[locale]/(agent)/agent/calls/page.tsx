import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { CALLS_PAGE_SIZE, type CallFilter, listCalls } from '@/modules/hdh/api/calls';
import { callMediaOf, type CallMediaView, mediaAccess } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { listFooter } from '@/ui/components/list-footer';
import { listRange } from '@/ui/hotkeys/rows';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { FilterChips } from '@/ui/components/FilterChips';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { bindFromListAction } from './actions';
import { EmptyState } from '@/ui/components/EmptyState';
import { ListPage } from '@/ui/components/ListPage';
import { Pagination } from '@/ui/components/Pagination';
import { TicketRef } from '@/ui/components/TicketRef';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.calls.title');

// Раздел "Звонки" (веха C6; ТЗ 19.14, 19.15; план C6, решение 9; решение 0271): звонки АТС за 30 дней, свежие сверху.
// Отборы: все, пропущенные, не разобраны после разговора, мои. Номер здесь целиком: перезвонить вручную, пока звонок
// из обращения не подключён у АТС (ответ владельца 0271, п. 2). Клиент этого раздела не видит.
// Шаблон списка ListPage (план U1, решение 6; решение 0303): отборы быстрыми фильтрами, таблица DataTable, страницы
// одной схемой Pagination.

const FILTERS: CallFilter[] = ['all', 'missed', 'unbound', 'mine'];

const duration = (s: number | null) => (s === null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

const RESULTS = new Set(['already_bound', 'not_found', 'invalid_input', 'call_in_progress', 'forbidden']);

export default async function CallsPage({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const t = await getTranslations('agent.calls');
  const a = await getTranslations('agent');
  const c = await getTranslations('common');
  const d = await getDates();
  const params = await searchParams;
  const filter = FILTERS.find((f) => f === params.filter) ?? 'all';
  const page = Math.min(Math.max(Number(params.page) || 1, 1), 100);
  const { rows, hasMore } = await listCalls(staff, { filter, page });
  // Записи и расшифровка (веха C7): столбец только при включённой настройке, иначе раздел как в C6.
  const access = await mediaAccess(staff);
  const withMedia = access.recording || access.transcription;
  const media: Map<string, CallMediaView> = withMedia ? await callMediaOf(staff, rows.map((r) => r.callId)) : new Map();
  const mediaLabel = (m: CallMediaView | undefined) => (m?.transcript ? t(`media.states.${m.transcript}`) : m?.recording ? t('media.hasRecording') : t('media.open'));
  const pageHref = (target: number) => `/agent/calls?${new URLSearchParams({ ...(filter === 'all' ? {} : { filter }), ...(target > 1 ? { page: String(target) } : {}) })}`.replace(/\?$/, '');
  return (
    <ListPage
      title={t('title')}
      breadcrumbs={[{ label: a('nav.groups.work') }, { label: t('title') }]}
      breadcrumbsLabel={a('breadcrumbs')}
      intro={<p>{t('intro')}</p>}
      notices={
        <>
          {params.done === 'bound' && <Alert tone="success">{t('bound')}</Alert>}
          {params.error && RESULTS.has(params.error) && <Alert tone="danger">{t(`card.errors.${params.error}`)}</Alert>}
        </>
      }
      toolbar={
        <FilterChips
          label={t('filters.label')}
          current={filter}
          items={FILTERS.map((f) => ({ key: f, href: f === 'all' ? '/agent/calls' : `/agent/calls?filter=${f}`, label: t(`filters.${f}`) }))}
        />
      }
      empty={rows.length === 0 ? <EmptyState title={t('empty')} text={t('emptyText')} heading="h2" /> : undefined}
      pagination={
        <Pagination
          label={t('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          prevHref={page > 1 ? pageHref(page - 1) : undefined}
          nextHref={hasMore ? pageHref(page + 1) : undefined}
        />
      }
    >
      <TableFrame label={t('caption')} footer={await listFooter(listRange(page, CALLS_PAGE_SIZE, rows.length))}>
        <Table data-calls-table="">
          <caption className="sr-only">{t('caption')}</caption>
          <THead>
            <tr>
              <Th>{t('columns.time')}</Th>
              <Th>{t('columns.direction')}</Th>
              <Th>{t('columns.number')}</Th>
              <Th>{t('columns.status')}</Th>
              <Th>{t('columns.duration')}</Th>
              <Th>{t('columns.extension')}</Th>
              <Th>{t('columns.ticket')}</Th>
              {withMedia && <Th>{t('media.column')}</Th>}
            </tr>
          </THead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.callId} data-call-row={r.status}>
                <Td className="whitespace-nowrap">{d.dateTime(r.startedOn)}</Td>
                <Td>{t(`direction.${r.direction}`)}</Td>
                <Td className="whitespace-nowrap tabular-nums">{r.number ?? t('hidden')}</Td>
                <Td>
                  {t(`status.${r.status}`)}
                  {r.outcome === 'not_client' && <span className="text-muted-foreground"> · {t('notClient')}</span>}
                  {r.outcome === null && r.ticketNumber === null && (r.status === 'ended' || r.status === 'answered') && <span className="font-semibold"> · {t('unbound')}</span>}
                </Td>
                <Td className="tabular-nums">{duration(r.durationS)}</Td>
                <Td>{r.extension ?? ''}</Td>
                <Td>
                  {r.ticketNumber ? (
                    <TicketRef number={r.ticketNumber} />
                  ) : r.outcome === null && r.status === 'ended' ? (
                    <details data-call-row-bind="">
                      <summary className="cursor-pointer text-link">{t('handle')}</summary>
                      <div className="mt-2 flex flex-col gap-2">
                        <form action={bindFromListAction} className="flex flex-wrap items-end gap-2">
                          <input type="hidden" name="callId" value={r.callId} />
                          <div className="flex flex-col gap-1">
                            <Label htmlFor={`bind-${r.callId}`}>{t('card.ticketNumber')}</Label>
                            <Input id={`bind-${r.callId}`} name="ticketNumber" inputMode="numeric" required className="w-32" />
                          </div>
                          <SubmitButton variant="secondary" size="small">
                            {t('link')}
                          </SubmitButton>
                        </form>
                        <div className="flex flex-wrap gap-2">
                          <Link href={`/agent/tickets/new?call=${r.callId}`} className="text-link underline-offset-2 hover:underline">
                            {t('card.newTicket')}
                          </Link>
                          <form action={bindFromListAction}>
                            <input type="hidden" name="callId" value={r.callId} />
                            <input type="hidden" name="notClient" value="1" />
                            <SubmitButton variant="ghost" size="small">
                              {t('card.notClient')}
                            </SubmitButton>
                          </form>
                        </div>
                      </div>
                    </details>
                  ) : null}
                </Td>
                {withMedia && (
                  <Td className="whitespace-nowrap" data-call-media-cell="">
                    {media.has(r.callId) || r.status === 'ended' ? (
                      // Видимый текст ссылки входит в её имя, время звонка только дополнением для чтения с экрана (WCAG 2.5.3).
                      <Link href={`/agent/calls/${r.callId}`} className="text-link underline-offset-2 hover:underline">
                        {mediaLabel(media.get(r.callId))}
                        <span className="sr-only">{t('media.rowContext', { time: d.dateTime(r.startedOn) })}</span>
                      </Link>
                    ) : null}
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
