import { notFound } from 'next/navigation';
import { readMacro } from '@/modules/hdw/api';
import { actionDrafts } from '../../rules/rule-draft';
import { BASE, macroFilters, macroQuery } from '../directory';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { macroEditorProps } from '../editor-props';
import { MacroEditor } from '../MacroEditor';

export const generateMetadata = localizedTitle('agent.settings.macros.editor.newTitle');

// Копию открываем с отдельным ключом черновика и выключаем до проверки шагов.
export default async function NewMacroPage({ searchParams }: PageProps<'/[locale]/agent/settings/macros/new'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.macros');
  const locale = await getLocale();
  const params = await searchParams;
  const filters = macroFilters(params);
  const source = params.copy ? await readMacro(staff, params.copy) : null;
  if (params.copy && !source) notFound();
  const here = `/${locale}${BASE}/new${macroQuery(filters, source ? { copy: source.macroId } : {})}`;
  const { options, labels, draftKey } = await macroEditorProps(staff, null, source?.macroId);
  return (
    <>
      <PageHeader
        title={m('editor.newTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: m('title'), href: BASE + macroQuery(filters) },
          { label: m('editor.newTitle') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('macros')}>
        <MacroEditor key={draftKey} copying={!!source} filters={filters}
          initial={{ name: source?.name ?? '', isEnabled: !source, actions: source ? actionDrafts(source.actions) : [] }}
          options={options} labels={labels} reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`} draftKey={draftKey} />
      </SettingsLayout>
    </>
  );
}
