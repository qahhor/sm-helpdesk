import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdrError, listModuleOptions, readTemplate } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { BASE, readFilters, queryFor } from '../directory';
import { TemplateForm } from '../TemplateForm';

export const generateMetadata = localizedTitle('agent.settings.templates.title');

// Правка шаблона ответа (FR-AG-06; план HDR1, Е): своя страница, как у макросов. Неизвестный или неверный
// идентификатор: 404. После сохранения возврат к списку с итогом.
export default async function TemplatePage({ params, searchParams }: PageProps<'/[locale]/agent/settings/templates/[templateId]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const filters = readFilters(await searchParams);
  const { templateId } = await params;
  const template = await readTemplate(staff, templateId).catch((error: unknown) => {
    if (isHdrError(error) && error.code === 'invalid_input') return null;
    throw error;
  });
  if (!template) notFound();
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.templates');
  const modules = await listModuleOptions(staff.actor, await getLocale(), [template.moduleId]);
  return (
    <>
      <PageHeader
        title={template.title}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: m('title'), href: BASE + queryFor(filters) },
          { label: template.title },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('templates')}>
        <TemplateForm template={template} modules={modules} filters={filters} />
      </SettingsLayout>
    </>
  );
}
