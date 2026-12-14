import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { listModuleOptions } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { TemplateForm } from '../TemplateForm';

export const generateMetadata = localizedTitle('agent.settings.templates.newTitle');

// Новый шаблон ответа (FR-AG-06; план HDR1, Е): своя страница, как у макросов. После сохранения возврат к списку.
export default async function NewTemplatePage() {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.templates');
  const modules = await listModuleOptions(staff.actor, await getLocale(), []);
  return (
    <>
      <PageHeader
        title={m('newTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: m('title'), href: '/agent/settings/templates' },
          { label: m('newTitle') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('templates')}>
        <TemplateForm template={null} modules={modules} />
      </SettingsLayout>
    </>
  );
}
