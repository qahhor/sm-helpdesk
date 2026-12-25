import { ListFilter } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { formatNumber, formatPercent } from '@/i18n/format';
import { AgentMark } from '@/ui/components/AgentMark';
import { AiMark } from '@/ui/components/AiMark';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { ChoiceGroup } from '@/ui/components/choice-group';
import { CollapsibleSection } from '@/ui/components/CollapsibleSection';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { CopyButton } from '@/ui/components/copy-button';
import { RowTh, Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { DisclosureMenu } from '@/ui/components/DisclosureMenu';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { FilterBar } from '@/ui/components/FilterBar';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { CheckField, FormField } from '@/ui/components/form-field';
import { KeyHint } from '@/ui/components/KeyHint';
import { Label } from '@/ui/components/label';
import { MessageBubble, TimelineEvent } from '@/ui/components/MessageBubble';
import { RadioGroup } from '@/ui/components/radio-group';
import { SearchInput } from '@/ui/components/SearchInput';
import { Segmented } from '@/ui/components/Segmented';
import { Select } from '@/ui/components/select';
import { SettingsForm } from '@/ui/components/SettingsForm';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { TableFooter } from '@/ui/components/TableFooter';
import { Textarea } from '@/ui/components/textarea';
import { TezTip } from '@/ui/components/TezTip';

// Вторая половина витрины (HDC2, У4): поля и выбор во всех состояниях, образцы "Панель отбора" и "Форма настроек",
// сообщения, раскрытие, переписка, мелкие метки и палитра графиков. Правила выбора компонента: docs/design/hub-system.md.

export type Zone = 'agent' | 'client';
export type ShowcaseSection = { id: string; title: string; body: (zone: Zone) => ReactNode };

/** Ряды графика по порядку: подпись, доля и цвет. Порядок цветов постоянный. */
const SERIES = [
  { key: 'created', share: 0.46, swatch: 'bg-chart-1', fill: 'fill-chart-1' },
  { key: 'resolved', share: 0.31, swatch: 'bg-chart-2', fill: 'fill-chart-2' },
  { key: 'reopened', share: 0.15, swatch: 'bg-chart-3', fill: 'fill-chart-3' },
  { key: 'closed', share: 0.08, swatch: 'bg-chart-4', fill: 'fill-chart-4' },
] as const;

export async function moreSections(locale: Locale): Promise<ShowcaseSection[]> {
  const t = await getTranslations();
  const d = await getTranslations('dev');
  const saveBar = await saveBarLabels();
  const here = (id: string) => `/dev/ui?section=${id}`;
  const options = (['one', 'two', 'three'] as const).map((value) => ({ value, label: d(`form.options.${value}`), hint: value === 'two' ? d('form.hint') : undefined }));

  return [
    {
      id: 'button-states',
      title: d('sections.button-states'),
      body: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled aria-busy>
            {d('samples.create')}
          </Button>
          <Button variant="secondary" disabled>
            {d('samples.cancel')}
          </Button>
          <Button variant="secondary" size="small">
            {d('samples.cancel')}
          </Button>
          <Button variant="ghost" size="icon" aria-label={t('common.list.resetFilters')}>
            <ListFilter aria-hidden className="size-4" />
          </Button>
        </div>
      ),
    },
    {
      id: 'fields',
      title: d('sections.fields'),
      body: (zone) => (
        <div className="flex flex-col gap-4">
          <FormField name={`plain-${zone}`} label={d('form.name')} hint={d('form.hint')} defaultValue={d('samples.org')} />
          <FormField name={`wrong-${zone}`} label={d('form.days')} error={d('form.error')} defaultValue="0" inputClassName="w-32" inputMode="numeric" />
          <FormField name={`off-${zone}`} label={d('form.locked')} hint={d('form.lockedHint')} defaultValue="hub" disabled />
          <div className="flex flex-col gap-1">
            <Label htmlFor={`text-${zone}`}>{d('form.comment')}</Label>
            <Textarea id={`text-${zone}`} defaultValue={d('samples.ticket')} />
          </div>
          <SearchInput id={`plain-search-${zone}`} name="find" label={d('form.search')} />
        </div>
      ),
    },
    {
      id: 'choices',
      title: d('sections.choices'),
      body: (zone) => (
        <div className="flex flex-col gap-4">
          <CheckField name={`check-${zone}`} label={d('form.check')} hint={d('form.hint')} defaultChecked />
          <CheckField name={`check-wrong-${zone}`} label={d('form.check')} error={d('form.checkError')} />
          <CheckField name={`check-off-${zone}`} label={d('form.locked')} disabled />
          <RadioGroup name={`radio-${zone}`} legend={d('form.legend')} options={options} defaultValue="one" />
          <ChoiceGroup name={`seg-${zone}`} legend={d('form.legend')} look="segmented" options={options.map(({ value, label }) => ({ value, label }))} defaultValue="two" />
          <ChoiceGroup name={`tiles-${zone}`} legend={d('form.legend')} look="tiles" options={options} defaultValue="three" error={d('form.error')} />
        </div>
      ),
    },
    {
      id: 'filter-bar',
      title: d('sections.filter-bar'),
      body: (zone) => (
        <FilterBar
          id={`bar-${zone}`}
          label={d('form.search')}
          query={d('samples.org')}
          submitLabel={t('agent.settings.webhooks.ui.find')}
          keep={{ section: 'filter-bar' }}
          views={{
            label: t('agent.settings.webhooks.ui.views'),
            current: 'all',
            items: (['all', 'enabled', 'failing'] as const).map((key, i) => ({
              key,
              href: here('filter-bar'),
              label: t(`agent.settings.webhooks.views.${key}`),
              count: [4, 3, 1][i],
              alert: key === 'failing',
            })),
          }}
          filters={
            <FilterPill id={`pill-${zone}`} label={d('form.legend')} active>
              <Select id={`pill-${zone}`} name="kind" defaultValue="one" className={PILL_SELECT}>
                {options.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </FilterPill>
          }
          reset={{ href: here('filter-bar'), label: t('common.list.resetFilters') }}
          result={`${t('quickSearch.count')} 1`}
        />
      ),
    },
    {
      id: 'settings-form',
      title: d('sections.settings-form'),
      // Итог забирает фокус при появлении, поэтому в витрине его нет: он показан отдельно в разделе "Сообщения".
      body: (zone) => (
        // Полоса закреплена у низа окна и на снимке всей страницы легла бы поверх полей: в витрине она стоит на месте.
        <SettingsForm className="[&_[data-save-bar]]:static" action={`/${locale}/dev/ui`} outcome={null} saveLabel={t('agent.settings.sla.save')} saveBar={saveBar}>
          <Card>
            <CardContent className="flex flex-col gap-4 pt-4">
              <CheckField name={`set-check-${zone}`} label={d('form.check')} hint={d('form.hint')} defaultChecked />
              <FormField name={`set-days-${zone}`} label={d('form.days')} hint={d('form.hint')} defaultValue="30" inputClassName="w-32" />
            </CardContent>
          </Card>
        </SettingsForm>
      ),
    },
    {
      id: 'alerts',
      title: d('sections.alerts'),
      body: () => (
        <div className="flex flex-col gap-3">
          <Alert tone="success" live={false}>
            {d('form.saved')}
          </Alert>
          <Alert tone="danger" live={false}>
            {d('form.error')}
          </Alert>
          <Alert tone="info" live={false}>
            {d('form.hint')}
          </Alert>
          <TezTip lead={t('client.home.title')} text={d('samples.noResultsText')} />
        </div>
      ),
    },
    {
      id: 'disclosure',
      title: d('sections.disclosure'),
      body: (zone) => (
        <div className="flex flex-col gap-4">
          <CollapsibleSection id={`collapse-${zone}`} storageKey={`showcase-${zone}`} title={d('form.legend')}>
            <p className="text-sm">{d('samples.noResultsText')}</p>
          </CollapsibleSection>
          <details open>
            <DisclosureSummary>{d('form.more')}</DisclosureSummary>
            <p className="text-sm text-secondary-foreground">{d('samples.confirmText')}</p>
          </details>
          <div className="flex flex-wrap items-center gap-3">
            <DisclosureMenu name={`menu-${zone}`} label={d('form.more')} align="start">
              <p className="p-2 text-sm">{d('samples.confirmText')}</p>
            </DisclosureMenu>
            <form action={`/${locale}/dev/ui`}>
              <ConfirmSubmit label={d('samples.confirm')} question={d('samples.confirmTitle')} confirm={d('samples.confirm')} cancel={d('samples.cancel')} />
            </form>
          </div>
        </div>
      ),
    },
    {
      id: 'segmented',
      title: d('sections.segmented'),
      body: () => (
        <div className="flex flex-col items-start gap-3">
          {[false, true].map((soft) => (
            <Segmented
              key={String(soft)}
              soft={soft}
              label={`${d('form.legend')} ${soft ? 2 : 1}`}
              items={options.map(({ value, label }) => ({ key: value, href: here('segmented'), label, active: value === 'one' }))}
            />
          ))}
        </div>
      ),
    },
    {
      id: 'thread',
      title: d('sections.thread'),
      body: () => (
        <div className="flex flex-col gap-3">
          <MessageBubble meta={d('samples.org')}>
            <p>{d('samples.ticket')}</p>
          </MessageBubble>
          <TimelineEvent>{t('agent.queues.statuses.in_progress')}</TimelineEvent>
          <MessageBubble own meta={t('agent.queues.unassigned')} position="first">
            <p>{d('tez.steps')}</p>
          </MessageBubble>
          <MessageBubble own meta={t('agent.queues.unassigned')} position="last">
            <p>{d('samples.confirmText')}</p>
          </MessageBubble>
        </div>
      ),
    },
    {
      id: 'marks',
      title: d('sections.marks'),
      body: () => (
        <div className="flex flex-wrap items-center gap-4">
          <AgentMark label="AI" />
          <AiMark label={d('form.unverified')} />
          <SolutionRef number={12} title={d('reader.title1')} />
          <CopyButton text="SUP-1042" label={t('client.tickets.page.copy', { number: 'SUP-1042' })} copiedLabel={t('client.tickets.page.copied')} />
          <KeyHint keys={['J', 'K']} label={t('common.list.keys.rows')} />
        </div>
      ),
    },
    {
      id: 'chart',
      title: d('sections.chart'),
      body: (zone) => (
        <div className="flex flex-col gap-3">
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden className="h-24 w-full rounded-control bg-card">
            {SERIES.map((row, i) => (
              <rect key={row.key} x={i * 25 + 5} width={15} y={40 - row.share * 80} height={row.share * 80} className={row.fill} />
            ))}
          </svg>
          {/* Числа рядом с цветом: ряд узнают по подписи, а не только по цвету. */}
          <TableFrame label={`${d('sections.chart')} (${zone})`} footer={<TableFooter shown={t('common.list.count', { shown: SERIES.length, total: SERIES.length })} />}>
            <Table>
              <THead>
                <tr>
                  <Th>{d('chart.series')}</Th>
                  <Th numeric>{d('chart.count')}</Th>
                  <Th numeric>{d('chart.share')}</Th>
                </tr>
              </THead>
              <tbody>
                {SERIES.map((row) => (
                  <Tr key={row.key}>
                    <RowTh>
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden className={`size-3 shrink-0 rounded-control ${row.swatch}`} />
                        {d(`chart.${row.key}`)}
                      </span>
                    </RowTh>
                    <Td numeric>{formatNumber(Math.round(row.share * 2400), locale)}</Td>
                    <Td numeric>{formatPercent(row.share, locale)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        </div>
      ),
    },
  ];
}
