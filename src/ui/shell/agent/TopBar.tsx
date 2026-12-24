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
import { AGENT_SETTINGS, settingsHref } from './nav-config';
import { staffNavGroups } from './nav-view';
import { type NavExtras, type NavGroupView, SectionsMenu } from './SectionsMenu';
import { GroupTabs } from './StaffNav';

/**
 * Верхняя панель рабочего места по образцу Smartup Web: тёмная в обеих темах, высота 52 px, логотип для тёмного фона,
 * от 1024 px группы разделов ссылками (пункты группы в меню слева, план U2, шаг U2-3; решение 0382), справа поиск (палитра команд), язык, тема, шестерёнка настроек (admin и care),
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
  clientCare = false,
}: {
  userMenu?: ReactNode;
  bell?: ReactNode;
  role: StaffRole | null;
  kbManager?: boolean;
  kbCandidates?: boolean;
  clientCare?: boolean;
}) {
  const t = await getTranslations();
  const tabs = staffNavGroups(t, role, { kbManager, kbCandidates, clientCare });
  // Кнопка "Разделы" ниже 1024 px: все группы одним списком.
  const groups: NavGroupView[] = tabs.map((group) => ({ key: group.key, label: group.label, columns: [{ key: 'main', items: group.items }] }));
  const settings = settingsHref(role);
  const extras: NavExtras = {
    ...(role ? { search: t('agent.nav.search') } : {}),
    ...(settings ? { settings: { href: settings, label: t('agent.nav.settings'), match: AGENT_SETTINGS.match } } : {}),
  };

  return (
    <header className="sticky top-0 z-header flex h-header shrink-0 items-center gap-4 bg-header px-4 max-laptop:gap-2 max-tablet:gap-0.5 max-tablet:px-1 text-header-foreground">
      <Link href="/agent" className="inline-flex shrink-0 items-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Logo onDark live withProductName hideProductNameOnPhone />
      </Link>
      <nav aria-label={t('agent.nav.sections')} className="flex items-center">
        <GroupTabs groups={tabs} />
        <div className="laptop:hidden">
          <SectionsMenu groups={groups} sectionsLabel={t('agent.nav.sections')} extras={extras} loadingLabel={t('agent.nav.menuLoading')} failedLabel={t('agent.nav.menuFailed')} />
        </div>
      </nav>
      <div className="ms-auto flex items-center">
        {role && <PaletteButton label={t('agent.nav.search')} title={t('agent.nav.searchTitle')} keys={t('agent.nav.searchKeys')} />}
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
            appearance: t.raw('common.theme.appearance'),
          }}
        />
        {settings && <SettingsLink href={settings} match={AGENT_SETTINGS.match} label={t('agent.nav.settings')} />}
        {bell}
        {userMenu}
      </div>
    </header>
  );
}
