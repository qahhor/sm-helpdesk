import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { SEARCH_COLLECTIONS, SEARCH_SETTINGS_LIMITS, searchIndexSnapshot } from '@/modules/hdc/api';
import { searchSettingsText } from '@/modules/hdk/api/search-settings';
import { requireStaffActor } from '@/modules/hdu/api';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../sections';
import { SearchSettings } from './SearchSettings';
import { KINDS } from './view';

export const generateMetadata = localizedTitle('agent.settings.search.title');

export default async function SearchSettingsPage() {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const [t, s, locale, nav, texts, snapshot] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.settings.search'), getLocale(),
    settingsNav('search'), searchSettingsText(staff), searchIndexSnapshot(staff),
  ]);
  const limits = {
    synonyms: SEARCH_SETTINGS_LIMITS.synonymSets, stems: SEARCH_SETTINGS_LIMITS.stems, curation: SEARCH_SETTINGS_LIMITS.curationRules,
  };
  const editors = KINDS.map(kind => ({
    kind, initial: texts[kind], limit: limits[kind], title: s(`${kind}.title`), label: s(`${kind}.label`),
    intro: s(`${kind}.intro`), example: s(`${kind}.example`), save: s(`${kind}.save`), saved: s(`${kind}.saved`),
  }));
  return (
    <>
      <PageHeader title={s('title')} breadcrumbsLabel={t('breadcrumbs')} breadcrumbs={[
        { label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') },
      ]} />
      <SettingsLayout {...nav}>
        <SearchSettings initial={snapshot} editors={editors}
          collections={SEARCH_COLLECTIONS.map(value => ({ value, label: s('collections.' + value) }))}
          reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + '/agent/settings/search')}`}
          labels={{
            ui: s.raw('ui'), states: s.raw('states'), jobs: s.raw('jobs'), errors: s.raw('errors'), reauth: s('reauth'),
          }} />
      </SettingsLayout>
    </>
  );
}
