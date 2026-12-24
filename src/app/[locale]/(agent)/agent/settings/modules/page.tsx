import { ArrowDown, ArrowUp, Download, Pencil, Plus, Upload } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { listAllTemplates } from '@/modules/hdr/api';
import { listModuleDirectory } from '@/modules/hdr/api/modules';
import { moduleTicketCounts } from '@/modules/hdt/api/module-usage';
import { requireStaffActor } from '@/modules/hdu/api';
import { listRules, ruleModuleIds } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button-variants';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { PageHeader } from '@/ui/components/PageHeader';
import { SearchField } from '@/ui/components/SearchField';
import { Segmented } from '@/ui/components/Segmented';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';
import { moveModuleAction, setModuleStateAction } from './actions';
import { MoveNotice } from './MoveNotice';
import { missingLanguages, moduleDirectory, MODULES_PATH, queryFor, readFilters, VIEWS } from './directory';

export const generateMetadata = localizedTitle('agent.settings.modules.title');

const DONE = new Set(['created', 'saved', 'hidden', 'restored', 'imported']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);

/** Сколько раз встречается каждый модуль. */
function countBy(ids: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

// "Модули продукта" (FR-ADM-04; план HDR2, 0.1): список в том порядке, в котором его видит клиент. Удаления нет: модуль
// скрывается, а обращения, шаблоны и правила его сохраняют.
export default async function ModulesSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/modules'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const [params, locale, t, m, c, modules, tickets, templates, rules, nav] = await Promise.all([
    searchParams, getLocale(), getTranslations('agent'), getTranslations('agent.settings.modules'), getTranslations('common'),
    listModuleDirectory(staff), moduleTicketCounts(staff), listAllTemplates(staff), listRules(staff), settingsNav('modules'),
  ]);
  const filters = readFilters(params);
  const { rows, counts } = moduleDirectory(modules, filters);
  const done = firstParam(params.done);
  const error = firstParam(params.error);
  const nameOf = (row: { name: { ru: string } & Record<string, string | undefined> }) => row.name[locale] || row.name.ru;
  const byId = new Map(modules.map((row) => [row.moduleId, row]));
  const inTemplates = countBy(templates.flatMap((item) => (item.moduleId ? [item.moduleId] : [])));
  const inRules = countBy(rules.flatMap((rule) => [...new Set(ruleModuleIds(rule.conditions))]));
  const movable = filters.view === 'active' && !filters.find;
  const movedTo = done === 'moved' ? rows.findIndex((row) => row.moduleId === firstParam(params.moved)) : -1;
  const add = (
    <Link href={`${MODULES_PATH}/new${queryFor(filters)}`} className={buttonVariants()}>
      <Plus aria-hidden className="size-4" />{m('add')}
    </Link>
  );
  const upload = (
    <Link href={`${MODULES_PATH}/import`} className={buttonVariants({ variant: 'secondary' })}>
      <Upload aria-hidden className="size-4" />{m('upload')}
    </Link>
  );
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${MODULES_PATH}${queryFor(filters)}`)}`;

  return (
    <>
      <PageHeader
        title={m('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={add}
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && (
          <FocusNotice trigger={done} dropParams={['done']}>
            <Alert tone="success">{m(`done.${done}` as never)}</Alert>
          </FocusNotice>
        )}
        {movedTo >= 0 && (
          <MoveNotice moduleId={rows[movedTo]!.moduleId} direction={firstParam(params.to) === 'up' ? 'up' : 'down'} index={movedTo}
            text={m('movedTo', { name: nameOf(rows[movedTo]!), place: movedTo + 1, total: rows.length })} />
        )}
        {error && ERRORS.has(error) && (
          <FocusNotice trigger={error} dropParams={['error']}>
            <Alert tone="danger">
              {m(`errors.${error}` as never)}
              {error === 'stale_session' && <a href={reauth} className="ms-2 font-semibold underline">{m('reauth')}</a>}
            </Alert>
          </FocusNotice>
        )}
        <Card className="flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
          <p className="max-w-prose text-sm text-secondary-foreground">{m('intro')}</p>
          <ListToolbar
            filters={
              <>
                {modules.length > 0 && upload}
                {counts.active > 0 && (
                  <a href={`/${locale}${MODULES_PATH}/export`} download className={buttonVariants({ variant: 'secondary' })}>
                    <Download aria-hidden className="size-4" />{m('download')}
                  </a>
                )}
              </>
            }
          />
          {modules.length > 0 && (
            <>
              <SearchField q={filters.find} id="modules-find" name="find" total={rows.length} />
              <Segmented
                soft
                className="self-start"
                label={m('views.label')}
                items={VIEWS.map((view) => ({ key: view, href: MODULES_PATH + queryFor({ ...filters, view }), label: `${m(`views.${view}`)} ${counts[view]}`, active: view === filters.view }))}
              />
            </>
          )}
        </Card>
        {modules.length === 0 ? (
          <Card><EmptyState title={m('empty.title')} text={m('empty.text')} action={upload} /></Card>
        ) : rows.length === 0 ? (
          <Card>
            {filters.find || filters.view === 'active'
              ? <EmptyState kind="no-results" text={m('empty.found')} reset={{ href: MODULES_PATH, label: c('list.resetFilters') }} />
              : <EmptyState kind="no-results" text={m(`empty.${filters.view}`)} reset={{ href: MODULES_PATH, label: c('list.resetFilters') }} />}
          </Card>
        ) : (
          <TableFrame className="@container" label={m('listLabel')}>
            <Table aria-label={m('listLabel')} className="block @3xl:table">
              <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
                <tr>
                  <Th>{m('columns.name')}</Th>
                  <Th>{m('columns.translations')}</Th>
                  <Th numeric>{m('columns.tickets')}</Th>
                  <Th className="text-end">{m('columns.actions')}</Th>
                </tr>
              </THead>
              <tbody className="block @3xl:table-row-group">
                {rows.map((row, index) => {
                  const name = nameOf(row);
                  const parent = row.parentId ? byId.get(row.parentId) : undefined;
                  const missing = missingLanguages(row.name);
                  const used = { name, tickets: tickets.get(row.moduleId) ?? 0, templates: inTemplates.get(row.moduleId) ?? 0, rules: inRules.get(row.moduleId) ?? 0 };
                  const act = row.state === 'active' ? 'hide' : 'restore';
                  const edit = `${MODULES_PATH}/${row.moduleId}${queryFor(filters)}`;
                  return (
                    <Tr key={row.moduleId} data-module-row={row.code} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 @3xl:table-row @3xl:p-0">
                      <th scope="row" className="min-w-0 basis-full text-start align-middle font-normal wrap-anywhere @3xl:px-3 @3xl:py-2">
                        <Link href={edit} prefetch={false} className="font-semibold text-link hover:underline">{name}</Link>
                        <span className="block text-caption text-secondary-foreground">
                          <code>{row.code}</code>
                          {parent && <> · {m('inside', { name: nameOf(parent) })}</>}
                        </span>
                      </th>
                      <Td className="flex items-center p-0 @3xl:table-cell @3xl:px-3 @3xl:py-2">
                        <StatusLabel tone={missing.length > 0 ? 'orange' : 'green'}>
                          <span className="me-1 @3xl:hidden">{m('columns.translations')}:</span>
                          {missing.length > 0 ? m('missing', { languages: missing.join(', ') }) : m('translated')}
                        </StatusLabel>
                      </Td>
                      <Td numeric className="flex items-center p-0 @3xl:table-cell @3xl:px-3 @3xl:py-2">
                        <span className="text-secondary-foreground @3xl:hidden">{m('tickets', { count: used.tickets })}</span>
                        <span className="hidden @3xl:inline">{used.tickets}</span>
                      </Td>
                      <Td className="ms-auto flex items-center p-0 @3xl:table-cell @3xl:px-3 @3xl:py-2">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {row.state === 'active' && (['up', 'down'] as const).map((direction) => (
                            <form key={direction} action={moveModuleAction}>
                              <input type="hidden" name="moduleId" value={row.moduleId} />
                              <input type="hidden" name="direction" value={direction} />
                              <SubmitButton variant="ghost" size="icon" data-move={`${row.moduleId}:${direction}`} aria-label={m(direction, { name })} title={movable ? m(direction, { name }) : m('orderHint')}
                                disabled={!movable || (direction === 'up' ? index === 0 : index === rows.length - 1)}>
                                {direction === 'up' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}
                              </SubmitButton>
                            </form>
                          ))}
                          <Link href={edit} prefetch={false} aria-label={m('edit', { name })} title={m('edit', { name })} className={buttonVariants({ variant: 'ghost', size: 'icon' })}>
                            <Pencil className="size-4" aria-hidden />
                          </Link>
                          <ConfirmDialog
                            action={setModuleStateAction}
                            fields={{ moduleId: row.moduleId, state: act === 'hide' ? 'passive' : 'active', view: filters.view, find: filters.find }}
                            tone="primary"
                            triggerVariant="ghost"
                            size="small"
                            labels={{ open: m(act), title: m(`${act}Title`, { name }), text: m(`${act}Text`, used), confirm: m(act), cancel: m('cancel'), close: m('close') }}
                          />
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
