import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { cn } from '@/ui/cn';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { BASE, ruleDirectory, ruleFilters, ruleQuery, STATES } from './directory';
import { ArrowDown, ArrowUp, Plus, Search, Workflow } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { requireStaffActor } from '@/modules/hdu/api';
import { builtinRule, inactiveBuiltinCodes, listRules, listRuleStats, RULE_EVENTS, type RuleRecord, ruleHealth } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SectionTitle } from '@/ui/components/typography';
import { ruleTexts } from '@/ui/automation/rule-text';
import { settingsNav } from '../sections';
import { moveRuleAction, setRuleEnabledAction } from './actions';
import { BuiltinRules } from './BuiltinRules';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.settings.rules.title');

// "Правила автоматизации" (FR-AUTO-01, 06, FR-ADM-10; план M8, задача 4; HDW1, часть В): правила разделами по
// событиям, потому что порядок применения важен только внутри события. В строке название, сводка "если ... то ...",
// сколько раз правило сработало за 7 дней и с отказами, метки "негодно" и "есть неработающие ссылки", включение и
// порядок внутри события. Новое правило и правка открываются в редакторе по названию.

const DONE = new Set(['enabled', 'disabled', 'moved', 'deleted']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'builtin_rule']);

export default async function RulesSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/rules'>) {
  const params = await searchParams;
  const filters = ruleFilters(params, RULE_EVENTS);
  const suffix = ruleQuery(filters);
  const c = await getTranslations('common');
  const hidden = Object.entries(filters).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />);
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.settings.rules');
  const search = await getTranslations('quickSearch');
  const d = await getDates();
  const done = firstParam(params.done);
  const error = firstParam(params.error);
  const rules = await listRules(staff);
  const [stats, health, text] = await Promise.all([listRuleStats(staff), ruleHealth(staff, rules), ruleTexts()]);
  const statsOf = new Map(stats.map((row) => [row.ruleId, row]));
  // Встроенные уведомления портала (дежурным о P1, руководителю о сроке и о низкой оценке), которые сейчас не
  // уходят: правило выключено, негодно или осталось без своего уведомления (проверка вехи M8, находка I7).
  const missing = inactiveBuiltinCodes(rules);
  const inactive = missing.map((code) => {
    const rule = rules.find((item) => item.pcode === code);
    return rule ? text.name(rule) : code;
  });
  const eventName = (event: string) => (r.has(`events.${event}`) ? r(`events.${event}`) : event);
  // Разделы в порядке событий каталога. Предустановленное правило с дополнительным событием показано и в его разделе
  // строкой-напоминанием без кнопок: порядок и включение у него одни, в основном разделе.
  const { sections, counts, shown } = ruleDirectory(rules.map(rule => {
    const extra = builtinRule(rule.pcode)?.extraEvents ?? [];
    const attention = !rule.isValid || Boolean(health[rule.ruleId]) || rule.disabledReason === 'loop'
      || missing.some(code => code === rule.pcode) || (statsOf.get(rule.ruleId)?.failed ?? 0) > 0;
    const priorities = rule.conditions.items.flatMap(item => item.field === 'priority' ? item.values : []);
    const targets = rule.actions.flatMap(item => item.action === 'set_priority' ? [item.priority] : []);
    const terms = [text.name(rule), rule.isValid ? text.summary(rule) : '', eventName(rule.event), ...extra.map(eventName), ...priorities, ...targets];
    return { rule, extra, terms, attention };
  }), filters, RULE_EVENTS);
  const nav = await settingsNav('rules');

  const nameCell = (rule: RuleRecord, extraOf?: string) => {
    const name = text.name(rule);
    const broken = health[rule.ruleId];
    return (
      <th scope="row" className="col-span-10 min-w-0 text-start align-middle font-normal wrap-anywhere @4xl:px-3 @4xl:py-3">
        <Link href={`${BASE}/${rule.ruleId}${suffix}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
          {name}
        </Link>
        {rule.isValid && <span className="block text-sm text-secondary-foreground" data-rule-summary>{text.summary(rule)}</span>}
        {rule.conditions.items.map((item, index) => item.field === 'priority' && (
          <span key={index} className="mt-1 flex flex-wrap items-center gap-1 text-caption text-secondary-foreground">
            {r('fields.priority')} {item.op === 'is' ? '=' : r(`ops.${item.op}`)}
            {item.values.map((value, i) => <PriorityBadge key={i} priority={value} />)}
          </span>
        ))}
        {rule.actions.map((item, index) => item.action === 'set_priority' && (
          <span key={index} className="mt-1 flex flex-wrap items-center gap-1 text-caption text-secondary-foreground">
            {r('actions.set_priority')} <PriorityBadge priority={item.priority} />
          </span>
        ))}
        {extraOf ? (
          <span className="block text-xs text-muted-foreground">{r('extraOf', { event: eventName(extraOf) })}</span>
        ) : (
          rule.pcode !== null && <span className="block text-xs text-muted-foreground">{r('builtin')}</span>
        )}
        {rule.isStop && rule.event !== 'no_activity' && <StatusLabel tone="blue" className="mt-1 max-w-full whitespace-normal">{r('ui.stops')}</StatusLabel>}
        {(!rule.isValid || broken) && (
          <span className="mt-1 flex flex-wrap gap-1">
            {!rule.isValid && <StatusLabel tone="orange">{r('states.invalid')}</StatusLabel>}
            {broken && (
              <span title={r('brokenRefsNote')} data-rule-broken>
                <StatusLabel tone="orange" className="max-w-full whitespace-normal">{r('brokenRefs')}</StatusLabel>
              </span>
            )}
          </span>
        )}
      </th>
    );
  };
  const stateLabel = (rule: RuleRecord) =>
    rule.isEnabled ? (
      <StatusLabel tone="green">{r('states.enabled')}</StatusLabel>
    ) : rule.disabledReason === 'loop' ? (
      <StatusLabel tone="danger">{r('states.loop')}</StatusLabel>
    ) : (
      <StatusLabel tone="gray">{r('states.disabled')}</StatusLabel>
    );
  const weekCell = (rule: RuleRecord) => {
    const row = statsOf.get(rule.ruleId);
    if (!row) return <span className="text-muted-foreground">{r('week.none')}</span>;
    return (
      <span className="flex flex-col text-sm" data-rule-week>
        <span className="tabular-nums">{r('week.runs', { runs: row.runs })}</span>
        {row.failed > 0 && <span className="text-sm tabular-nums text-destructive-on-bg">{r('week.failed', { failed: row.failed })}</span>}
        {row.lastRunOn && <span className="text-xs text-muted-foreground">{r('week.last', { time: d.calendar(row.lastRunOn) })}</span>}
      </span>
    );
  };

  return (
    <>
      <PageHeader
        title={r('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: r('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && <Alert tone="success">{r(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{r(`errors.${error}`)}</Alert>}
        {inactive.length > 0 && (
          <Alert tone="danger">
            <span data-builtin-inactive>{r('builtinInactive', { rules: inactive.join(', ') })}</span>
          </Alert>
        )}
        <Card className="@container flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={cn('min-w-0 flex-auto basis-80 space-y-1', rules.length > 0 && 'hidden @md:block')}>
              <SectionTitle className="flex items-center gap-2">
                <Workflow aria-hidden className="size-5 text-link" />{r('ui.title')}
              </SectionTitle>
              <p className="max-w-2xl text-sm text-secondary-foreground">{r('ui.intro')}</p>
            </div>
            <Link href={BASE + '/new' + suffix} className={buttonVariants()}>
              <Plus aria-hidden className="size-4" />{r('newRule')}
            </Link>
          </div>
          {rules.length > 0 && <>
            <nav aria-label={r('ui.scope')} className="flex flex-wrap gap-1 border-t border-border pt-3">
              {STATES.map(state => (
                <Link key={state} href={BASE + ruleQuery({ ...filters, state })} scroll={false}
                  aria-current={filters.state === state ? 'page' : undefined}
                  className={cn('inline-flex min-h-control items-center gap-1 rounded-control px-1.5 text-caption font-semibold @md:gap-2 @md:px-3 @md:text-sm',
                    filters.state === state ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-accent')}>
                  {r(`ui.${state}`)} <span className="text-caption tabular-nums">{counts[state]}</span>
                </Link>
              ))}
            </nav>
            <form method="get" aria-label={r('title')} className="grid min-w-0 gap-2 @2xl:grid-cols-12">
              {filters.state !== 'all' && <input type="hidden" name="state" value={filters.state} />}
              <div className="relative min-w-0 @2xl:col-span-5">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" aria-hidden />
                <Input id="list-q" key={filters.find} name="find" type="search" autoComplete="off" data-live-search=""
                  defaultValue={filters.find} maxLength={100} aria-label={r('ui.search')} placeholder={r('ui.placeholder')} className="ps-9" />
              </div>
              <div className="flex min-w-0 @2xl:col-span-5">
                <Select id="rules-event" key={filters.event} name="event" defaultValue={filters.event} aria-label={r('columns.event')}>
                  <option value="">{r('ui.any')}</option>
                  {RULE_EVENTS.map(event => <option key={event} value={event}>{eventName(event)}</option>)}
                </Select>
              </div>
              <SubmitButton variant="secondary" className="h-field @2xl:col-span-2">{r('ui.find')}</SubmitButton>
              {!shown && filters.find && <span role="status" className="sr-only">{search('empty')}</span>}
            </form>
            {filters.state === 'attention' && <p className="text-sm text-secondary-foreground">{r('ui.attentionHint')}</p>}
            {suffix && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span role={shown || !filters.find ? 'status' : undefined} className="text-secondary-foreground">{c('list.count', { shown, total: rules.length })}</span>
              {shown > 0 && <Link href={BASE} className="text-link hover:underline">{c('list.resetFilters')}</Link>}
            </div>}
          </>}
        </Card>
        {rules.length === 0 ? (
          <Card>
            <EmptyState title={r('emptyTitle')} text={r('emptyText')} />
          </Card>
        ) : !shown ? (
          <Card><EmptyState kind="no-results" text={r('ui.nothing')} reset={{ href: BASE, label: c('list.resetFilters') }} /></Card>
        ) : (
          sections.map(({ event, own, extra, partial }) => (
            <section key={event} aria-labelledby={`rules-${event}`} className="flex flex-col gap-2" data-rule-section={event}>
              <SectionTitle id={`rules-${event}`} className="flex flex-wrap items-baseline gap-x-3">
                {eventName(event)}
                <span className="text-sm font-normal text-muted-foreground">{r('sectionCount', { count: own.length + extra.length })}</span>
              </SectionTitle>
              {partial && <p className="text-sm text-secondary-foreground">{r('ui.order')}{' '}
                <Link className="text-link hover:underline" href={BASE + ruleQuery({ find: '', state: 'all', event })}>{r('ui.showEvent')}</Link>
              </p>}
              <TableFrame className="@container" label={eventName(event)}>
                <Table aria-label={eventName(event)} className="block @4xl:table @4xl:table-fixed">
                  <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
                    <tr>
                      <Th className="w-14">{r('columns.order')}</Th>
                      <Th>{r('columns.name')}</Th>
                      <Th className="w-44">{r('columns.week')}</Th>
                      <Th className="w-48">{r('columns.state')}</Th>
                      <Th className="w-28">{r('columns.move')}</Th>
                    </tr>
                  </THead>
                  <tbody className="block @4xl:table-row-group">
                    {own.map(({ rule, position }, index) => {
                      const name = text.name(rule);
                      return (
                        <Tr key={rule.ruleId} data-rule={rule.name} className="grid grid-cols-12 items-start gap-2 p-3 @max-4xl:[&>td]:h-auto @max-4xl:[&>td]:p-0 @4xl:table-row @4xl:p-0">
                          <Td className="col-span-2"><span className="inline-flex size-7 items-center justify-center rounded-control bg-selected text-sm font-semibold text-selected-foreground tabular-nums">{position}</span></Td>
                          {nameCell(rule)}
                          <Td className="col-span-full text-sm"><span className="block text-caption text-muted-foreground @4xl:hidden">{r('columns.week')}</span>{weekCell(rule)}</Td>
                          <Td className="col-span-full @md:col-span-8">
                            <span className="flex flex-wrap items-center gap-2">
                              {stateLabel(rule)}
                              {(rule.isEnabled || rule.isValid) && (
                                <form action={setRuleEnabledAction}>
                                  {hidden}
                                  <input type="hidden" name="ruleId" value={rule.ruleId} />
                                  <input type="hidden" name="enabled" value={rule.isEnabled ? 'false' : 'true'} />
                                  <SubmitButton variant="ghost" size="small" aria-label={r(rule.isEnabled ? 'disableOf' : 'enableOf', { name })}>
                                    {r(rule.isEnabled ? 'disable' : 'enable')}
                                  </SubmitButton>
                                </form>
                              )}
                            </span>
                          </Td>
                          <Td className="col-span-full @md:col-span-4">
                            <div className="flex items-center gap-1 @md:justify-end">
                              <span className="text-caption text-muted-foreground @md:hidden">{r('columns.move')}</span>
                              {(['up', 'down'] as const).map((direction) => (
                                <form key={direction} action={moveRuleAction}>
                                  {hidden}
                                  <input type="hidden" name="ruleId" value={rule.ruleId} />
                                  <input type="hidden" name="direction" value={direction} />
                                  <SubmitButton
                                    variant="ghost"
                                    size="icon"
                                    disabled={partial || (direction === 'up' ? index === 0 : index === own.length - 1)}
                                    aria-label={r(direction === 'up' ? 'moveUpOf' : 'moveDownOf', { name })}
                                    title={r(direction === 'up' ? 'moveUpShort' : 'moveDownShort')}
                                  >
                                    {direction === 'up' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}
                                  </SubmitButton>
                                </form>
                              ))}
                            </div>
                          </Td>
                        </Tr>
                      );
                    })}
                    {extra.map(({ rule }) => (
                      <Tr key={`extra-${rule.ruleId}`} data-rule-extra={rule.name} className="grid grid-cols-12 items-center gap-2 p-3 @max-4xl:[&>td]:h-auto @max-4xl:[&>td]:p-0 @4xl:table-row @4xl:p-0">
                        <Td className="col-span-2"><Workflow className="size-5 text-link" aria-hidden /></Td>
                        {nameCell(rule, rule.event)}
                        <Td className="hidden @4xl:table-cell" />
                        <Td className="col-span-full">{stateLabel(rule)}</Td>
                        <Td className="hidden @4xl:table-cell" />
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableFrame>
            </section>
          ))
        )}
        {/* Встроенные правила только для чтения (веха CA, FR-AUTO-12; решение 0313): после правил, которые можно менять. */}
        <BuiltinRules staff={staff} />
      </SettingsLayout>
    </>
  );
}
