import { ArrowDown, ArrowUp, CopyPlus, ListOrdered, Plus, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { requireStaffActor } from '@/modules/hdu/api';
import { listMacros } from '@/modules/hdw/api';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { wholeListFooter } from '@/ui/components/list-footer';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { actionDrafts } from '../rules/rule-draft';
import { settingsNav } from '../sections';
import { moveMacroAction } from './actions';
import { BASE, macroDirectory, macroFilters, macroQuery, previewStep, STATES } from './directory';
import { macroEditorProps } from './editor-props';

export const generateMetadata = localizedTitle('agent.settings.macros.title');

const DONE = new Set(['moved', 'deleted']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);

export default async function MacrosSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/macros'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.macros');
  const c = await getTranslations('common');
  const params = await searchParams;
  const done = firstParam(params.done);
  const error = firstParam(params.error);
  const filters = macroFilters(params);
  const suffix = macroQuery(filters);
  const macros = await listMacros(staff);
  const options = macros.length ? (await macroEditorProps(staff)).options : null;
  // В поиске только показанные в списке параметры. Внутренние заметки остаются в редакторе.
  const { rows, counts } = macroDirectory(macros.map(macro => {
    const steps = actionDrafts(macro.actions);
    const labels = options ? steps.map(step => previewStep(step, options)) : [];
    const details = labels.flatMap(({ value }, index) => {
      const action = steps[index]?.action;
      if (action === 'add_note' || !value) return [];
      return [action === 'snooze' ? value + ' ' + m('ui.hours') : value];
    }).join(' · ');
    return { ...macro, kinds: steps.map(step => step.action), summary: labels.map(step => step.title).join(', '), details };
  }), filters);
  return (
    <>
      <PageHeader
        title={m('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('macros')}>
        {done && DONE.has(done) && <Alert tone="success">{m(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{m(`errors.${error}`)}</Alert>}
        <Card className="@container flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={cn('min-w-0 flex-auto basis-80 space-y-1', options && 'hidden @md:block')}>
              <SectionTitle className="flex items-center gap-2">
                <ListOrdered aria-hidden className="size-5 text-link" />{m('ui.title')}
              </SectionTitle>
              <p className="max-w-2xl text-sm text-secondary-foreground">{m('ui.intro')}</p>
            </div>
            <Link href={BASE + '/new' + suffix} className={buttonVariants()}>
              <Plus aria-hidden className="size-4" />{m('newMacro')}
            </Link>
          </div>
          {options && <>
            <nav aria-label={m('ui.scope')} className="flex flex-wrap gap-1 border-t border-border pt-3">
              {STATES.map(state => (
                <Link key={state} href={BASE + macroQuery({ ...filters, state })} scroll={false}
                  aria-current={filters.state === state ? 'page' : undefined}
                  className={cn('inline-flex min-h-control items-center gap-1 rounded-control px-1.5 text-caption font-semibold @md:gap-2 @md:px-3 @md:text-sm',
                    filters.state === state ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-accent')}>
                  {m(`ui.${state}`)} <span className="text-caption tabular-nums">{counts[state]}</span>
                </Link>
              ))}
            </nav>
            <form method="get" aria-label={m('listLabel')} className="grid min-w-0 gap-2 @2xl:grid-cols-12">
              {filters.state !== 'all' && <input type="hidden" name="state" value={filters.state} />}
              <div className="relative min-w-0 @2xl:col-span-5">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" aria-hidden />
                <Input id="list-q" key={filters.find} name="find" type="search" autoComplete="off" data-live-search=""
                  defaultValue={filters.find} maxLength={100} aria-label={m('ui.search')} placeholder={m('ui.placeholder')} className="ps-9" />
              </div>
              <div className="flex min-w-0 @2xl:col-span-5">
                <Select id="macros-kind" key={filters.kind} name="kind" defaultValue={filters.kind} aria-label={m('columns.actions')}>
                  <option value="">{m('ui.any')}</option>
                  {options.actions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </div>
              <SubmitButton variant="secondary" className="h-field @2xl:col-span-2">{m('ui.find')}</SubmitButton>
            </form>
            {suffix && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span role="status" className="text-secondary-foreground">{c('list.count', { shown: rows.length, total: macros.length })}</span>
              {rows.length > 0 && <>
                <Link href={BASE} className="text-link hover:underline">{c('list.resetFilters')}</Link>
                <span className="text-caption text-secondary-foreground">{m('ui.order')}</span>
              </>}
            </div>}
          </>}
        </Card>
        {!macros.length ? (
          <Card><EmptyState title={m('emptyTitle')} text={m('emptyText')} /></Card>
        ) : !rows.length ? (
          <Card><EmptyState kind="no-results" text={m('ui.nothing')} reset={{ href: BASE, label: c('list.resetFilters') }} /></Card>
        ) : (
          <TableFrame className="@container" label={m('listLabel')} footer={await wholeListFooter(rows.length)}>
            <Table aria-label={m('listLabel')} className="block @4xl:table @4xl:table-fixed">
              <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
                <tr>
                  <Th className="w-14">{m('columns.order')}</Th>
                  <Th className="w-1/4">{m('columns.name')}</Th>
                  <Th>{m('columns.actions')}</Th>
                  <Th className="w-40">{m('columns.state')}</Th>
                  <Th className="w-44 text-end">{m('columns.controls')}</Th>
                </tr>
              </THead>
              <tbody className="block @4xl:table-row-group">
                {rows.map(macro => (
                  <Tr key={macro.macroId} data-macro={macro.name}
                    className="grid min-w-0 grid-cols-12 items-center gap-2 p-3 @max-4xl:[&>td]:h-auto @4xl:table-row @4xl:p-0">
                    <Td className="col-span-2 h-auto p-0 text-secondary-foreground tabular-nums @4xl:px-3">{macro.position}</Td>
                    <th scope="row" className="col-span-10 min-w-0 text-start align-middle @4xl:px-3 @4xl:py-3">
                      <Link href={BASE + '/' + macro.macroId + suffix} prefetch={false} className="font-semibold wrap-anywhere text-link hover:underline">
                        {macro.name}
                      </Link>
                    </th>
                    <Td className="col-span-full h-auto min-w-0 p-0 wrap-anywhere @4xl:px-3 @4xl:py-3">
                      <p>{macro.summary}</p>
                      {macro.details && <p className="mt-1 text-caption text-secondary-foreground">{macro.details}</p>}
                    </Td>
                    <Td className="col-span-full h-auto p-0 @xs:col-span-6 @4xl:px-3">
                      <StatusLabel tone={macro.state === 'invalid' ? 'orange' : macro.isEnabled ? 'green' : 'gray'}>
                        {m(`states.${macro.state}`)}
                      </StatusLabel>
                    </Td>
                    <Td className="col-span-full h-auto p-0 @xs:col-span-6 @4xl:px-3">
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <Link href={BASE + '/new' + macroQuery(filters, { copy: macro.macroId })} prefetch={false}
                          title={m('ui.copy')} aria-label={m('ui.copy')} className={buttonVariants({ variant: 'ghost', size: 'icon' })}>
                          <CopyPlus className="size-4" aria-hidden />
                        </Link>
                        {(['up', 'down'] as const).map(direction => (
                          <form key={direction} action={moveMacroAction}>
                            <input type="hidden" name="macroId" value={macro.macroId} />
                            <input type="hidden" name="direction" value={direction} />
                            <SubmitButton variant="ghost" size="icon"
                              disabled={!!suffix || (direction === 'up' ? macro.position === 1 : macro.position === macros.length)}
                              aria-label={m(direction === 'up' ? 'moveUpOf' : 'moveDownOf', { name: macro.name })}
                              title={suffix ? m('ui.order') : m(direction === 'up' ? 'moveUp' : 'moveDown')}>
                              {direction === 'up' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}
                            </SubmitButton>
                          </form>
                        ))}
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        )}
      </SettingsLayout>
    </>
  );
}
