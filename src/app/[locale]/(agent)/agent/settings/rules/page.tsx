import { localizedTitle } from '@/i18n/page-metadata';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { requireStaffActor } from '@/modules/hdu/api';
import { builtinRule, inactiveBuiltinCodes, listRules, listRuleStats, RULE_EVENTS, type RuleRecord, ruleHealth } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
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

export default async function RulesSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.settings.rules');
  const d = await getDates();
  const { done, error } = await searchParams;
  const rules = await listRules(staff);
  const [stats, health, text] = await Promise.all([listRuleStats(staff), ruleHealth(staff, rules), ruleTexts()]);
  const statsOf = new Map(stats.map((row) => [row.ruleId, row]));
  // Встроенные уведомления портала (дежурным о P1, руководителю о сроке и о низкой оценке), которые сейчас не
  // уходят: правило выключено, негодно или осталось без своего уведомления (проверка вехи M8, находка I7).
  const inactive = inactiveBuiltinCodes(rules).map((code) => {
    const rule = rules.find((item) => item.pcode === code);
    return rule ? text.name(rule) : code;
  });
  const eventName = (event: string) => (r.has(`events.${event}`) ? r(`events.${event}`) : event);
  // Разделы в порядке событий каталога. Предустановленное правило с дополнительным событием показано и в его разделе
  // строкой-напоминанием без кнопок: порядок и включение у него одни, в основном разделе.
  const sections = RULE_EVENTS.map((event) => ({
    event,
    own: rules.filter((rule) => rule.event === event),
    extra: rules.filter((rule) => (builtinRule(rule.pcode)?.extraEvents as readonly string[] | undefined)?.includes(event) === true),
  })).filter((section) => section.own.length + section.extra.length > 0);
  const nav = await settingsNav('rules');

  const nameCell = (rule: RuleRecord, extraOf?: string) => {
    const name = text.name(rule);
    const broken = health[rule.ruleId];
    return (
      <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
        <Link href={`/agent/settings/rules/${rule.ruleId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
          {name}
        </Link>
        {rule.isValid && <span className="block text-sm text-secondary-foreground" data-rule-summary>{text.summary(rule)}</span>}
        {extraOf ? (
          <span className="block text-xs text-muted-foreground">{r('extraOf', { event: eventName(extraOf) })}</span>
        ) : (
          rule.pcode !== null && <span className="block text-xs text-muted-foreground">{r('builtin')}</span>
        )}
        {(!rule.isValid || broken) && (
          <span className="mt-1 flex flex-wrap gap-1">
            {!rule.isValid && <StatusLabel tone="orange">{r('states.invalid')}</StatusLabel>}
            {broken && (
              <span title={r('brokenRefsNote')} data-rule-broken>
                <StatusLabel tone="orange">{r('brokenRefs')}</StatusLabel>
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
      <span className="flex flex-col" data-rule-week>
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
        action={
          <Link href="/agent/settings/rules/new" className={buttonVariants()}>
            {r('newRule')}
          </Link>
        }
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && <Alert tone="success">{r(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{r(`errors.${error}`)}</Alert>}
        {inactive.length > 0 && (
          <Alert tone="danger">
            <span data-builtin-inactive>{r('builtinInactive', { rules: inactive.join(', ') })}</span>
          </Alert>
        )}
        <p className="text-secondary-foreground">{r('intro')}</p>
        {rules.length === 0 ? (
          <Card>
            <EmptyState title={r('emptyTitle')} text={r('emptyText')} />
          </Card>
        ) : (
          sections.map(({ event, own, extra }) => (
            <section key={event} aria-labelledby={`rules-${event}`} className="flex flex-col gap-2" data-rule-section={event}>
              <SectionTitle id={`rules-${event}`} className="flex flex-wrap items-baseline gap-x-3">
                {eventName(event)}
                <span className="text-sm font-normal text-muted-foreground">{r('sectionCount', { count: own.length })}</span>
              </SectionTitle>
              <TableFrame label={eventName(event)}>
                <Table aria-label={eventName(event)}>
                  <THead>
                    <tr>
                      {(['order', 'name', 'week', 'state', 'move'] as const).map((column) => (
                        <Th key={column}>{r(`columns.${column}`)}</Th>
                      ))}
                    </tr>
                  </THead>
                  <tbody>
                    {own.map((rule, index) => {
                      const name = text.name(rule);
                      return (
                        <Tr key={rule.ruleId} data-rule={rule.name}>
                          <Td className="tabular-nums">{index + 1}</Td>
                          {nameCell(rule)}
                          <Td>{weekCell(rule)}</Td>
                          <Td>
                            <span className="flex flex-wrap items-center gap-2">
                              {stateLabel(rule)}
                              {(rule.isEnabled || rule.isValid) && (
                                <form action={setRuleEnabledAction}>
                                  <input type="hidden" name="ruleId" value={rule.ruleId} />
                                  <input type="hidden" name="enabled" value={rule.isEnabled ? 'false' : 'true'} />
                                  <SubmitButton variant="ghost" size="small" aria-label={r(rule.isEnabled ? 'disableOf' : 'enableOf', { name })}>
                                    {r(rule.isEnabled ? 'disable' : 'enable')}
                                  </SubmitButton>
                                </form>
                              )}
                            </span>
                          </Td>
                          <Td>
                            <div className="flex gap-1">
                              {(['up', 'down'] as const).map((direction) => (
                                <form key={direction} action={moveRuleAction}>
                                  <input type="hidden" name="ruleId" value={rule.ruleId} />
                                  <input type="hidden" name="direction" value={direction} />
                                  <SubmitButton
                                    variant="ghost"
                                    size="icon"
                                    disabled={direction === 'up' ? index === 0 : index === own.length - 1}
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
                    {extra.map((rule) => (
                      <Tr key={`extra-${rule.ruleId}`} data-rule-extra={rule.name}>
                        <Td />
                        {nameCell(rule, rule.event)}
                        <Td />
                        <Td>{stateLabel(rule)}</Td>
                        <Td />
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
