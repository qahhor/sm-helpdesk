import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { LOCALES } from './src/i18n/locales';
import { staticHeaderRules } from './src/security/csp';

// Кеш компонентов (cacheComponents, partialPrefetching) намеренно не включён:
// ТЗ 9.4, правило 6. Причины записаны в docs/decisions/0002-cache-and-image-optimizer-off.md.
const nextConfig: NextConfig = {
  output: 'standalone',
  // Картинки превью открытой справки (план KB1, решение 8) читают шрифт, логотип и токены с диска при запросе:
  // без явного включения трассировка сборки может не положить их в образ standalone.
  outputFileTracingIncludes: {
    '/*/kb/**': [
      './docs/brand/fonts/Montserrat/Montserrat_600SemiBold.ttf',
      './docs/brand/fonts/Montserrat/Montserrat_700Bold.ttf',
      './docs/brand/logo/smartup-logo-dark-bg.png',
      './src/ui/tokens.css',
    ],
  },
  poweredByHeader: false,
  htmlLimitedBots: /.*/,
  images: { unoptimized: true },
  // Заголовки безопасности для каждого ответа: страницы, /api, файлы. Страницы виджета /{язык}/embed получают
  // статическую политику без frame-ancestors (план M6, задача 3). Политику CSP с одноразовым кодом ставит src/proxy.ts.
  headers: async () => staticHeaderRules(LOCALES),
  rewrites: async () => ({
    beforeFiles: [{ source: `/:locale(${LOCALES.join('|')})/kb/a/:ref.md`, destination: '/:locale/kb/a/:ref/markdown' }],
    afterFiles: [], fallback: [],
  }),
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

export default withNextIntl(nextConfig);
