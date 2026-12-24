import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { BASE, ruleFilters, ruleQuery } from '../directory';
import { RULE_EVENTS } from '@/modules/hdw/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { ruleEditorProps } from '../editor-props';
import { RuleEditor } from '../RuleEditor';
import { EMPTY_DRAFT } from '../rule-draft';

export const generateMetadata = localizedTitle('agent.settings.rules.editor.newTitle');

// Новое правило автоматизации (FR-AUTO-01). Сохраняется выключенным: сначала пробный прогон, потом включение в списке.
export default async function NewRulePage({ searchParams }: PageProps<'/[locale]/agent/settings/rules/new'>) {
  const query = await searchParams;
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.settings.rules');
  const locale = await getLocale();
  const filters = ruleFilters(query, RULE_EVENTS);
  const suffix = ruleQuery(filters);
  const here = `/${locale}/agent/settings/rules/new`;
  const { options, labels, draftKey } = await ruleEditorProps(staff, null);
  return (
    <>
      <PageHeader
        title={r('editor.newTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: r('title'), href: BASE + suffix },
          { label: r('editor.newTitle') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('rules')}>
        <RuleEditor filters={filters} initial={{ ...EMPTY_DRAFT, event: filters.event || EMPTY_DRAFT.event }} options={options} labels={labels} reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here + suffix)}`} state={labels.newDisabled} draftKey={draftKey} />
      </SettingsLayout>
    </>
  );
}
