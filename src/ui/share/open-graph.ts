import type { Metadata } from 'next';
import type { Locale } from '@/i18n/locales';

// Превью ссылки на страницу открытой справки в Telegram, WhatsApp и соцсетях (план KB1, решение 8): заголовок,
// "Коротко", адрес, язык, тип и дата изменения. Картинку даёт файл opengraph-image маршрута: images здесь не задаётся,
// иначе Next.js не подставит картинку файла (метаданные сегмента с openGraph.images сильнее файла), а twitter берёт
// картинку, заголовок и описание из openGraph сам. Полный адрес картинки строится от metadataBase (src/app/[locale]/layout.tsx).

/** Язык Open Graph для языка портала. */
export const OG_LOCALES: Record<Locale, string> = { ru: 'ru_RU', uz: 'uz_UZ', en: 'en_US' };

export type SharePreviewInput = {
  /** article: статья; website: главная и раздел. */
  type: 'article' | 'website';
  title: string;
  /** "Коротко" статьи или описание страницы. Пустое не выводится. */
  description?: string | null;
  /** Канонический адрес страницы, полный. */
  url: string;
  /** Язык показанной копии. */
  locale: Locale;
  /** Название справки на языке страницы (kbReader.meta.title). */
  siteName: string;
  /** Только статья: дата изменения опубликованной копии. */
  modifiedAt?: Date | null;
  /** Только статья: раздел. */
  section?: string | null;
};

export type SharePreview = { openGraph: NonNullable<Metadata['openGraph']>; twitter: NonNullable<Metadata['twitter']> };

export function sharePreview(input: SharePreviewInput): SharePreview {
  const description = input.description?.trim() || undefined;
  const article = input.type === 'article'
    ? { ...(input.modifiedAt ? { modifiedTime: input.modifiedAt.toISOString() } : {}), ...(input.section ? { section: input.section } : {}) }
    : {};
  return {
    openGraph: {
      type: input.type,
      title: input.title,
      ...(description ? { description } : {}),
      url: input.url,
      siteName: input.siteName,
      locale: OG_LOCALES[input.locale],
      ...article,
    },
    twitter: { card: 'summary_large_image', title: input.title, ...(description ? { description } : {}) },
  };
}
