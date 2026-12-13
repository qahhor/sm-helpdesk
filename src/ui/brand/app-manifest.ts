import type { Locale } from '@/i18n/locales';
import colors from './app-colors.json';
import { APP_ICONS } from './tez-assets';

// Манифест установленного приложения рабочего места (план CMP1-2, решение 0351). Один на язык: область и стартовая
// страница внутри /{язык}/agent, открывается очередь "Мои" (ответ владельца 3). Значки из docs/brand/app-icons.

/** Цвета манифеста: полоса состояния цветом шапки, заставка цветом фона страницы (токены слоя 1 header и bg из
 * tokens.css). Манифест не читает CSS, поэтому значения лежат в app-colors.json; совпадение проверяет тест
 * tests/unit/staff-pwa.test.ts. */
export const APP_COLORS = colors as { theme: string; background: string };

export function staffAppManifest(locale: Locale, name: string) {
  return {
    id: `/${locale}/agent`,
    name,
    short_name: name,
    lang: locale,
    start_url: `/${locale}/agent/queues?queue=mine`,
    scope: `/${locale}/agent`,
    display: 'standalone',
    theme_color: APP_COLORS.theme,
    background_color: APP_COLORS.background,
    icons: APP_ICONS.filter((icon) => icon.size !== 180).flatMap((icon) =>
      (['any', 'maskable'] as const).map((purpose) => ({ src: `/brand/app-icons/${icon.file}`, sizes: `${icon.size}x${icon.size}`, type: 'image/png', purpose })),
    ),
  };
}
