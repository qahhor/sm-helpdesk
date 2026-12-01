import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { Logo } from '@/ui/brand/Logo';
import { buttonVariants } from '@/ui/components/button';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { AccountLink } from './AccountLink';
import { LanguageLinks } from './LanguageLinks';
import { ReaderLink } from './ReaderLink';
import { SearchSlot } from './SearchSlot';

/**
 * Оболочка открытой справки /{язык}/kb (веха K3, задача Б1; ТЗ 18.9, главная и статья; решения 12 и 14 плана K3).
 * Сначала телефон: шапка 52 px с логотипом и названием "Справка", входом и темой; выбор языка на телефоне строкой под
 * шапкой, от планшета в шапке. Сессию оболочка не читает и кук не ставит: имя вошедшего подставляет браузер
 * (AccountLink), язык меняют три ссылки (LanguageLinks), тему хранит браузер.
 *
 * search: место строки поиска в шапке (SearchSlot). K3 его не заполняет; K4 передаёт сюда свою строку из макета
 * kb/layout.tsx и оболочку не правит.
 */
export async function ReaderShell({ children, search }: { children: ReactNode; search?: ReactNode }) {
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const names = await localeNames();
  const languageLabel = t('kbReader.language.label');
  return (
    <div data-zone="client" data-reader="public" className="group/reader flex min-h-dvh flex-col bg-background text-base text-foreground">
      <a href="#main" className="sr-only z-50 rounded-control bg-card px-4 py-3 font-semibold text-link focus:not-sr-only focus:fixed focus:start-2 focus:top-2">
        {t('common.skipToContent')}
      </a>
      <header className="flex min-h-header shrink-0 flex-wrap items-center gap-x-2 bg-header px-4 text-header-foreground">
        <ReaderLink href={`/${locale}/kb`} className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Logo onDark />
          <span className="truncate text-lg font-semibold">{t('kbReader.brand')}</span>
        </ReaderLink>
        <SearchSlot className="order-last basis-full pb-2 tablet:order-none tablet:flex-1 tablet:basis-0 tablet:px-2 tablet:pb-0">{search}</SearchSlot>
        <div className="ms-auto flex shrink-0 items-center">
          <LanguageLinks locale={locale} names={names} label={languageLabel} className="max-tablet:hidden" />
          <ThemeSwitch labels={{ label: t('common.theme.label'), light: t('common.theme.light'), dark: t('common.theme.dark'), system: t('common.theme.system') }} />
          <AccountLink labels={{ signIn: t('kbReader.account.signIn'), cabinet: t('kbReader.account.cabinet'), workplace: t('kbReader.account.workplace') }} />
        </div>
      </header>
      <div className="flex justify-end border-b border-border bg-card px-2 tablet:hidden">
        <LanguageLinks locale={locale} names={names} label={languageLabel} />
      </div>
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
        {children}
      </main>
      {/* Страница со своим блоком "Создать обращение" (поиск с вопросом, "не найдено") помечает его data-own-ask: подвал
          тогда скрыт, блок на странице один (находка U-M12). */}
      <footer
        className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-6 group-has-[[data-own-ask]]/reader:hidden"
        data-testid="reader-ask"
      >
        <p className="font-semibold">{t('kbReader.ask.title')}</p>
        <a href={`/${locale}/tickets/new`} className={buttonVariants({ variant: 'secondary' })}>
          {t('kbReader.ask.button')}
        </a>
      </footer>
    </div>
  );
}
