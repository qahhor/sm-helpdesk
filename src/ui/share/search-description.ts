import type { Locale } from '@/i18n/locales';
import { toLegacyUzLatin } from '@/lib/uz-latin';

// Описание страницы для выдачи поисковиков (meta description) открытой справки. Узбекский (план IMP2, IMP2-в; вариант
// А вопроса 1, решение 0328): справка написана новой записью латиницы (решение 0295), а клиенты ищут в Google и Яндексе
// старой ("bo'lim", "sozlash"). Описание узбекской страницы получает вариант старой записью тем же преобразованием, что
// поиск портала (toLegacyUzLatin), если запись меняет текст. Видимый текст страницы, Open Graph и Twitter прежние.

/** Наибольшая длина описания с вариантом: обе части обрезаются по слову, вариант старой записью не теряется. */
export const SEARCH_DESCRIPTION_MAX = 320;
const SEPARATOR = ' | ';

/** Текст не длиннее max знаков, обрезан по границе слова, с многоточием. */
export function cutByWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return (space > 0 ? head.slice(0, space) : head).replace(/[\s.,;:!?]+$/, '') + '…';
}

/** meta description страницы: у узбекской вариант старой записью через " | ", если он отличается. */
export function searchDescription(locale: Locale, text: string): string {
  const value = text.replace(/\s+/g, ' ').trim();
  if (locale !== 'uz') return value;
  const legacy = toLegacyUzLatin(value);
  if (legacy === value) return value;
  const full = value + SEPARATOR + legacy;
  if (full.length <= SEARCH_DESCRIPTION_MAX) return full;
  const half = Math.floor((SEARCH_DESCRIPTION_MAX - SEPARATOR.length) / 2);
  return cutByWord(value, half) + SEPARATOR + cutByWord(legacy, half);
}

/** meta description раздела (план IMP2, решение 10): описание раздела, если оно есть, иначе шаблон. */
export function sectionMetaDescription(locale: Locale, description: string | null | undefined, fallback: string): string {
  return searchDescription(locale, description?.trim() ? description : fallback);
}
