import type { Locale } from '@/i18n/locales';

// Правка текста опубликованного релиза (план HDK3, Г2; решение 0670): одна запись на одно поле, "было" и "стало".

export const RELEASE_FIX_REASON_MIN = 3;
export const RELEASE_FIX_REASON_MAX = 300;

export type ReleaseTextField =
  | { locale: Locale; field: 'title' | 'intro' }
  /** Пункт по месту в релизе, с 0 в порядке показа. */
  | { locale: Locale; field: 'item'; index: number };
export type ReleaseTextChange = ReleaseTextField & { from: string; to: string };
export type ReleaseTexts = { translations: Record<Locale, { title: string; intro: string }>; items: { texts: Record<Locale, string> }[] };

export const releaseTextOf = (texts: ReleaseTexts, at: ReleaseTextField): string =>
  at.field === 'item' ? (texts.items[at.index]?.texts[at.locale] ?? '') : texts.translations[at.locale][at.field];

/** Отличия правки от опубликованного текста. Пустые поля языка не правятся: перевод у релиза не добавляют. */
export function releaseTextChanges(before: ReleaseTexts, after: ReleaseTexts): ReleaseTextChange[] {
  const places: ReleaseTextField[] = (['ru', 'uz', 'en'] as const).flatMap((locale) => [
    { locale, field: 'title' as const },
    { locale, field: 'intro' as const },
    ...before.items.map((_, index) => ({ locale, field: 'item' as const, index })),
  ]);
  return places.flatMap((at) => {
    const [from, to] = [releaseTextOf(before, at), releaseTextOf(after, at).trim()];
    return from && from !== to ? [{ ...at, from, to }] : [];
  });
}
