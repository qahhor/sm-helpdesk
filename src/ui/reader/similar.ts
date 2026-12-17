import type { Locale } from '@/i18n/locales';

// "Похожие статьи" страницы статьи (макет ТЗ 18.9; проход исправлений K3 и K4, находка U-M8): выдача поиска по
// заголовку статьи от имени читателя (посетитель на открытой странице, клиент в кабинете). Текста статьи и новых данных
// в модель нет. План HDK2, М13: вектор берётся из индекса статьи, на показ ни TEI, ни Typesense.

/** Сколько похожих статей показывает страница. */
export const SIMILAR_MAX = 3;

type Card = { number: number; slug: string; title: string; summary: string; locale: Locale };

/**
 * Выдача без самой статьи и без статей, которые страница уже показывает ("Ещё в разделе"), не больше SIMILAR_MAX.
 * Сбой поиска: блока нет, страница статьи открывается.
 */
export async function similarTo(search: Promise<{ articles: readonly Card[] }>, shown: readonly number[]): Promise<Card[]> {
  try {
    return (await search).articles.filter((card) => !shown.includes(card.number)).slice(0, SIMILAR_MAX);
  } catch {
    return [];
  }
}
