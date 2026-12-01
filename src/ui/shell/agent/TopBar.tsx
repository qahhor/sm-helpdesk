import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import type { StaffRole } from '@/modules/hdu/pref';
import { localeNames } from '@/i18n/messages';
import { Link } from '@/i18n/navigation';
import { Logo } from '@/ui/brand/Logo';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { AGENT_NAV_GROUPS, ENABLED_MILESTONES, visibleItems } from './nav-config';
import { type NavGroupView, SectionsMenu } from './SectionsMenu';

/**
 * Верхняя панель рабочего места по образцу Smartup Web: тёмная в обеих темах, высота 52 px,
 * логотип для тёмного фона, пять групп разделов, справа язык, тема и меню пользователя.
 * Пункты с ролями видны только своим ролям; без роли (витрина компонентов) только общие пункты.
 * На телефоне (уже 600 px) промежутки между частями панели меньше, название "Hub" и подпись кнопки "Разделы" читает
 * только программа экранного доступа (как в шапке клиента): панель помещается в экран 360 px без прокрутки вбок
 * (волна 5, задача 1). Логотип не сжимается. Промежутки меньше и до ширины ноутбука: на 600 px узбекские подписи языка и
 * меню иначе выводили панель за край на 3 px (проверка K1-K2, F15).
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
  const groups: NavGroupView[] = AGENT_NAV_GROUPS.map((group) => ({
    key: group.key,
    label: t(`agent.nav.groups.${group.key}`),
    items: visibleItems(group, ENABLED_MILESTONES, role, { kbManager, kbCandidates }).map((item) => ({
      key: item.key,
      href: item.href,
      label: t(item.labelKey ?? `agent.nav.items.${item.key}`),
    })),
  }));

  return (
    <header className="sticky top-0 z-40 flex h-header shrink-0 items-center gap-4 bg-header px-4 max-laptop:gap-2 text-header-foreground">
      <Link href="/agent" className="inline-flex shrink-0 items-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Logo onDark withProductName className="max-tablet:[&>span]:sr-only" />
      </Link>
      <nav aria-label={t('agent.nav.sections')} className="flex items-center">
        <SectionsMenu groups={groups} sectionsLabel={t('agent.nav.sections')} emptyLabel={t('agent.nav.soon')} loadingLabel={t('agent.nav.menuLoading')} failedLabel={t('agent.nav.menuFailed')} />
      </nav>
      <div className="ms-auto flex items-center">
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
        {bell}
        {userMenu}
      </div>
    </header>
  );
}
