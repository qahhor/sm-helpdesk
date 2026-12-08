import { localizedTitle } from '@/i18n/page-metadata';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { BOARD_QUERY_MAX, IDEA_STATUSES, type IdeaStatus, ideaRef } from '@/modules/hdi/api/constants';
import { isHdiError } from '@/modules/hdi/api/errors';
import { type PendingComment, pendingComments } from '@/modules/hdi/api/comments';
import { type StaffIdeaListRow, staffIdeaList } from '@/modules/hdi/api/staff';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { firstParam } from '@/lib/search-params';
import { Button } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ListPage } from '@/ui/components/ListPage';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { Pagination } from '@/ui/components/Pagination';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { IDEA_STATUS_TONE } from '../../../idea-status';

export const generateMetadata = localizedTitle('agent.ideas.title');

// Идеи на рабочем месте (ТЗ 8.11, FR-IDEA-15; план M7, задача 6), образец "Список": вкладки "Модерация" (от старых к
// новым), "Все" (фильтры статуса, модуля, организации и поиск по заголовку обычной формой GET). Организация автора
// видна сотрудникам всегда. Таблица прокручивается вбок внутри карточки, страница нет (360, 768, 1280).
// Шаблон списка ListPage (план U1; решение 0303): вкладки списка, отбор в панели, таблица DataTable, "Дальше" по курсору.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABS = ['moderation', 'all', 'comments'] as const;
type Tab = (typeof TABS)[number];
type Search = { tab?: string; status?: string; module?: string; org?: string; q?: string; after?: string };

export default async function AgentIdeasPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.ideas');
  const ci = await getTranslations('client.ideas');
  const locale = await getLocale();
  const format = await getFormatter();
  const d = await getDates();
  const search = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(firstParam(search.tab) ?? '') ? (firstParam(search.tab) as Tab) : 'moderation';
  const status = (IDEA_STATUSES as readonly string[]).includes(firstParam(search.status) ?? '') ? (firstParam(search.status) as IdeaStatus) : undefined;
  const moduleId = UUID.test(firstParam(search.module) ?? '') ? firstParam(search.module) : undefined;
  const org = (firstParam(search.org) ?? '').trim().slice(0, BOARD_QUERY_MAX);
  const q = (firstParam(search.q) ?? '').trim().slice(0, BOARD_QUERY_MAX);
  const after = Number(firstParam(search.after));
  let page: { items: StaffIdeaListRow[]; next: number | null } = { items: [], next: null };
  const comments: PendingComment[] = tab === 'comments' ? await pendingComments(staff) : [];
  try {
    if (tab !== 'comments')
      page = await staffIdeaList(
      staff,
      tab === 'moderation'
        ? { tab }
        : { tab, ...(status ? { status } : {}), ...(moduleId ? { moduleId } : {}), ...(org ? { org } : {}), ...(q ? { q } : {}), ...(Number.isSafeInteger(after) && after > 0 ? { after } : {}) },
    );
  } catch (error) {
    if (!isHdiError(error)) throw error;
  }
  const modules = await listActiveModules(staff.actor, locale);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const next =
    page.next !== null
      ? `/agent/ideas?${new URLSearchParams({ tab, ...(status ? { status } : {}), ...(moduleId ? { module: moduleId } : {}), ...(org ? { org } : {}), ...(q ? { q } : {}), after: String(page.next) })}`
      : null;

  const filtered = tab === 'all' && Boolean(status || moduleId || org || q);

  return (
    <ListPage
      title={s('title')}
      breadcrumbs={[{ label: t('nav.groups.clients') }, { label: s('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      tabs={
        <nav aria-label={s('tabsLabel')} className="flex flex-wrap gap-2">
          {TABS.map((value) => (
            <Link
              key={value}
              href={`/agent/ideas?tab=${value}`}
              aria-current={value === tab ? 'page' : undefined}
              className={`inline-flex min-h-control items-center rounded-chip border px-4 text-sm font-medium ${value === tab ? 'border-primary bg-selected text-selected-foreground' : 'border-border bg-card text-foreground hover:bg-card-soft'}`}
            >
              {s(`tabs.${value}`)}
            </Link>
          ))}
          <Link
            href="/agent/ideas/cycles"
            className="inline-flex min-h-control items-center rounded-chip border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-card-soft"
          >
            {s('cycles.title')}
          </Link>
        </nav>
      }
      toolbar={
        tab === 'all' ? (
          <form method="get" aria-label={s('filters.label')}>
            <input type="hidden" name="tab" value="all" />
            <ListToolbar
              search={
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor="ideas-q">{s('filters.q')}</Label>
                  <Input id="ideas-q" name="q" type="search" maxLength={BOARD_QUERY_MAX} defaultValue={q} />
                </div>
              }
              filters={
                <>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="ideas-status">{s('filters.status')}</Label>
                    <Select id="ideas-status" name="status" defaultValue={status ?? ''}>
                      <option value="">{s('filters.any')}</option>
                      {IDEA_STATUSES.map((value) => (
                        <option key={value} value={value}>
                          {ci(`statuses.${value}`)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="ideas-module">{s('filters.module')}</Label>
                    <Select id="ideas-module" name="module" defaultValue={moduleId ?? ''}>
                      <option value="">{s('filters.any')}</option>
                      {modules.map((m) => (
                        <option key={m.moduleId} value={m.moduleId}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="ideas-org">{s('filters.org')}</Label>
                    <Input id="ideas-org" name="org" maxLength={BOARD_QUERY_MAX} defaultValue={org} />
                  </div>
                  <div className="flex items-center gap-3 self-end">
                    <Button type="submit" variant="secondary">
                      {s('filters.apply')}
                    </Button>
                    {filtered && (
                      <Link href="/agent/ideas?tab=all" className="text-sm text-link underline-offset-2 hover:underline">
                        {c('list.resetFilters')}
                      </Link>
                    )}
                  </div>
                </>
              }
            />
          </form>
        ) : undefined
      }
      empty={
        tab === 'comments' ? (
          comments.length === 0 ? (
            <EmptyState title={s('empty.comments')} text={s('emptyText')} />
          ) : undefined
        ) : page.items.length === 0 ? (
          <EmptyState kind={filtered ? 'no-results' : 'empty'} title={s(`empty.${tab}`)} text={s('emptyText')} {...(filtered ? { reset: { href: '/agent/ideas?tab=all', label: c('list.resetFilters') } } : {})} />
        ) : undefined
      }
      pagination={
        next ? (
          <Pagination
            label={c('pagination.label')}
            labels={{ prev: c('pagination.prev'), next: s('more'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            firstHref={after > 0 ? `/agent/ideas?${new URLSearchParams({ tab, ...(status ? { status } : {}), ...(moduleId ? { module: moduleId } : {}), ...(org ? { org } : {}), ...(q ? { q } : {}) })}` : undefined}
            nextHref={next}
          />
        ) : undefined
      }
    >
      {tab === 'comments' ? (
        <TableFrame label={s('tabs.comments')}>
          <Table aria-label={s('tabs.comments')} data-testid="agent-idea-comments">
            <THead>
              <tr>
                {(['idea', 'author', 'text', 'created'] as const).map((column) => (
                  <Th key={column}>{s(`comments.${column}`)}</Th>
                ))}
              </tr>
            </THead>
            <tbody>
              {comments.map((comment) => (
                <Tr key={comment.commentId}>
                  <Td className="whitespace-nowrap">
                    <Link href={`/agent/ideas/${comment.ideaNumber}#idea-comments`} className="font-semibold text-link underline-offset-2 hover:underline">
                      {ideaRef(comment.ideaNumber)}
                    </Link>
                  </Td>
                  <Td>{comment.authorName}</Td>
                  <Td className="min-w-48 whitespace-pre-wrap break-words">{comment.body}</Td>
                  <Td className="whitespace-nowrap">{d.dateTime(comment.createdOn)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      ) : (
        <TableFrame label={s(`tabs.${tab}`)}>
          <Table aria-label={s(`tabs.${tab}`)} data-testid="agent-ideas">
            <THead>
              <tr>
                {(['number', 'title', 'org', 'module', 'status', 'votes', 'comments', 'created'] as const).map((column) => (
                  <Th key={column}>{s(`columns.${column}`)}</Th>
                ))}
              </tr>
            </THead>
            <tbody>
              {page.items.map((row) => (
                <Tr key={row.ideaId} data-idea={row.number}>
                  <Td className="whitespace-nowrap tabular-nums">{ideaRef(row.number)}</Td>
                  <th scope="row" className="h-row min-w-48 px-3 py-2 text-start align-middle font-normal">
                    <Link href={`/agent/ideas/${row.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline" lang={row.locale}>
                      {row.title}
                    </Link>
                    <span className="block text-secondary-foreground">{row.authorName}</span>
                  </th>
                  <Td>{row.orgName}</Td>
                  <Td>{row.moduleId ? (moduleName.get(row.moduleId) ?? '') : ''}</Td>
                  <Td>
                    <StatusLabel tone={IDEA_STATUS_TONE[row.status]}>{ci(`statuses.${row.status}`)}</StatusLabel>
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums">{s('votesCell', { votes: row.voteCount, orgs: row.orgCount })}</Td>
                  <Td className="tabular-nums">{format.number(row.commentCount)}</Td>
                  <Td className="whitespace-nowrap">{d.dateTime(row.createdOn)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      )}
    </ListPage>
  );
}
