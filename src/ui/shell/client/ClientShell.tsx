import { getLocale, getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { Link } from '@/i18n/navigation';
import { Logo } from '@/ui/brand/Logo';
import { cn } from '@/ui/cn';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { BottomNav } from './BottomNav';
import { CLIENT_NAV, type ClientNavItem } from './nav-config';
import { TopNav } from './TopNav';
import { OfflineNotice } from '@/ui/components/OfflineNotice';
import { FooterLinks } from '@/ui/reader/ReaderFooter';

/**
 * Оболочка кабинета клиента: сначала телефон (ТЗ 8.1).
 * Шапка 52 px как в Smartup Web. До 600 px навигация в нижней панели, от 600 до 1023 px в строке под шапкой, от 1024 px
 * в тёмной шапке (план U2, шаг U2-5е).
 * data-zone="client" включает размеры зоны клиента: текст 16 px, цель нажатия не меньше 44 px.
 * Активную организацию (org), колокольчик уведомлений (bell) и меню пользователя (userMenu) строит раскладка кабинета
 * из проверенной сессии.
 */
export async function ClientShell({
  children,
  org,
  userMenu,
  bell,
  chat,
  support,
  policy = false,
}: {
  children: ReactNode;
  org?: ReactNode;
  userMenu?: ReactNode;
  bell?: ReactNode;
  /** Значок "Чат с поддержкой" в шапке (план U1, решение 4): строит раскладка кабинета. */
  chat?: ReactNode;
  /** Показываемый адрес поддержки (решение 23 вехи M4): первый пункт подвала. Не задан: пункта нет. */
  support?: string | null;
  /** Утверждена политика обработки данных: ссылка на неё в подвале (решение 0017). */
  policy?: boolean;
}) {
  const t = await getTranslations();
  const items: ClientNavItem[] = CLIENT_NAV.map(({ key, href }) => ({ key, href, label: t(`client.nav.${key}`) }));
  const navLabel = t('client.nav.label');

  return (
    <div data-zone="client" className="flex min-h-dvh flex-col bg-background text-base text-foreground">
      <a
        href="#main"
        className="sr-only z-skip-link rounded-control bg-card px-4 py-3 font-semibold text-link focus:not-sr-only focus:fixed focus:start-2 focus:top-2"
      >
        {t('common.skipToContent')}
      </a>
      <header className="sticky top-0 z-header flex h-header shrink-0 items-center gap-2 bg-header px-4 text-header-foreground">
        {/* Ссылки и переключатели уже есть в HTML. Браузер подключает их отдельно от содержимого страницы
            (решение 0470). Смена организации и меню с выходом остаются вне границ из-за серверных действий. */}
        <Suspense>
          <Link href="/" prefetch={false} className="inline-flex min-h-11 min-w-11 items-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {/* С организацией в шапке на телефоне не хватает места: название продукта читает программа экранного доступа. */}
            <Logo onDark live withProductName hideProductNameOnPhone={Boolean(org)} />
          </Link>
          {/* Как на холсте: разделы сразу за логотипом, организация за ними. */}
          <TopNav items={items} label={navLabel} placement="header" />
        </Suspense>
        {org && <div className="flex min-w-0 items-center">{org}</div>}
        <div className="ms-auto flex shrink-0 items-center">
          <Suspense>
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
            {chat}
          </Suspense>
          {bell}
          {userMenu}
        </div>
      </header>
      <Suspense>
        <TopNav items={items} label={navLabel} />
      </Suspense>
      {/* "Нет сети" (ТЗ 8.5; решение 0306): под шапкой, не уходит при прокрутке, введённый текст не теряется. */}
      <OfflineNotice labels={{ offline: t('client.offline.offline'), held: t('client.offline.held'), back: t('client.offline.back') }} />
      {/* Сетка кабинета на компьютере (решение 0302): строка меню и содержимое от одного края шириной --container-client.
          Страница с data-wide у верхнего блока (главная в две колонки, списки) занимает её целиком, остальные держат
          ширину чтения. */}
      <main
        id="main"
        className={cn(
          'mx-auto flex w-full max-w-client flex-1 flex-col gap-6 px-4 pt-6 [&>*:not([data-wide])]:max-w-client-text',
          'pb-6',
        )}
      >
        {children}
      </main>
      {/* Подвал как в справке (план U2, шаг U2-6д; решение 0389): полоса на фоне карточки во всю ширину, ссылки по сетке
          кабинета (решение 0306). На телефоне полоса стоит над нижним меню, а не под ним. */}
      <footer
        data-testid="client-footer"
        className="mb-[calc(var(--spacing-nav-tab)+env(safe-area-inset-bottom))] w-full border-t border-border bg-card py-2 tablet:mb-0"
      >
        <nav aria-label={t('client.footer.label')} className="mx-auto w-full max-w-client px-4 text-sm text-secondary-foreground">
          <FooterLinks
            locale={(await getLocale()) as Locale}
            policy={policy}
            labels={{
              phoneLabel: t('kbReader.footer.phoneLabel'),
              phone: t('kbReader.footer.phone'),
              site: t('kbReader.footer.site'),
              privacy: t('common.legal.privacy'),
              releases: t('releaseReader.title'),
            }}
            first={
              support
                ? t.rich('client.footer.support', {
                    address: () => (
                      <a href={`mailto:${support}`} className="inline-flex min-h-11 items-center text-link underline underline-offset-2">
                        {support}
                      </a>
                    ),
                  })
                : null
            }
          />
        </nav>
      </footer>
      <Suspense>
        <BottomNav items={items} label={navLabel} />
      </Suspense>
    </div>
  );
}
