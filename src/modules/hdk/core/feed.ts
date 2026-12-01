import 'server-only';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';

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

/** Последние опубликованные статьи на языке ленты, новые первыми. */
export async function feedItemsTx(tx: Tx, locale: Locale, limit = 50): Promise<FeedItem[]> {
  void [tx, locale, limit];
  throw new Error('не реализовано: feedItemsTx (веха K3, поток Г, задача Г2)');
}
