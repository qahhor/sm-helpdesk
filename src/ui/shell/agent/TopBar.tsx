import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import type { StaffRole } from '@/modules/hdu/pref';
import { localeNames } from '@/i18n/messages';
import { Link } from '@/i18n/navigation';
import { Logo } from '@/ui/brand/Logo';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { PaletteButton, SettingsLink } from './HeaderTools';
import { AGENT_SETTINGS, labelKeyOf, matchPathsOf, menuColumns, menuGroups, settingsHref } from './nav-config';
import { type NavExtras, type NavGroupView, SectionsMenu } from './SectionsMenu';

/**
 * Верхняя панель рабочего места по образцу Smartup Web: тёмная в обеих темах, высота 52 px, логотип для тёмного фона,
 * группы разделов с мегаменю, справа поиск (палитра команд), язык, тема, шестерёнка настроек (admin и care),
 * уведомления и меню пользователя (план U1, решения 1-3; решение 0299). Группы и пункты из nav-config.ts: только
 * доступные роли, пустых групп нет; без роли (витрина компонентов) только общие пункты, без поиска и настроек.
 * На телефоне (уже 600 px) промежутки между частями панели меньше, название "Hub" и подпись кнопки "Разделы" читает
 * только программа экранного доступа (как в шапке клиента): панель помещается в экран 360 px без прокрутки вбок
 * (волна 5, задача 1). Ниже 1024 px поиск и настройки уходят в меню "Разделы" по той же причине. Логотип не сжимается.
 */
export async function TopBar({
  userMenu,
  bell,
  role,
  kbManager = false,
  kbCandidates = false,
}: {
  userMenu?: ReactNode;
  bell?: ReactNode;
  role: StaffRole | null;
  kbManager?: boolean;
  kbCandidates?: boolean;
}) {
  const t = await getTranslations();
  const groups: NavGroupView[] = menuGroups(role, { kbManager, kbCandidates }).map((group) => ({
    key: group.key,
    label: t(`agent.nav.groups.${group.key}`),
    columns: menuColumns(group.items).map((column) => ({
      key: column.key,
      ...(column.key === 'main' ? {} : { title: t(`agent.nav.columns.${column.key}`) }),
      items: column.items.map((item) => ({ key: item.key, href: item.href, label: t(labelKeyOf(item)), match: matchPathsOf(item) })),
    })),
  }));
  const settings = settingsHref(role);
  const extras: NavExtras = {
    ...(role ? { search: t('agent.nav.search') } : {}),
    ...(settings ? { settings: { href: settings, label: t('agent.nav.settings'), match: AGENT_SETTINGS.match } } : {}),
  };

  return (
    <header className="sticky top-0 z-40 flex h-header shrink-0 items-center gap-4 bg-header px-4 max-laptop:gap-2 max-tablet:gap-1 max-tablet:px-2 text-header-foreground">
      <Link href="/agent" className="inline-flex shrink-0 items-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Logo onDark withProductName className="max-tablet:[&>span]:sr-only" />
      </Link>
      <nav aria-label={t('agent.nav.sections')} className="flex items-center">
        <SectionsMenu groups={groups} sectionsLabel={t('agent.nav.sections')} extras={extras} loadingLabel={t('agent.nav.menuLoading')} failedLabel={t('agent.nav.menuFailed')} />
      </nav>
      <div className="ms-auto flex items-center">
        {role && <PaletteButton label={t('agent.nav.search')} title={t('agent.nav.searchTitle')} />}
        <LanguageSwitcher
          locale={(await getLocale()) as Locale}
          names={await localeNames()}
          label={t('common.language.label')}
        />
        <ThemeSwitch
          labels={{
            label: t('common.theme.label'),
            light: t('common.theme.light'),
            dark: t('common.theme.dark'),
            system: t('common.theme.system'),
          }}
        />
        {settings && <SettingsLink href={settings} match={AGENT_SETTINGS.match} label={t('agent.nav.settings')} />}
        {bell}
        {userMenu}
      </div>
    </header>
  );
}
