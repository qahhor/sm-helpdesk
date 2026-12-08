import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { GAP_PERIODS, GAP_STATUSES, GAPS_LIST_MAX, type GapPeriod, gapRights, type GapSource, gapSources, type GapStatus, listGaps } from '@/modules/hdk/api/gaps';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { draftFromGapAction, setGapStatusAction } from './actions';

export const generateMetadata = localizedTitle('agent.kb.gaps.title');

// "Пробелы в знаниях" (веха K4, задача 5; KB-26, SK4 шаг 5; ТЗ 18.9, строки 4598-4612, образец "Список"; решение
// 0235). Темы, по которым клиенты не нашли ответа, по частоте: фильтры источника, модуля, периода и состояния обычной
// формой GET. Список видит сотрудник с уровнем 2 хотя бы в одном пространстве; "Создать" и "Не нужно" есть у уровня 3.
// Права, данные и журнал проверяет модуль hdk. Кеша нет: страница читает базу на каждый запрос. Темы из заголовков
// обращений (источники ticket и ai_handoff) и фильтр по ним есть только у того, кто ведёт обращения (решение 0234).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DONE = ['closed', 'open'];
const ERRORS = ['forbidden', 'not_found', 'invalid_input', 'conflict'];

type Query = { source?: string; module?: string; period?: string; status?: string; done?: string; error?: string };

export default async function KbGapsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const g = await getTranslations('agent.kb.gaps');
  const d = await getDates();
  const locale = await getLocale();
  const [rights, sources] = await Promise.all([gapRights(staff), gapSources(staff)]);
  const header = <PageHeader title={g('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: g('kb'), href: '/agent/kb' }, { label: g('title') }]} breadcrumbsLabel={t('breadcrumbs')} />;
  if (!rights.read) {
    return (
      <>
        {header}
        <Alert tone="info">{g('forbidden')}</Alert>
      </>
    );
  }

  const source = (sources as readonly string[]).includes(query.source ?? '') ? (query.source as GapSource) : undefined;
  const moduleId = query.module && UUID.test(query.module) ? query.module : undefined;
  const period = (GAP_PERIODS as readonly number[]).includes(Number(query.period)) ? (Number(query.period) as GapPeriod) : 30;
  const status = (GAP_STATUSES as readonly string[]).includes(query.status ?? '') ? (query.status as GapStatus) : 'open';
  const [rows, modules] = await Promise.all([
    listGaps(staff, { ...(source ? { source } : {}), ...(moduleId ? { moduleId } : {}), periodDays: period, status }),
    listActiveModules(staff.actor, locale),
  ]);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  // Фильтры для возврата после действия: действие вернёт на тот же список.
  const back = new URLSearchParams();
  if (source) back.set('source', source);
  if (moduleId) back.set('module', moduleId);
  if (period !== 30) back.set('period', String(period));
  if (status !== 'open') back.set('status', status);

  return (
    <>
      {header}
      <SectionNav {...await kbSectionNav(staff, 'gaps')}>
      <div className="flex flex-col gap-4" data-testid="kb-gaps">
        <p className="max-w-prose text-secondary-foreground">{g('intro')}</p>
        {DONE.includes(query.done ?? '') && <Alert tone="success">{g(`done.${query.done}`)}</Alert>}
        {ERRORS.includes(query.error ?? '') && <Alert tone="danger">{g(`errors.${query.error}`)}</Alert>}
        <form method="get" role="search" aria-label={g('filters.label')} className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-5" data-testid="kb-gaps-filters">
          <div className="flex flex-col gap-1">
            <Label htmlFor="gaps-source">{g('filters.source')}</Label>
            <Select id="gaps-source" name="source" defaultValue={source ?? ''}>
              <option value="">{g('filters.any')}</option>
              {sources.map((value) => (
                <option key={value} value={value}>
                  {g(`sources.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="gaps-module">{g('filters.module')}</Label>
            <Select id="gaps-module" name="module" defaultValue={moduleId ?? ''}>
              <option value="">{g('filters.any')}</option>
              {modules.map((m) => (
                <option key={m.moduleId} value={m.moduleId}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="gaps-period">{g('filters.period')}</Label>
            <Select id="gaps-period" name="period" defaultValue={String(period)}>
              {GAP_PERIODS.map((value) => (
                <option key={value} value={value}>
                  {g(`periods.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="gaps-status">{g('filters.status')}</Label>
            <Select id="gaps-status" name="status" defaultValue={status}>
              {GAP_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {g(`statuses.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end">
            <Button type="submit" variant="secondary">
              {g('filters.apply')}
            </Button>
          </div>
        </form>
        {!rights.decide && <p className="text-sm text-secondary-foreground">{g('readOnly')}</p>}
        {rows.length === 0 ? (
          <p className="text-secondary-foreground">{g('empty')}</p>
        ) : (
          <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-label={g('tableLabel')}>
            <table className="w-full text-sm" aria-label={g('tableLabel')}>
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {g('columns.topic')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {g('columns.source')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {g('columns.count')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {g('columns.lastSeen')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {g('columns.action')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.gapId} data-gap={row.gapId} className="border-b border-border align-top last:border-b-0">
                    <th scope="row" className="px-3 py-3 text-start font-normal">
                      <span className="flex flex-col gap-1">
                        <span className="break-words font-semibold" lang={row.locale} data-topic>
                          {row.topic}
                        </span>
                        {row.moduleId && moduleName.has(row.moduleId) && <span className="text-xs text-secondary-foreground">{moduleName.get(row.moduleId)}</span>}
                      </span>
                    </th>
                    <td className="px-3 py-3">{g(`sources.${row.source}`)}</td>
                    <td className="px-3 py-3 text-end tabular-nums">{row.count}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <time dateTime={row.lastSeenOn.toISOString()} title={d.dateTime(row.lastSeenOn)}>
                        {d.relative(row.lastSeenOn)}
                      </time>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {row.status === 'planned' &&
                          (row.articleNumber ? (
                            <Link href={`/agent/solutions/${row.articleNumber}`} className="text-link underline-offset-2 hover:underline">
                              {g('draft', { number: row.articleNumber })}
                            </Link>
                          ) : (
                            <span className="text-secondary-foreground">{g('draftHidden')}</span>
                          ))}
                        {/* Черновик AI-сотрудника у открытой темы (решение 0259): "Создать" заменит его черновиком сотрудника. */}
                        {row.status === 'open' && row.articleNumber && (
                          <Link href={`/agent/solutions/${row.articleNumber}`} className="text-link underline-offset-2 hover:underline">
                            {g('agentDraft', { number: row.articleNumber })}
                          </Link>
                        )}
                        {rights.decide && row.status === 'open' && (
                          <form action={draftFromGapAction}>
                            <input type="hidden" name="gapId" value={row.gapId} />
                            <input type="hidden" name="back" value={back.toString()} />
                            <SubmitButton variant="secondary">{g('actions.create')}</SubmitButton>
                          </form>
                        )}
                        {rights.decide && row.status !== 'closed' && (
                          <form action={setGapStatusAction}>
                            <input type="hidden" name="gapId" value={row.gapId} />
                            <input type="hidden" name="status" value="closed" />
                            <input type="hidden" name="back" value={back.toString()} />
                            <SubmitButton variant="ghost">{g('actions.dismiss')}</SubmitButton>
                          </form>
                        )}
                        {rights.decide && row.status === 'closed' && (
                          <form action={setGapStatusAction}>
                            <input type="hidden" name="gapId" value={row.gapId} />
                            <input type="hidden" name="status" value="open" />
                            <input type="hidden" name="back" value={back.toString()} />
                            <SubmitButton variant="secondary">{g('actions.reopen')}</SubmitButton>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {rows.length >= GAPS_LIST_MAX && <p className="text-sm text-secondary-foreground">{g('limit', { count: GAPS_LIST_MAX })}</p>}
      </div>
      </SectionNav>
    </>
  );
}
