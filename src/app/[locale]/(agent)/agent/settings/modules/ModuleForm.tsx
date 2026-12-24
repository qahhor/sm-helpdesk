import { getLocale, getTranslations } from 'next-intl/server';
import type { ModuleDirectoryRow } from '@/modules/hdr/api/modules';
import { PageHeader } from '@/ui/components/PageHeader';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../sections';
import { type Filters, MODULES_PATH, parentChoices, queryFor } from './directory';
import { ModuleFields } from './ModuleFields';

/** Страница модуля: новый (row: null) или правка. Повторный вход возвращает на неё же. */
export async function ModuleForm({ row, rows, filters }: { row: ModuleDirectoryRow | null; rows: ModuleDirectoryRow[]; filters: Filters }) {
  const [locale, t, m, f, nav, bar] = await Promise.all([
    getLocale(), getTranslations('agent'), getTranslations('agent.settings.modules'), getTranslations('agent.settings.modules.form'), settingsNav('modules'), saveBarLabels(),
  ]);
  const nameOf = (item: ModuleDirectoryRow) => (item.name as Record<string, string | undefined>)[locale] || item.name.ru;
  const title = row ? nameOf(row) : f('newTitle');
  const back = MODULES_PATH + queryFor(filters);
  const page = `/${locale}${MODULES_PATH}/${row ? row.moduleId : 'new'}${queryFor(filters)}`;
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title'), href: back }, { label: title }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        <ModuleFields
          moduleId={row?.moduleId ?? null}
          defaults={{ code: row?.code ?? '', ru: row?.name.ru ?? '', uz: row?.name.uz ?? '', en: row?.name.en ?? '', parentId: row?.parentId ?? '' }}
          parents={parentChoices(rows, row).map((item) => ({ value: item.moduleId, label: item.state === 'active' ? nameOf(item) : f('hiddenParent', { name: nameOf(item) }) }))}
          filters={filters}
          backHref={back}
          reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(page)}`}
          bar={bar}
          labels={{
            code: f('code'), codeHint: f('codeHint'), codeFixed: f('codeFixed'), codeTaken: f('codeTaken'), ru: f('ru'), uz: f('uz'), en: f('en'), nameHint: f('nameHint'),
            parent: f('parent'), noParent: f('noParent'), screens: row && row.screens > 0 ? f('screens', { count: row.screens }) : '',
            submit: row ? f('save') : f('create'), back: f('back'), reauth: m('reauth'),
            errors: { code: f('codeError'), name: f('nameError'), parentId: f('parentError') },
          }}
        />
      </SettingsLayout>
    </>
  );
}
