import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { DEVELOPMENT_ROLES } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { DEV_TASK_QUERY_MAX, DEV_TASK_STATUSES, DEV_TASK_VERSION_MAX, type DevTaskStatus, listDevTasks } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ListPage } from '@/ui/components/ListPage';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { Select } from '@/ui/components/select';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { devTaskListStatusAction } from './actions';

export const generateMetadata = localizedTitle('agent.devTasks.title');

// "Задачи разработки" (HDW1, часть Е; решение 0580): все задачи портала одним списком для второй линии и руководителей.
// Открытые сверху, затем недавно изменённые, по 50 с листанием. В строке номер задачи внешней ссылкой, название, статус
// и версия, сколько привязано обращений, идей и проблем. Статус ручной задачи меняется в строке раскрытием, тем же
// действием, что на странице обращения: только роли FR-DEV. Задачу из таск-менеджера (режим API) не меняют.

const TONE: Record<DevTaskStatus, StatusTone> = { todo: 'gray', in_progress: 'blue', done: 'green', cancelled: 'orange' };
const STATES = ['all', 'open', 'closed'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ERRORS = new Set(['forbidden', 'not_found', 'not_manual', 'invalid_input']);

type Search = { state?: string | string[]; q?: string | string[]; cursor?: string | string[]; done?: string | string[]; error?: string | string[] };

export default async function DevTasksPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.devTasks');
  const ticket = await getTranslations('agent.ticket.devTask');
  const d = await getDates();
  const search = await searchParams;
  const state = STATES.find((item) => item === firstParam(search.state)) ?? 'all';
  const q = (firstParam(search.q) ?? '').trim().slice(0, DEV_TASK_QUERY_MAX);
  const cursorParam = firstParam(search.cursor);
  const cursor = cursorParam && UUID.test(cursorParam) ? cursorParam : null;
  const done = firstParam(search.done);
  const error = firstParam(search.error);
  const { items, nextCursor } = await listDevTasks(staff, { state, ...(q ? { query: q } : {}), cursor });
  const canManage = (DEVELOPMENT_ROLES as readonly string[]).includes(staff.actor.staffRole);
  const filtered = state !== 'all' || q !== '';
  /** Адрес списка с отбором: отбор переживает листание. */
  const href = (next: { cursor?: string | null } = {}) => {
    const params = new URLSearchParams();
    if (state !== 'all') params.set('state', state);
    if (q) params.set('q', q);
    if (next.cursor) params.set('cursor', next.cursor);
    const query = params.toString();
    return `/agent/dev-tasks${query ? `?${query}` : ''}`;
  };
  const links = (item: (typeof items)[number]) => {
    const parts = [
      item.tickets > 0 ? s('links.tickets', { count: item.tickets }) : null,
      item.ideas > 0 ? s('links.ideas', { count: item.ideas }) : null,
      item.problems > 0 ? s('links.problems', { count: item.problems }) : null,
    ].filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : s('links.none');
  };

  return (
    <ListPage
      title={s('title')}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      notices={
        <>
          {done === 'status' && <Alert tone="success">{s('done.status')}</Alert>}
          {error && <Alert tone="danger">{s(`errors.${ERRORS.has(error) ? error : 'invalid_input'}`)}</Alert>}
          <p className="text-secondary-foreground">{s('intro')}</p>
        </>
      }
      toolbar={
        <form method="get" aria-label={s('filters.label')}>
          <ListToolbar
            search={
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Label htmlFor="dev-tasks-q">{s('filters.query')}</Label>
                <Input id="dev-tasks-q" name="q" type="search" maxLength={DEV_TASK_QUERY_MAX} defaultValue={q} />
              </div>
            }
            filters={
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="dev-tasks-state">{s('filters.state')}</Label>
                  <Select id="dev-tasks-state" name="state" defaultValue={state}>
                    {STATES.map((value) => (
                      <option key={value} value={value}>
                        {s(`filters.${value}`)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-3 self-end">
                  <SubmitButton variant="secondary">{s('filters.apply')}</SubmitButton>
                  {filtered && (
                    <Link href="/agent/dev-tasks" className="text-sm text-link underline-offset-2 hover:underline">
                      {c('list.resetFilters')}
                    </Link>
                  )}
                </div>
              </>
            }
          />
        </form>
      }
      empty={
        items.length === 0 ? (
          <EmptyState kind={filtered ? 'no-results' : 'empty'} title={s('empty')} text={s('emptyText')} {...(filtered ? { reset: { href: '/agent/dev-tasks', label: c('list.resetFilters') } } : {})} />
        ) : undefined
      }
    >
      <TableFrame
        label={s('title')}
        footer={
          cursor || nextCursor ? (
            <div className="flex flex-wrap gap-4 px-3 py-2">
              {cursor && (
                <Link href={href()} className="text-sm text-link underline-offset-2 hover:underline">
                  {s('first')}
                </Link>
              )}
              {nextCursor && (
                <Link href={href({ cursor: nextCursor })} className="text-sm text-link underline-offset-2 hover:underline">
                  {s('next')}
                </Link>
              )}
            </div>
          ) : undefined
        }
      >
        <Table aria-label={s('title')} data-testid="dev-tasks">
          <THead>
            <tr>
              {(['task', 'status', 'links', 'modified', ...(canManage ? (['change'] as const) : [])] as const).map((column) => (
                <Th key={column}>{s(`columns.${column}`)}</Th>
              ))}
            </tr>
          </THead>
          <tbody>
            {items.map((item) => (
              <Tr key={item.devTaskId} data-dev-task-row={item.externalId}>
                <th scope="row" className="h-row min-w-48 px-3 py-2 text-start align-middle font-normal">
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="break-all font-semibold text-link underline-offset-2 hover:underline">
                    {item.externalId}
                    <span className="sr-only"> ({ticket('external')})</span>
                  </a>
                  {item.title && <span className="block break-words text-sm text-secondary-foreground">{item.title}</span>}
                </th>
                <Td>
                  <span className="flex flex-col items-start gap-1">
                    <StatusLabel tone={TONE[item.status]}>{ticket(`statuses.${item.status}`)}</StatusLabel>
                    {item.version && <span className="text-xs text-muted-foreground">{ticket('version', { version: item.version })}</span>}
                  </span>
                </Td>
                <Td className="tabular-nums">{links(item)}</Td>
                <Td className="whitespace-nowrap">{d.calendar(item.modifiedOn)}</Td>
                {canManage && (
                  <Td>
                    {item.tracker === 'manual' ? (
                      // Раскрытие без скрипта: форма статуса только у той строки, которую открыли.
                      <details className="group" data-dev-task-change>
                        <summary className="cursor-pointer text-sm text-link underline-offset-2 hover:underline" aria-label={s('changeOf', { ref: item.externalId })}>
                          {s('change')}
                        </summary>
                        <form action={devTaskListStatusAction} className="mt-2 flex flex-col gap-1">
                          <input type="hidden" name="devTaskId" value={item.devTaskId} />
                          <input type="hidden" name="state" value={state} />
                          <input type="hidden" name="q" value={q} />
                          <Label htmlFor={`status-${item.devTaskId}`}>{ticket('status')}</Label>
                          <Select id={`status-${item.devTaskId}`} name="status" defaultValue={item.status}>
                            {DEV_TASK_STATUSES.map((status) => (
                              <option key={status} value={status}>
                                {ticket(`statuses.${status}`)}
                              </option>
                            ))}
                          </Select>
                          <Label htmlFor={`version-${item.devTaskId}`}>{ticket('versionField')}</Label>
                          <Input id={`version-${item.devTaskId}`} name="version" maxLength={DEV_TASK_VERSION_MAX} defaultValue={item.version ?? ''} placeholder={ticket('versionPlaceholder')} />
                          <SubmitButton variant="secondary" size="small" className="self-start">
                            {s('save')}
                          </SubmitButton>
                        </form>
                      </details>
                    ) : (
                      <span className="text-xs text-muted-foreground">{s('synced')}</span>
                    )}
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
