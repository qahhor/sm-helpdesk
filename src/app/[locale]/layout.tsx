import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getEnv } from '@/env';
import { isLocale } from '@/i18n/locales';
import { StyleNonce } from '@/security/StyleNonce';
import { ErrorTextsProvider } from '@/ui/errors/ErrorScreen';
import { ThemeApply } from '@/ui/theme/ThemeApply';
import { ThemeScript } from '@/ui/theme/ThemeScript';
import { SearchProvider } from '@/ui/components/SearchField';
import '../globals.css';

// Корневая раскладка: язык берётся из первого отрезка адреса.
// Все страницы портала динамические: данные арендаторов не кешируются (ТЗ 9.4, правило 6).
export const dynamic = 'force-dynamic';

// Экранная клавиатура уменьшает раскладку, а не только видимую область (план EXT1-1, задача 3): поле ввода чата и формы
// у нижнего края не прячутся под клавиатурой Android. viewport-fit не задаётся: Safari сам держит страницу в безопасной
// зоне выреза, отступы под вырез нужны только нижней панели кабинета.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, interactiveWidget: 'resizes-content' };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common');
  // Основа относительных адресов метаданных: картинка превью ссылки (opengraph-image) получает полный адрес портала
  // (план KB1, решение 8).
  return { title: t('appName'), metadataBase: new URL(getEnv().HUB_URL) };
}

export default async function LocaleLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  // Одноразовый код запроса для политики CSP. Его ставит src/proxy.ts.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const t = await getTranslations('common.error');
  const s = await getTranslations('quickSearch');

  return (
    // Класс dark ставит скрипт темы до отрисовки, поэтому разметка сервера и браузера здесь различается.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body>
        <StyleNonce />
        {/* Страница "не найдено" собирается в браузере, где скрипт темы не выполняется (план M9, решение 23). */}
        <ThemeApply />
        {/* Тексты переводятся на сервере и приходят компонентам готовыми строками: библиотека сообщений
            и сами сообщения в браузер не отправляются. Клиентскому экрану, которому нужны переводы,
            поставщик сообщений подключается на его странице с нужной частью сообщений. */}
        {/* Строки экрана ошибки страницы (error.tsx): граница ошибок работает в браузере и берёт их из контекста. */}
        <ErrorTextsProvider value={{ title: t('title'), text: t('text'), retry: t('retry'), home: t('home'), homeHref: `/${locale}` }}>
          <SearchProvider labels={{
            label: s('label'), pick: s('pick'), close: s('close'), clear: s('clear'), sound: s('sound'),
            empty: s('empty'), loading: s('loading'), more: s('more'), count: s('count'), retry: s('retry'),
            limited: s('limited'), history: s('history'), lines: s('lines'), prev: s('prev'), next: s('next'),
          }}>
            {children}
          </SearchProvider>
        </ErrorTextsProvider>
      </body>
    </html>
  );
}
