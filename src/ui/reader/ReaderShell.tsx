import { Globe } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { getPolicyVersion } from '@/modules/hdc/api/public';
import { publicHomePath, publicHost, publicReleasesPath } from '@/modules/hdk/api/public';
import { Logo } from '@/ui/brand/Logo';
import { READER_TAB } from '@/ui/header-triggers';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { ReaderMenu } from './ReaderMenu';
import { AccountLink } from './AccountLink';
import { LanguageLinks } from './LanguageLinks';
import { ReaderFooter } from './ReaderFooter';
import { ReaderLink } from './ReaderLink';
import { SearchSlot } from './SearchSlot';
import { SiteAddressProvider } from './SiteAddress';

// Начертания первого экрана открытой справки. Файл тот же, что в src/ui/font.css: сборка даёт ему один адрес.
const FONTS = [
  new URL('../fonts/montserrat-500.woff2', import.meta.url),
  new URL('../fonts/montserrat-600.woff2', import.meta.url),
  new URL('../fonts/montserrat-700.woff2', import.meta.url),
];

/**
 * Оболочка открытой справки /{язык}/kb (веха K3, задача Б1; ТЗ 18.9, главная и статья; решения 12 и 14 плана K3).
 * Сначала телефон: шапка 52 px с логотипом и названием "Справка", входом и темой; выбор языка на телефоне в меню шапки
 * (кнопка с глобусом, план IMP2, решение 13; находка P3-22), от планшета ссылками в шапке. Сессию оболочка не читает и кук не ставит: имя вошедшего подставляет браузер
 * (AccountLink), язык меняют три ссылки (LanguageLinks), тему хранит браузер.
 *
 * search: место строки поиска в шапке (SearchSlot). K3 его не заполняет; K4 передаёт сюда свою строку из макета
 * kb/layout.tsx и оболочку не правит. Главная справки ставит строку поиска в тело (макет 18.9) и помечает её
 * data-home-search: строка в шапке на ней скрыта, поле поиска на экране одно (план KB1, решение 7).
 *
 * Подвал (ReaderFooter) на всех страницах: "Не нашли ответ?" прячется там, где блок уже в теле, контакты, политика и
 * релизы остаются (план KB1, решение 10).
 *
 * Ширина (план IMP2, решения 7 и 11): тело по токену ширины текста клиента (--container-client-text); страница с
 * оглавлением сбоку помечает свой блок data-reader-wide, и от ширины ноутбука тело расширяется до --container-client.
 * Поле поиска в шапке не шире текста. Печать (решение 13): шапка и подвал на бумагу не выходят.
 *
 * Шрифт загружается вместе со стилями, а не после них: посетитель приходит с пустым кешем, и текст, набранный запасным
 * шрифтом, после подмены переносился бы иначе (CLS поиска 0,16; решение 0390, дополнение 26.12.2026).
 */
export async function ReaderShell({ children, search }: { children: ReactNode; search?: ReactNode }) {
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const names = await localeNames();
  const languageLabel = t('kbReader.language.label');
  // Домен базы (план HDK3, Д4): ссылки короче, вход на портале, в подвале ссылки базы.
  const host = await publicHost();
  return (
    <SiteAddressProvider site={host.address}>
      {FONTS.map((font) => (
        <link key={font.pathname} rel="preload" as="font" type="font/woff2" href={font.pathname} crossOrigin="anonymous" />
      ))}
    <div data-zone="client" data-reader="public" className="group/reader flex min-h-dvh flex-col bg-background text-base text-foreground">
      <a href="#main" className="sr-only z-skip-link rounded-control bg-card px-4 py-3 font-semibold text-link focus:not-sr-only focus:fixed focus:start-2 focus:top-2">
        {t('common.skipToContent')}
      </a>
      {/* Шапка без ожидания данных доступна в HTML. Её меню и поиск подключаются отдельно от статьи. */}
      <Suspense>
        <header className="flex min-h-header shrink-0 flex-wrap items-center gap-x-2 bg-header px-4 text-header-foreground print:hidden">
          <ReaderLink
            href={publicHomePath(locale)}
            aria-label={t('kbReader.toHome')}
            className="me-1 inline-flex min-h-target shrink-0 items-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Logo onDark live />
          </ReaderLink>
          {/* Пункты шапки как у Smartup Web (план U2, шаг U2-5а; холст, метка Ш1): "Справка" текущий с чертой, "Что нового"
              от ноутбука (на телефоне выпуски в подвале). */}
          <nav aria-label={t('kbReader.nav')} data-reader-nav="" className="flex shrink-0 items-center gap-1">
            <ReaderLink href={publicHomePath(locale)} aria-current="true" className={READER_TAB}>
              {t('kbReader.brand')}
            </ReaderLink>
            <ReaderLink href={publicReleasesPath(locale)} className={`${READER_TAB} max-laptop:hidden`}>
              {t('releaseReader.title')}
            </ReaderLink>
          </nav>
          <SearchSlot className="order-last basis-full pb-2 tablet:order-none tablet:max-w-client-text tablet:flex-1 tablet:basis-0 tablet:px-2 tablet:pb-0 group-has-[[data-home-search]]/reader:hidden">{search}</SearchSlot>
          <div className="ms-auto flex shrink-0 items-center">
            <LanguageLinks locale={locale} names={names} label={languageLabel} className="max-tablet:hidden" />
            {/* Телефон: язык в меню шапки, а не отдельной полосой под ней. Раскрытие даёт браузер (details), Esc и нажатие вне закрывают. */}
            <ReaderMenu className="relative tablet:hidden" testId="reader-language-menu">
              <summary className="inline-flex min-h-target min-w-target cursor-pointer list-none items-center justify-center gap-1 rounded-control px-2 text-sm font-semibold uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <Globe className="size-5" aria-hidden />
                <span aria-hidden="true">{locale}</span>
                <span className="sr-only">{languageLabel}</span>
              </summary>
              <div className="absolute end-0 top-full z-popover rounded-control border border-border bg-popover p-1 text-popover-foreground shadow-card">
                <LanguageLinks locale={locale} names={names} label={languageLabel} vertical />
              </div>
            </ReaderMenu>
            <ThemeSwitch labels={{ label: t('common.theme.label'), light: t('common.theme.light'), dark: t('common.theme.dark'), system: t('common.theme.system'), appearance: t.raw('common.theme.appearance') }} />
            <AccountLink labels={{ signIn: t('kbReader.account.signIn'), cabinet: t('kbReader.account.cabinet'), workplace: t('kbReader.account.workplace') }} />
          </div>
        </header>
      </Suspense>
      <main id="main" className="mx-auto flex w-full max-w-client-text flex-1 flex-col gap-6 px-4 py-6 laptop:has-[[data-reader-wide]]:max-w-client">
        {children}
      </main>
      {/* Страница со своим блоком "Создать обращение" (поиск с вопросом, "не найдено", главная) помечает его data-own-ask:
          блок подвала тогда скрыт, блок на странице один (находка U-M12). */}
      <ReaderFooter
        locale={locale}
        policy={(await getPolicyVersion()) !== null}
        labels={{
          ask: { title: t('kbReader.ask.title'), button: t('kbReader.ask.button'), note: t('kbReader.ask.note') },
          label: t('kbReader.footer.label'),
          phoneLabel: t('kbReader.footer.phoneLabel'),
          phone: t('kbReader.footer.phone'),
          site: t('kbReader.footer.site'),
          privacy: t('common.legal.privacy'),
          releases: t('releaseReader.title'),
        }}
        {...(host.site ? { links: host.site.footerLinks } : {})}
      />
    </div>
    </SiteAddressProvider>
  );
}
