import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { listAllTemplates, listModuleOptions, searchTemplates } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { wholeListFooter } from '@/ui/components/list-footer';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';

export const generateMetadata = localizedTitle('agent.settings.templates.title');

// "Шаблоны ответов" (FR-AG-06): заготовки на языках портала, вызываются кодом после "/" в поле ответа. Ведёт
// администратор, сотрудники только вставляют. Список таблицей с поиском по коду и названию, новый шаблон и правка на
// своих страницах, как у макросов (план HDR1, Е).

const LANGUAGES = ['ru', 'uz', 'en'] as const;
const QUERY_MAX = 100;

export default async function TemplatesSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/templates'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.templates');
  const c = await getTranslations('common');
  const params = await searchParams;
  const done = firstParam(params.done);
  const query = (firstParam(params.q) ?? '').slice(0, QUERY_MAX);
  const templates = await listAllTemplates(staff);
  const found = searchTemplates(templates, query);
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
        {done === 'saved' && <Alert tone="success">{m('saved')}</Alert>}
        <p className="text-secondary-foreground">{m('intro')}</p>
        {templates.length === 0 ? (
          <>
            <Link href="/agent/settings/templates/new" className={buttonVariants({ className: 'self-start' })}>
              {m('newTemplate')}
            </Link>
            <Card>
              <EmptyState title={m('emptyTitle')} text={m('emptyText')} />
            </Card>
          </>
        ) : (
          <>
            <form method="get" aria-label={m('search')}>
              <ListToolbar
                action={
                  <Link href="/agent/settings/templates/new" className={buttonVariants()}>
                    {m('newTemplate')}
                  </Link>
                }
                search={
                  <div className="flex max-w-md flex-1 items-end gap-2">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <Label htmlFor="templates-q">{m('search')}</Label>
                      <Input id="templates-q" name="q" type="search" defaultValue={query} maxLength={QUERY_MAX} />
                    </div>
                    <SubmitButton variant="secondary">{m('find')}</SubmitButton>
                  </div>
                }
                filters={
                  query ? (
                    <Link href="/agent/settings/templates" className="text-sm text-link underline-offset-2 hover:underline">
                      {c('list.resetFilters')}
                    </Link>
                  ) : undefined
                }
                count={query ? c('list.count', { shown: found.length, total: templates.length }) : undefined}
              />
            </form>
            {found.length === 0 ? (
              <Card>
                <EmptyState kind="no-results" text={m('nothing')} reset={{ href: '/agent/settings/templates', label: c('list.resetFilters') }} />
              </Card>
            ) : (
              <TableFrame label={m('listLabel')} footer={await wholeListFooter(found.length)}>
                <Table aria-label={m('listLabel')}>
                  <THead>
                    <tr>
                      {(['shortcut', 'title', 'module', 'languages', 'state'] as const).map((column) => (
                        <Th key={column}>{m(`columns.${column}`)}</Th>
                      ))}
                    </tr>
                  </THead>
                  <tbody>
                    {found.map((template) => (
                      <Tr key={template.templateId}>
                        <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                          <Link href={`/agent/settings/templates/${template.templateId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                            <code>/{template.shortcut}</code>
                          </Link>
                        </th>
                        <Td className="break-words">{template.title}</Td>
                        <Td>{moduleName(template.moduleId)}</Td>
                        <Td>{LANGUAGES.filter((language) => template.body[language]?.trim()).join(', ')}</Td>
                        <Td>
                          <StatusLabel tone={template.isEnabled ? 'green' : 'gray'}>{m(template.isEnabled ? 'enabledState' : 'disabled')}</StatusLabel>
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableFrame>
            )}
          </>
        )}
      </SettingsLayout>
    </>
  );
}
