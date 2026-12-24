import { CopyPlus, MessagesSquare, Pencil, Plus, Search } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { listAllTemplates, listModuleOptions } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { CopyButton } from '@/ui/components/copy-button';
import { Select } from '@/ui/components/select';
import { SectionTitle } from '@/ui/components/typography';
import { cn } from '@/ui/cn';
import { wholeListFooter } from '@/ui/components/list-footer';
import { BASE, LANGUAGES, STATES, TRANSLATIONS, answerExcerpt, queryFor, readFilters, templateList } from './directory';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';

export const generateMetadata = localizedTitle('agent.settings.templates.title');

// FR-AG-06. Администратор видит и выключенные шаблоны, в подсказке сотрудника доступны только включённые.
export default async function TemplatesSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/templates'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.templates');
  const c = await getTranslations('common');
  const params = await searchParams;
  const done = firstParam(params.done);
  const filters = readFilters(params);
  const suffix = queryFor(filters);
  const savedCode = firstParam(params.savedCode);
  const templates = await listAllTemplates(staff);
  const { rows, counts } = templateList(templates, filters);
  // Модули шаблонов, в том числе скрытые загрузкой справочника: подпись не теряет модуль (план HDR1, Б1).
  const modules = await listModuleOptions(staff.actor, await getLocale(), templates.map((template) => template.moduleId));
  const moduleName = (id: string | null) => {
    const choice = id ? modules.find((item) => item.moduleId === id) : undefined;
    if (!choice) return m('anyModule');
    return choice.passive ? m('hiddenModule', { name: choice.name }) : choice.name;
  };
  return (
    <>
      <PageHeader
        title={m('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('templates')}>
        {done === 'saved' && (
          <FocusNotice trigger={savedCode} dropParams={['done', 'savedCode']}>
            <Alert tone="success">
              {m('saved')}
              {savedCode && !rows.some(row => row.shortcut === savedCode) && (
                <Link href={BASE + queryFor(readFilters({ q: savedCode }))} className="ms-2 font-semibold underline">{m('ui.show')}</Link>
              )}
            </Alert>
          </FocusNotice>
        )}
        <Card className="@container flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={cn("min-w-0 flex-auto basis-80 space-y-1", templates.length > 0 && "hidden @md:block")}>
              <SectionTitle className="flex flex-wrap items-center gap-2">
                <MessagesSquare aria-hidden className="size-5 text-link" />{m('ui.used')}
                <kbd className="rounded-control border border-border bg-card-soft px-2 py-0.5 font-mono text-sm text-link">{m('ui.codeExample')}</kbd>
              </SectionTitle>
              <p className="max-w-2xl text-sm text-secondary-foreground">{m('intro')}</p>
            </div>
            <Link href={BASE + '/new' + suffix} className={buttonVariants({ className: 'h-auto min-h-control max-w-full whitespace-normal' })}>
              <Plus aria-hidden className="size-4" />{m('newTemplate')}
            </Link>
          </div>
          {templates.length > 0 && <>
            <nav aria-label={m('ui.scope')} className="flex flex-wrap gap-1 border-t border-border pt-3">
              {STATES.map(state => (
                <Link key={state} href={BASE + queryFor({ ...filters, state })} scroll={false}
                  aria-current={filters.state === state ? 'page' : undefined}
                  className={cn('inline-flex min-h-control items-center gap-1 rounded-control px-1.5 text-caption font-semibold @md:gap-2 @md:px-3 @md:text-sm',
                    filters.state === state ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-accent')}>
                  {m(`ui.${state}`)} <span className="text-caption tabular-nums">{counts[state]}</span>
                </Link>
              ))}
            </nav>
            <form method="get" aria-label={m('search')} className="grid min-w-0 gap-2 @md:grid-cols-2 @4xl:grid-cols-12">
              {filters.state !== 'all' && <input type="hidden" name="state" value={filters.state} />}
              <div className="relative min-w-0 @md:col-span-2 @4xl:col-span-4">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground" aria-hidden />
                <Input id="templates-q" key={filters.q} name="q" type="search" data-live-search="" aria-label={m('search')}
                  defaultValue={filters.q} maxLength={100} placeholder={m('ui.search')} className="ps-9" />
              </div>
              <div className="flex min-w-0 @4xl:col-span-3">
                <Select id="templates-module" name="module" key={filters.module} defaultValue={filters.module} aria-label={m('module')}>
                  <option value="">{m('ui.any')}</option>
                  <option value="shared">{m('ui.shared')}</option>
                  {modules.map(option => <option key={option.moduleId} value={option.moduleId}>{moduleName(option.moduleId)}</option>)}
                </Select>
              </div>
              <div className="flex min-w-0 @4xl:col-span-3">
                <Select id="templates-translation" name="translation" key={filters.translation} defaultValue={filters.translation} aria-label={m('ui.translation')}>
                  <option value="">{m('ui.anyTranslation')}</option>
                  {TRANSLATIONS.map(lang => <option key={lang} value={lang}>{m(`ui.${lang}`)}</option>)}
                </Select>
              </div>
              <SubmitButton variant="secondary" className="h-field @md:col-span-2">{m('find')}</SubmitButton>
            </form>
            {suffix && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span role="status" className="text-secondary-foreground">{c('list.count', { shown: rows.length, total: templates.length })}</span>
              {rows.length > 0 && <Link href={BASE} className="text-link hover:underline">{c('list.resetFilters')}</Link>}
            </div>}
          </>}
        </Card>
        {!templates.length ? (
          <Card><EmptyState title={m('emptyTitle')} text={m('emptyText')} /></Card>
        ) : !rows.length ? (
          <Card><EmptyState kind="no-results" text={m('nothing')} reset={{ href: BASE, label: c('list.resetFilters') }} /></Card>
        ) : (
          <TableFrame className="@container" label={m('listLabel')} footer={await wholeListFooter(rows.length)}>
            <Table aria-label={m('listLabel')} className="block @4xl:table @4xl:table-fixed">
              <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
                <tr>
                  <Th className="w-2/5">{m('columns.title')}</Th>
                  <Th>{m('columns.module')}</Th>
                  <Th>{m('columns.languages')}</Th>
                  <Th>{m('columns.state')}</Th>
                  <Th className="text-end">{m('ui.actions')}</Th>
                </tr>
              </THead>
              <tbody className="block @4xl:table-row-group">
                {rows.map(template => {
                  const edit = BASE + '/' + template.templateId + suffix;
                  const languages = LANGUAGES.filter(lang => template.body[lang]?.trim());
                  const code = '/' + template.shortcut;
                  const snippet = answerExcerpt(template.body, filters.q);
                  return (
                    <Tr key={template.templateId} className="grid min-w-0 grid-cols-2 items-center gap-2 p-3 @4xl:table-row @4xl:p-0">
                      <th scope="row" className="col-span-2 min-w-0 text-start align-middle font-normal wrap-anywhere @4xl:px-3 @4xl:py-2">
                        <div className="flex flex-wrap items-center gap-x-2">
                          <span className="font-semibold">{template.title}</span>
                          <div className="flex min-w-0 flex-wrap items-center gap-1">
                            <Link href={edit} prefetch={false} className="min-w-0 font-semibold text-link hover:underline"><code>{code}</code></Link>
                            <CopyButton text={code} label={m('ui.copyCode') + ' ' + template.title} copiedLabel={m('ui.copied')} />
                          </div>
                        </div>
                        <p className="line-clamp-2 text-sm text-secondary-foreground" lang={snippet.lang}>{snippet.text}</p>
                      </th>
                      <Td className="col-span-2 h-auto min-w-0 p-0 wrap-anywhere @4xl:px-3 @4xl:py-2">{moduleName(template.moduleId)}</Td>
                      <Td className="h-auto p-0 @4xl:px-3 @4xl:py-2">
                        <span className="sr-only">{m('columns.languages')} </span>
                        <span className="text-caption font-semibold uppercase">{languages.join(', ')}</span>
                      </Td>
                      <Td className="h-auto p-0 text-end @4xl:px-3 @4xl:py-2 @4xl:text-start">
                        <StatusLabel tone={template.isEnabled ? 'green' : 'gray'}>{template.isEnabled ? m('enabledState') : m('disabled')}</StatusLabel>
                      </Td>
                      <Td className="col-span-2 h-auto p-0 @4xl:px-3 @4xl:py-2">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Link href={edit} prefetch={false} title={m('ui.edit')} aria-label={m('ui.edit')}
                            className={buttonVariants({ variant: 'ghost', className: 'min-w-control px-2 text-link' })}>
                            <Pencil className="size-4" aria-hidden /><span className="@4xl:hidden">{m('ui.edit')}</span>
                          </Link>
                          <Link href={BASE + '/new' + queryFor(filters, { copy: template.templateId })} prefetch={false}
                            title={m('ui.duplicate')} aria-label={m('ui.duplicate')} className={buttonVariants({ variant: 'ghost', className: 'min-w-control px-2' })}>
                            <CopyPlus className="size-4" aria-hidden /><span className="hidden @xs:inline @4xl:hidden">{m('ui.duplicate')}</span>
                          </Link>
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </TableFrame>
        )}
      </SettingsLayout>
    </>
  );
}
