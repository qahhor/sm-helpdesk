import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { Logo } from '@/ui/brand/Logo';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';

/**
 * Оболочка страниц без входа: вход клиента и сотрудника, принятие приглашения, одноразовые ссылки.
 * Сначала телефон: одна колонка, крупные поля, одно главное действие на экране (ТЗ 8.1, UX-C-01).
 * Вид по холсту (план U2, шаг U2-5д; решение 0386): страницы входа на тёмном фоне цвета шапки, живой логотип 34 px по
 * центру над карточкой, карточка с крупной тенью. Без градиента (решение 0229). Текстовые страницы (wide: политика,
 * "не найдено") остаются на светлом фоне с прежней шапкой: их читают, а не заполняют.
 */
export async function AuthShell({
  children,
  footer,
  wide = false,
}: {
  children: ReactNode;
  /** Строка внизу страницы, например ссылка на политику обработки данных. */
  footer?: ReactNode;
  /** Широкая колонка для текста, который читают, а не заполняют. */
  wide?: boolean;
}) {
  const t = await getTranslations('common');
  return (
    <div data-zone="client" className={`flex min-h-dvh flex-col text-base text-foreground ${wide ? 'bg-background' : 'bg-header'}`}>
      <a
        href="#main"
        className="sr-only z-skip-link rounded-control bg-card px-4 py-3 font-semibold text-link focus:not-sr-only focus:fixed focus:start-2 focus:top-2"
      >
        {t('skipToContent')}
      </a>
      <header className="flex h-header shrink-0 items-center gap-2 bg-header px-4 text-header-foreground">
        {wide && <Logo onDark live withProductName />}
        <div className="ms-auto flex items-center">
          <LanguageSwitcher locale={(await getLocale()) as Locale} names={await localeNames()} label={t('language.label')} />
          <ThemeSwitch
            labels={{
              label: t('theme.label'),
              light: t('theme.light'),
              dark: t('theme.dark'),
              system: t('theme.system'),
              appearance: t.raw('theme.appearance'),
            }}
          />
        </div>
      </header>
      {wide ? (
        <main id="main" className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-8">
          {children}
        </main>
      ) : (
        <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col items-stretch gap-5 px-4 pb-8 pt-2 has-[[data-client-login]]:justify-center has-[[data-client-login]]:gap-6">
          <Logo onDark live className="live-logo-lg self-center" />
          <div data-auth-card-area="" className="flex flex-col gap-4 *:rounded-card *:bg-card *:shadow-auth">
            {children}
          </div>
        </main>
      )}
      {footer && (
        <footer className={`mx-auto w-full max-w-md px-4 pb-6 text-center text-sm ${wide ? 'text-secondary-foreground' : 'text-header-foreground *:text-header-foreground'}`}>{footer}</footer>
      )}
    </div>
  );
}
