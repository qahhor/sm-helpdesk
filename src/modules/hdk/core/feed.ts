import 'server-only';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { READER_TYPES } from '../pref';
import { kbPublished } from '../schema';
import { copyScope, type SpaceScope } from './discovery';

// Модуль hdk, слой core: записи ленты справки (веха K3; задача 0 даёт сигнатуру, поток Г пишет тело, задача Г2;
// KB-30, K-I10). В ленте только статьи с копией на языке ленты, видимые актору транзакции (в открытой зоне это
// посетитель), видов READER_TYPES. Описание из "Коротко". Сам XML строит чистая функция buildRss (src/modules/hdk/feed.ts).

/**
 * Запись ленты. Адрес строит urls.ts из number и slug; постоянный идентификатор записи (guid) строится из number и
 * locale и не меняется при смене заголовка.
 */
export type FeedItem = {
  number: number;
  slug: string;
  locale: Locale;
  title: string;
  summary: string;
  publishedOn: Date;
};

/**
 * Последние опубликованные статьи на языке ленты, новые первыми. Лента только открытой зоны: условие
 * audience = 'public' запрос называет сам (так он идёт по частичному индексу hdk_published_i6, решение 0230, п. 6);
 * политика hdk_published_public_select даёт посетителю то же, условие страхует от ошибки в политике. Запасного языка в
 * ленте нет: у ленты свой язык, копия на другом языке в неё не входит.
 */
/**
 * scope: общая справка без отдельных справок (решение 0347, п. 5); машинные переводы в ленту не входят, как в карту
 * сайта (план HDK2, Б18).
 */
export async function feedItemsTx(tx: Tx, locale: Locale, limit = 50, scope?: SpaceScope): Promise<FeedItem[]> {
  return tx
    .select({
      number: kbPublished.articleNumber,
      slug: kbPublished.slug,
      locale: kbPublished.locale,
      title: kbPublished.title,
      summary: kbPublished.summary,
      publishedOn: kbPublished.publishedOn,
    })
    .from(kbPublished)
    .where(and(eq(kbPublished.locale, locale), eq(kbPublished.audience, 'public'), eq(kbPublished.isMachine, false), inArray(kbPublished.type, [...READER_TYPES]), copyScope(scope)))
    .orderBy(desc(kbPublished.publishedOn), desc(kbPublished.articleNumber))
    .limit(Math.max(1, Math.min(limit, 200)));
}
