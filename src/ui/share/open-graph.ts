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

/**
 * Хеш Next.js для имени файла картинки маршрута внутри группы ("(public)"): djb2 по 32 битам, как
 * next/dist/shared/lib/hash.js. Next.js дописывает его к opengraph-image, чтобы адреса групп не совпадали.
 */
function djb2(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) & 0xffffffff;
  return hash >>> 0;
}

/** Каталог маршрута картинки превью статьи в src/app: от него Next.js считает суффикс адреса. */
const ARTICLE_IMAGE_ROUTE = '/[locale]/(public)/kb/a/[ref]';

/**
 * Полный адрес картинки превью статьи (opengraph-image маршрута) для разметки TechArticle (план IMP2, решение 6): тот
 * же адрес, что Next.js ставит в og:image. Сверка с правилом Next.js: модульный тест tests/unit/imp2-kb.test.tsx.
 */
export function articleImageUrl(base: string, articlePath: string): string {
  const suffix = djb2(ARTICLE_IMAGE_ROUTE).toString(36).slice(0, 6);
  return `${base.replace(/\/+$/, '')}${articlePath}/opengraph-image-${suffix}`;
}
