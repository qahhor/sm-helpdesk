import { ExternalLink, Lightbulb, Link2, MessagesSquare, Plus, TriangleAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { isDevelopmentRole } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { DEV_TASK_QUERY_MAX, listDevTasks } from '@/modules/hdw/api/dev-tasks';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { ListPage } from '@/ui/components/ListPage';
import { wholeListFooter } from '@/ui/components/list-footer';
import { Pagination } from '@/ui/components/Pagination';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { deskHref, deskParams, deskPath, failures, feedback, type Query, readDesk, sourceRef, taskId } from './desk';
import { StatusEditor, taskTone } from './StatusEditor';
import { TaskFilters } from './TaskFilters';
import { TaskPanel } from './TaskPanel';

export const generateMetadata = localizedTitle('agent.devTasks.title');

export default async function DevTasksPage({ searchParams }: { searchParams: Promise<Query> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.devTasks');
  const ui = await getTranslations('agent.devTasks.desk');
  const ticket = await getTranslations('agent.ticket.devTask');
  const d = await getDates();
  const search = await searchParams;
  const desk = readDesk(search);
  const { q, ...filter } = desk;
  const { items, counts, nextCursor } = await listDevTasks(staff, { ...filter, query: q });
  const task = taskId(firstParam(search.task));
  const changed = taskId(firstParam(search.changed));
  const after = taskId(firstParam(search.after));
  const find = (firstParam(search.find) ?? '').trim().slice(0, DEV_TASK_QUERY_MAX);
  const raw = firstParam(search.source) ?? '';
  const source = sourceRef(raw) ? raw.toUpperCase() : undefined;
  const canManage = isDevelopmentRole(staff.actor.staffRole);
  const create = canManage && firstParam(search.create) === '1' && !task;
  const done = feedback.find((v) => v === firstParam(search.done));
  const error = failures.find((v) => v === firstParam(search.error));
  const back = deskParams(desk).toString();
  const page = (cursor?: string) => deskHref({ ...desk, cursor });

  return (
    <ListPage
      title={s('title')}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      action={canManage && !create ? (
        <Link href={deskHref(desk, { create: '1' })} className={buttonVariants({ className: 'max-tablet:px-3' })} title={ui('add')}><Plus aria-hidden className="size-4" /><span className="max-tablet:sr-only">{ui('add')}</span></Link>
      ) : undefined}
      notices={
        <>
          {done && (
            <Alert tone="success">
              {done === 'status' ? s('done.status') : ui(`done.${done}`)}
              {done === 'status' && changed && !items.some((row) => row.devTaskId === changed) && (
                <Link href={deskHref(desk, { task: changed })} className="ms-2 font-medium text-link underline">{ui('openLinks')}</Link>
              )}
            </Alert>
          )}
          {error && <Alert tone="danger">{ui(`errors.${error}`)}</Alert>}
          {(create || task) && <TaskPanel staff={staff} desk={desk} task={task} after={after} find={find} source={source} />}
        </>
      }
      toolbar={<TaskFilters desk={desk} counts={counts} />}
      empty={!items.length ? (
        <EmptyState kind={back ? 'no-results' : 'empty'} title={back ? ui('noMatch') : s('empty')}
          text={back ? ui('tryAgain') : canManage ? ui('empty') : s('emptyText')}
          {...(back ? { reset: { href: deskPath, label: c('list.resetFilters') } } : {})} />
      ) : undefined}
      pagination={desk.cursor || nextCursor ? (
        <Pagination label={c('pagination.label')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          firstHref={desk.cursor ? page() : undefined} nextHref={nextCursor ? page(nextCursor) : undefined} />
      ) : undefined}
    >
      <TableFrame label={s('title')} className="@container" footer={desk.cursor || nextCursor ? undefined : await wholeListFooter(items.length)}>
        <Table aria-label={s('title')} data-testid="dev-tasks" className="@max-4xl:block">
          <THead className="@max-4xl:sr-only">
            <tr>
              <Th>{s('columns.task')}</Th>
              <Th>{s('columns.status')}</Th>
              <Th>{s('columns.links')}</Th>
              <Th>{s('columns.modified')}</Th>
              {canManage && <Th>{ui('actions')}</Th>}
            </tr>
          </THead>
          <tbody className="@max-4xl:block">
            {items.map((item) => {
              const href = deskHref(desk, { task: item.devTaskId });
              const modified = <time dateTime={item.modifiedOn.toISOString()} title={d.dateTime(item.modifiedOn)}>{d.calendar(item.modifiedOn)}</time>;
              return (
                <Tr key={item.devTaskId} selected={task === item.devTaskId} data-dev-task-row={item.externalId}
                  className="@max-4xl:grid @max-4xl:grid-cols-[minmax(0,1fr)_auto] @max-4xl:items-center @max-4xl:px-3 @max-4xl:py-3 @max-4xl:[&>td]:h-auto @max-4xl:[&>td]:p-0">
                  <Td className="w-full min-w-0 py-3 @max-4xl:col-span-2 @max-4xl:mb-2">
                    <Link href={href} className="rounded-control font-semibold wrap-anywhere hover:text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      {item.title || ticket('link', { ref: item.externalId })}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-secondary-foreground">
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 font-semibold wrap-anywhere text-link hover:underline">
                        {item.externalId}<ExternalLink aria-hidden className="size-3.5 shrink-0" /><span className="sr-only"> ({ticket('external')})</span>
                      </a>
                      <span>{ui(`options.${item.tracker}`)}</span>
                      <span className="ms-auto tabular-nums @4xl:hidden">{modified}</span>
                    </div>
                  </Td>
                  <Td className="min-w-0">
                    <div className="flex flex-col items-start gap-1">
                      <StatusLabel tone={taskTone[item.status]}>{ticket(`statuses.${item.status}`)}</StatusLabel>
                      {item.version && <span className="text-caption wrap-anywhere text-secondary-foreground">{ticket('version', { version: item.version })}</span>}
                    </div>
                  </Td>
                  <Td className="min-w-0">
                    <Link href={href} className="inline-flex min-h-control-small flex-wrap items-center gap-x-3 gap-y-1 rounded-control px-1 @4xl:min-w-24 @4xl:flex-nowrap text-sm font-medium tabular-nums text-link hover:bg-selected hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="sr-only">{ui('detail', { ref: item.externalId })} </span>
                      {([['tickets', MessagesSquare], ['problems', TriangleAlert], ['ideas', Lightbulb]] as const).map(([key, Icon]) => item[key] > 0 && (
                        <span key={key} className="inline-flex items-center gap-1" title={s(`links.${key}`, { count: item[key] })}>
                          <Icon aria-hidden className="size-4" /><span aria-hidden>{item[key]}</span>
                          <span className="sr-only">{s(`links.${key}`, { count: item[key] })}</span>
                        </span>
                      ))}
                      {!item.tickets && !item.problems && !item.ideas && <span className="inline-flex items-center gap-1 whitespace-nowrap text-caption"><Link2 aria-hidden className="size-4" />{ui('none')}</span>}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap text-caption text-secondary-foreground tabular-nums @max-4xl:hidden">{modified}</Td>
                  {canManage && <Td className="min-w-0 @max-4xl:col-span-2">
                    {item.tracker === 'manual' ? <StatusEditor item={item} back={back} /> : <span className="text-caption text-secondary-foreground">{s('synced')}</span>}
                  </Td>}
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
