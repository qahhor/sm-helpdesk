import type { Locale } from '@/i18n/locales';
import { type ReaderArticleCard, staffKbArticlePath } from '@/modules/hdk/api/staff-reader';
import type { ReaderArticleItem } from '@/ui/reader/ArticleList';

/** Строки списка статей: у копии на другом языке стоит пометка, на каком языке она показана. */
export function articleItems(cards: readonly ReaderArticleCard[], locale: Locale, note: (locale: Locale) => string): ReaderArticleItem[] {
  return cards.map((card) => ({
    href: staffKbArticlePath(locale, card.number, card.slug),
    title: card.title,
    summary: card.summary,
    ...(card.locale !== locale ? { lang: card.locale, note: note(card.locale) } : {}),
  }));
}
