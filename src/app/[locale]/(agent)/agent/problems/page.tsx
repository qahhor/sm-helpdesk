import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { HDP_ERROR_CODES, isProblemWriter, PROBLEM_STATUSES, type ProblemStatus, problemRef } from '@/modules/hdp/api';
import { listProblemsPage } from '@/modules/hdp/api/problems';
import { Pagination } from '@/ui/components/Pagination';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { wholeListFooter } from '@/ui/components/list-footer';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ListPage } from '@/ui/components/ListPage';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { SectionTitle } from '@/ui/components/typography';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { listSpikes } from '@/modules/hda/api/agent-jobs';
import { createProblemAction } from './actions';
import { SpikesBlock } from './SpikesBlock';
import { PROBLEM_STATUS_TONE } from './status-tone';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.problems.title');

// Известные проблемы на рабочем месте (ТЗ 7.15, FR-ADM-12, FR-KP-10; план M5c, задача 2), образец "Список": статус,
// модуль, обращений, организаций, последнее появление, поиск по номеру и названию обычной формой GET. Открытые
// сверху. Создают проблему agent_l2, care, admin. Таблица прокручивается вбок внутри карточки (360, 768, 1280).
// Шаблон списка ListPage (план U1; решение 0303): всплески над списком, отбор в панели, создание под списком.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Search = { status?: string; module?: string; q?: string; after?: string };

export default async function AgentProblemsPage({ searchParams }: { searchParams: Promise<Search & { status?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.problems');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const rawStatus = firstParam(search.status) ?? '';
  const error = rawStatus.startsWith('error-') ? rawStatus.slice(6) : null;
  const status = rawStatus === 'active' || (PROBLEM_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as ProblemStatus | 'active') : undefined;
  const moduleId = UUID.test(firstParam(search.module) ?? '') ? firstParam(search.module) : undefined;
  const q = (firstParam(search.q) ?? '').trim().slice(0, 200);
  // Страницы по 50 по курсору (план HDP1, Г, М2); испорченный курсор: первая страница.
  const rawAfter = firstParam(search.after) ?? '';
  const after = /^\d{1,12}$/.test(rawAfter) ? rawAfter : undefined;
  const filter = { ...(status ? { status } : {}), ...(moduleId ? { moduleId } : {}), ...(q ? { q } : {}) };
  const { items: rows, next } = await listProblemsPage(staff, { ...filter, ...(after ? { after } : {}) });
  const pageHref = (cursor?: string) => {
    const query = new URLSearchParams({ ...(status ? { status } : {}), ...(moduleId ? { module: moduleId } : {}), ...(q ? { q } : {}), ...(cursor ? { after: cursor } : {}) }).toString();
    return query ? `/agent/problems?${query}` : '/agent/problems';
  };
  const modules = await listActiveModules(staff.actor, locale);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const canWrite = isProblemWriter(staff);
  const spikes = (await listSpikes(staff)).map((row) => ({ ...row, detectedOn: row.detectedOn.toISOString(), problemRef: row.problemNumber !== null ? problemRef(row.problemNumber) : null }));
  const when = (iso: string) => d.dateTime(new Date(iso));

  const filtered = Boolean(status || moduleId || q);

  return (
    <ListPage
      title={s('title')}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      notices={
        <>
          {error && <Alert tone="danger">{s(`errors.${(HDP_ERROR_CODES as readonly string[]).includes(error) ? error : 'forbidden'}`, { kinds: '' })}</Alert>}
          <SpikesBlock
            rows={spikes}
            canWrite={canWrite}
            labels={{
              title: s('spikes.title'),
              intro: s('spikes.intro'),
              counts: (row) => s('spikes.counts', { orgs: row.orgCount, tickets: row.ticketCount, minutes: row.windowMinutes, when: when(row.detectedOn) }),
              problem: s('spikes.problem'),
              create: s('spikes.create'),
              titleLabel: s('spikes.titleLabel'),
              defaultTitle: (row) => s('spikes.defaultTitle', { signature: row.signature.slice(0, 8) }),
            }}
          />
        </>
      }
      toolbar={
        <form method="get" aria-label={s('filters.label')}>
          <ListToolbar
            search={
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Label htmlFor="problems-q">{s('filters.q')}</Label>
                <Input id="problems-q" name="q" type="search" maxLength={200} defaultValue={q} />
              </div>
            }
            filters={
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="problems-status">{s('filters.status')}</Label>
                  <Select id="problems-status" name="status" defaultValue={status ?? ''}>
                    <option value="">{s('filters.any')}</option>
                    <option value="active">{s('filters.active')}</option>
                    {PROBLEM_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {s(`statuses.${value}`)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="problems-module">{s('filters.module')}</Label>
                  <Select id="problems-module" name="module" defaultValue={moduleId ?? ''}>
                    <option value="">{s('filters.any')}</option>
                    {modules.map((m) => (
                      <option key={m.moduleId} value={m.moduleId}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-3 self-end">
                  <SubmitButton variant="secondary">
                    {s('filters.apply')}
                  </SubmitButton>
                  {filtered && (
                    <Link href="/agent/problems" className="text-sm text-link underline-offset-2 hover:underline">
                      {c('list.resetFilters')}
                    </Link>
                  )}
                </div>
              </>
            }
          />
        </form>
      }
      pagination={
        next || after ? (
          <Pagination
            label={c('pagination.label')}
            labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            firstHref={after ? pageHref() : undefined}
            nextHref={next ? pageHref(next) : undefined}
          />
        ) : undefined
      }
      empty={
        rows.length === 0 ? (
          <EmptyState kind={filtered ? 'no-results' : 'empty'} title={s('empty')} text={s('emptyText')} {...(filtered ? { reset: { href: '/agent/problems', label: c('list.resetFilters') } } : {})} />
        ) : undefined
      }
      footer={
        canWrite ? (
          <Card>
            <CardHeader>
              <SectionTitle>{s('createTitle')}</SectionTitle>
            </CardHeader>
            <CardContent>
              <form action={createProblemAction} className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor="problem-new-title">{s('internalTitle')}</Label>
                  <Input id="problem-new-title" name="internalTitle" required maxLength={200} aria-describedby="problem-new-title-hint" />
                  <p id="problem-new-title-hint" className="text-xs text-muted-foreground">
                    {s('internalTitleHint')}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="problem-new-module">{s('fields.module')}</Label>
                  <Select id="problem-new-module" name="moduleId" defaultValue="">
                    <option value="">{s('fields.noModule')}</option>
                    {modules.map((m) => (
                      <option key={m.moduleId} value={m.moduleId}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <SubmitButton>{s('create')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        ) : undefined
      }
    >
      <TableFrame label={s('title')} footer={next || after ? undefined : await wholeListFooter(rows.length)}>
        <Table aria-label={s('title')} data-testid="agent-problems">
          <THead>
            <tr>
              {(['number', 'title', 'status', 'module', 'tickets', 'orgs', 'lastSeen'] as const).map((column) => (
                <Th key={column}>{s(`columns.${column}`)}</Th>
              ))}
            </tr>
          </THead>
          <tbody>
            {rows.map((row) => (
              <Tr key={row.problemId} data-problem={row.number}>
                <Td className="whitespace-nowrap">
                  <Link href={`/agent/problems/${row.number}`} className="font-semibold text-link underline-offset-2 hover:underline">
                    {problemRef(row.number)}
                  </Link>
                </Td>
                <Td className="min-w-48 break-words">{row.internalTitle}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <StatusLabel tone={PROBLEM_STATUS_TONE[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>
                    {row.showToClients && <StatusLabel tone="teal">{s('shown')}</StatusLabel>}
                    {row.kind === 'outage' && <StatusLabel tone="danger">{s('outage.label')}</StatusLabel>}
                  </span>
                </Td>
                <Td>{row.moduleId ? (moduleName.get(row.moduleId) ?? '') : ''}</Td>
                <Td className="tabular-nums">{row.ticketCount}</Td>
                <Td className="tabular-nums">{row.orgCount}</Td>
                <Td className="whitespace-nowrap">{row.lastSeenOn ? d.dateTime(row.lastSeenOn) : s('info.never')}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
