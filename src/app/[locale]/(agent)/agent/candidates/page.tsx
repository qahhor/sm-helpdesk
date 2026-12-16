import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { canWorkCandidates, isCandidateCursor, listCandidates } from '@/modules/hda/api/candidate-actions';
import { CANDIDATE_STATUSES, type CandidateStatus } from '@/modules/hda/api/constants';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';

import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.candidates.title');

// Очередь кандидатов в решения (ТЗ 8.12 "Кандидаты", FR-CAND-04; план M5c, задача 10): по умолчанию новые, больше
// источников и организаций сверху, фильтр модуля и поиск обычной формой GET. Видят сотрудники с правом на очередь (уровень во "Внутреннем").
// Кандидат не в поиске решений и не у клиентов. Таблица прокручивается вбок внутри карточки (360, 768, 1280).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AgentCandidatesPage({ searchParams }: { searchParams: Promise<{ status?: string; module?: string; q?: string; after?: string }> }) {
  const staff = await requireStaffActor();
  // Право на очередь идёт от уровня во "Внутреннем", а не от роли (волна W15, решения 0221 и 0224). Нет права: как нет страницы.
  if (!(await canWorkCandidates(staff))) notFound();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.candidates');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const rawStatus = firstParam(search.status) ?? '';
  const status = (CANDIDATE_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as CandidateStatus) : 'new';
  const moduleId = UUID.test(firstParam(search.module) ?? '') ? firstParam(search.module) : undefined;
  const q = (firstParam(search.q) ?? '').trim().slice(0, 200);
  const after = firstParam(search.after);
  const filters = { status, ...(moduleId ? { moduleId } : {}), ...(q ? { q } : {}) };
  const { rows, next } = await listCandidates(staff, { ...filters, ...(isCandidateCursor(after) ? { after } : {}) });
  const pageHref = (cursor?: string) => `/agent/candidates?${new URLSearchParams({ ...(status !== 'new' ? { status } : {}), ...(moduleId ? { module: moduleId } : {}), ...(q ? { q } : {}), ...(cursor ? { after: cursor } : {}) }).toString()}`;
  const modules = await listActiveModules(staff.actor, locale);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <div className="flex flex-col gap-4">
        <p className="text-secondary-foreground">{s('intro')}</p>
        <form method="get" className="flex flex-wrap items-end gap-3" aria-label={s('filters.label')}>
          <div className="flex flex-col gap-1">
            <Label htmlFor="candidates-status">{s('filters.status')}</Label>
            <Select id="candidates-status" name="status" defaultValue={status}>
              {CANDIDATE_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {s(`statuses.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="candidates-module">{s('filters.module')}</Label>
            <Select id="candidates-module" name="module" defaultValue={moduleId ?? ''}>
              <option value="">{s('filters.any')}</option>
              {modules.map((m) => (
                <option key={m.moduleId} value={m.moduleId}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="candidates-q">{s('filters.q')}</Label>
            <Input id="candidates-q" name="q" type="search" maxLength={200} defaultValue={q} />
          </div>
          <SubmitButton variant="secondary">
            {s('filters.apply')}
          </SubmitButton>
        </form>
        {rows.length === 0 ? (
          <Card>
            <EmptyState title={s('empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <Table aria-label={s('title')} data-testid="agent-candidates">
              <THead>
                <tr>
                  {(['title', 'module', 'sources', 'orgs', 'created'] as const).map((column) => (
                    <Th key={column}>
                      {s(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {rows.map((row) => (
                  <Tr key={row.candidateId}>
                    <Td className="break-words">
                      <Link href={`/agent/candidates/${row.candidateId}`} className="text-link underline underline-offset-2">
                        {row.title}
                      </Link>
                    </Td>
                    <Td>{row.moduleId ? (moduleName.get(row.moduleId) ?? '') : ''}</Td>
                    <Td className="tabular-nums">{row.sourceCount}</Td>
                    <Td className="tabular-nums">{row.orgCount}</Td>
                    <Td className="whitespace-nowrap">{d.date(row.createdOn)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {/* Очередь страницами (HDA1, часть И, У7): к началу и следующие, фильтры сохраняются. */}
        {(after || next) && (
          <nav aria-label={s('pages')} className="flex flex-wrap gap-4 text-sm">
            {after && (
              <Link href={pageHref()} className="text-link underline underline-offset-2">
                {s('firstPage')}
              </Link>
            )}
            {next && (
              <Link href={pageHref(next)} className="text-link underline underline-offset-2" data-testid="candidates-next">
                {s('nextPage')}
              </Link>
            )}
          </nav>
        )}
      </div>
    </>
  );
}
