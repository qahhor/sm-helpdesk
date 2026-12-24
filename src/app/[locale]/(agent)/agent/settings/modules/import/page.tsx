import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { MODULES_FILE_MAX_BYTES } from '@/modules/hdr/api/modules';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { MODULES_PATH } from '../directory';
import { ImportForm } from './ImportForm';

export const generateMetadata = localizedTitle('agent.settings.modules.file.title');

// Загрузка справочника модулей файлом (план HDR2, 0.1): проверка показывает изменения, загрузка выполняет ровно их.
export default async function ModulesImportPage() {
  await requireStaffActor({ roles: ['admin'] });
  const [locale, t, m, f, nav] = await Promise.all([getLocale(), getTranslations('agent'), getTranslations('agent.settings.modules'), getTranslations('agent.settings.modules.file'), settingsNav('modules')]);
  return (
    <>
      <PageHeader
        title={f('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title'), href: MODULES_PATH }, { label: f('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        <ImportForm
          maxBytes={MODULES_FILE_MAX_BYTES}
          backHref={MODULES_PATH}
          reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${MODULES_PATH}/import`)}`}
          labels={{
            intro: f('intro'), file: f('file'), fileHint: f('fileHint'), mode: f('mode'), merge: f('merge'), mergeHint: f('mergeHint'), replace: f('replace'), replaceHint: f('replaceHint'),
            check: f('check'), checking: f('checking'), apply: f('apply'), result: f('result'), problems: f('problems'), tooBig: f('tooBig'), unreadable: f('unreadable'),
            back: m('form.back'), reauth: m('reauth'),
          }}
        />
      </SettingsLayout>
    </>
  );
}
