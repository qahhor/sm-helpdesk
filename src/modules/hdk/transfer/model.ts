import { isAllowedHref } from '../doc-rules';
import type { SolutionDoc } from '../doc-schema';

export type TransferLocale = 'ru' | 'uz' | 'en';

export type TransferImageAsset = {
  bytes: Uint8Array;
  mediaType: string;
  filename: string;
};

export type TransferExportArticle = {
  number: number;
  title: string;
  locale: TransferLocale;
  productVersion: string | null;
  publishedOn: string;
  summary: string;
  doc: SolutionDoc;
  url: string;
  sections: string[];
};

/** The exporter must assemble this model solely from material visible to its requestor. */
export type TransferExportDocument = {
  title: string;
  locale: TransferLocale;
  scope: 'article' | 'section';
  articles: TransferExportArticle[];
  images: Record<string, TransferImageAsset>;
  articleLinks: Record<string, string>;
};

export const transferLanguageTags: Record<TransferLocale, string> = { ru: 'ru-RU', uz: 'uz-Latn-UZ', en: 'en-US' };

export const transferLabels = {
  ru: { contents: 'Оглавление', version: 'Версия продукта', date: 'Обновлено', language: 'Язык' },
  uz: { contents: 'Mundarija', version: 'Mahsulot versiyasi', date: 'Yangilangan sana', language: 'Til' },
  en: { contents: 'Contents', version: 'Product version', date: 'Updated', language: 'Language' },
};

export const imageExtensions = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
} as const;

export function transferImageExtension(mediaType: string): string | undefined {
  return Object.hasOwn(imageExtensions, mediaType) ? imageExtensions[mediaType as keyof typeof imageExtensions] : undefined;
}

/** A vetted model can include canonical portal addresses using HTTP on local installations. */
export function isTransferHref(href: string): boolean {
  if (isAllowedHref(href)) return true;
  if (href.length > 2000 || !href.startsWith('http://') || /[\s\\\u0000-\u001f\u007f]/.test(href)) return false;
  const url = URL.parse(href);
  return Boolean(url?.hostname && !url.username && !url.password);
}
