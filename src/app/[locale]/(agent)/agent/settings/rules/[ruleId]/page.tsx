import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { BASE, ruleFilters, ruleQuery } from '../directory';
import { requireStaffActor } from '@/modules/hdu/api';
import { RULE_EVENTS, listRuleRuns, readRule } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../../sections';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { deleteRuleAction, restoreBuiltinRuleAction, setRuleEnabledAction } from '../actions';
import { ruleEditorProps } from '../editor-props';
import { RuleEditor } from '../RuleEditor';
import { draftOf } from '../rule-draft';
import { actionTexts } from '@/ui/automation/run-text';
import { TicketRef } from '@/ui/components/TicketRef';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { ruleTexts } from '@/ui/automation/rule-text';

export const generateMetadata = localizedTitle('agent.settings.rules.title');

// Правило автоматизации: редактор, пробный прогон и журнал срабатываний (FR-AUTO-01, 08, 09; план M8, задача 4).
// Журнал показывает итог и действия каждого срабатывания, по 50 строк, новые сверху.

const DONE = new Set(['created', 'saved', 'restored', 'enabled', 'disabled']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'builtin_rule', 'not_builtin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RESULT_TONES = { applied: 'green', partial: 'orange', failed: 'danger', skipped_loop: 'danger', no_match: 'gray' } as const;

export default async function RulePage({ params, searchParams }: PageProps<'/[locale]/agent/settings/rules/[ruleId]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { ruleId } = await params;
  const rule = await readRule(staff, ruleId);
  if (!rule) notFound();
  const query = await searchParams;
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const cursorParam = firstParam(query.cursor);
  const cursor = cursorParam && UUID.test(cursorParam) ? cursorParam : null;
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.settings.rules');
  const d = await getDates();
  const locale = await getLocale();
  const filters = ruleFilters(query, RULE_EVENTS);
  const suffix = ruleQuery(filters);
  const here = `/agent/settings/rules/${rule.ruleId}`;
  const [{ options, labels, eventLock, draftKey }, runs, describe, text] = await Promise.all([ruleEditorProps(staff, rule), listRuleRuns(staff, { ruleId: rule.ruleId, cursor }), actionTexts(), ruleTexts()]);
  const title = text.name(rule);
  const label = rule.isEnabled ? (
    <StatusLabel tone="green">{r('states.enabled')}</StatusLabel>
  ) : rule.disabledReason === 'loop' ? (
    <StatusLabel tone="danger">{r('states.loop')}</StatusLabel>
  ) : (
    <StatusLabel tone="gray">{r('states.disabled')}</StatusLabel>
  );
  // Включение прямо на странице правила (HDW1, У4): кнопка стоит рядом с состоянием внутри редактора и отправляет
  // отдельную форму ниже атрибутом form, вложенных форм нет. Негодное правило не включается: кнопки нет.
  const state = (
    <span className="flex flex-wrap items-center gap-3">
      {label}
      {(rule.isEnabled || rule.isValid) && (
        <SubmitButton form="rule-enabled" variant="secondary" size="small" data-rule-toggle>
          {r(rule.isEnabled ? 'disable' : 'enable')}
        </SubmitButton>
      )}
    </span>
  );
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: r('title'), href: BASE + suffix },
          { label: title },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('rules')}>
        {done && DONE.has(done) && <Alert tone="success">{r(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{r(`errors.${error}`)}</Alert>}
        {rule.disabledReason === 'loop' && <Alert tone="danger">{r('loopNote')}</Alert>}
        {!rule.isValid && <Alert tone="danger">{r('invalidNote')}</Alert>}
        {/* Ключ по времени изменения: после сохранения редактор берёт сохранённое правило заново. */}
        <RuleEditor
          key={rule.modifiedOn.toISOString()}
          filters={filters}
          enabled={rule.isEnabled}
          initial={draftOf(rule)}
          options={options}
          labels={labels}
          reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${here}${suffix}`)}`}
          state={state}
          eventLock={eventLock}
          draftKey={draftKey}
        />
        <form id="rule-enabled" action={setRuleEnabledAction} hidden>
          <input type="hidden" name="ruleId" value={rule.ruleId} />
          <input type="hidden" name="enabled" value={rule.isEnabled ? 'false' : 'true'} />
          {Object.entries(filters).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
          <input type="hidden" name="from" value="rule" />
        </form>
        <Card id="rule-log" className="scroll-mt-24">
          <CardContent className="flex flex-col gap-3 pt-4">
            <h2 className="text-lg font-semibold">{r('runs.title')}</h2>
            <p className="text-sm text-secondary-foreground">{r('runs.intro')}</p>
            {runs.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{r('runs.empty')}</p>
            ) : (
              <TableFrame className="@container" label={r('runs.title')}>
                <Table className="block @3xl:table" aria-label={r('runs.title')}>
                  <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
                    <tr>
                      {(['ticket', 'result', 'actions', 'time'] as const).map((column) => (
                        <Th key={column}>{r(`runs.columns.${column}`)}</Th>
                      ))}
                    </tr>
                  </THead>
                  <tbody className="block @3xl:table-row-group">
                    {runs.items.map((run) => (
                      <Tr className="grid gap-2 p-3 @max-3xl:[&>td]:h-auto @max-3xl:[&>td]:p-0 @3xl:table-row @3xl:p-0" key={run.runId} data-run={run.ticketNumber ?? ''}>
                        <Td className="whitespace-nowrap">{run.ticketNumber === null ? r('runs.noTicket') : <TicketRef number={run.ticketNumber} />}</Td>
                        <Td>
                          <StatusLabel tone={RESULT_TONES[run.result] ?? 'gray'}>{r.has(`results.${run.result}`) ? r(`results.${run.result}`) : run.result}</StatusLabel>
                        </Td>
                        <Td className="wrap-anywhere">{describe(run.actions, 'runs.notDone').join('; ')}</Td>
                        <Td className="whitespace-nowrap">{d.dateTime(run.createdOn)}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableFrame>
            )}
            <div className="flex flex-wrap gap-4">
              {cursor && (
                <Link href={here + suffix + '#rule-log'} className="text-sm text-link underline-offset-2 hover:underline">
                  {r('runs.first')}
                </Link>
              )}
              {runs.nextCursor && (
                <Link href={here + ruleQuery(filters, { cursor: runs.nextCursor }) + '#rule-log'} className="text-sm text-link underline-offset-2 hover:underline">
                  {r('runs.next')}
                </Link>
              )}
            </div>
          </CardContent>
        </Card>
        {rule.pcode === null ? (
          <ConfirmDialog
            action={deleteRuleAction}
            fields={{ ruleId: rule.ruleId, ...filters }}
            labels={{ open: r('delete.open'), title: r('delete.title', { name: rule.name }), text: r('delete.text'), confirm: r('delete.confirm'), cancel: r('delete.cancel'), close: r('delete.close') }}
          />
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-4">
              {/* Своё пояснение, а не текст ошибки удаления (HDW1, Д3). */}
              <p className="text-sm text-muted-foreground">{r('builtinNote')}</p>
              <p className="text-sm text-secondary-foreground">{r('restore.hint')}</p>
              {/* Возврат исходного вида стирает правки администратора: сначала подтверждение (HDW1, Б7). */}
              <ConfirmDialog
                action={restoreBuiltinRuleAction}
                fields={{ ruleId: rule.ruleId, ...filters }}
                tone="primary"
                triggerVariant="secondary"
                className="self-start"
                labels={{ open: r('restore.open'), title: r('restore.title', { name: title }), text: r('restore.hint'), confirm: r('restore.confirm'), cancel: r('delete.cancel'), close: r('delete.close') }}
              />
            </CardContent>
          </Card>
        )}
      </SettingsLayout>
    </>
  );
}
