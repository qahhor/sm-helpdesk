import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { BASE, queryFor, readFilters } from '../directory';
import { isHdrError, listModuleOptions, readTemplate } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { TemplateForm } from '../TemplateForm';

export const generateMetadata = localizedTitle('agent.settings.templates.newTitle');

// Новый шаблон ответа (FR-AG-06; план HDR1, Е): своя страница, как у макросов. После сохранения возврат к списку.
export default async function NewTemplatePage({ searchParams }: PageProps<'/[locale]/agent/settings/templates/new'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.templates');
  const params = await searchParams;
  const filters = readFilters(params);
  const copy = typeof params.copy === 'string' ? await readTemplate(staff, params.copy).catch((error: unknown) => {
    if (isHdrError(error) && error.code === 'invalid_input') return null;
    throw error;
  }) : null;
  if (params.copy && !copy) notFound();
  const modules = await listModuleOptions(staff.actor, await getLocale(), []);
  return (
    <>
      <PageHeader
        title={m('newTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: m('title'), href: BASE + queryFor(filters) },
          { label: m('newTitle') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('templates')}>
        <TemplateForm template={null} copy={copy} modules={modules} filters={filters} />
      </SettingsLayout>
    </>
  );
}
