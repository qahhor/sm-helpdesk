import 'server-only';
import { searchText } from '@/db/search';
import { type SQL, sql } from 'drizzle-orm';
import type { Locale } from '@/i18n/locales';

export type TaskSearch = { q?: string; locale?: Locale };

// Ищем по видимому заголовку задачи до LIMIT. У блока нет номера статьи.
// Подстановки заголовка, языка и номера - только статические выражения запроса.
export function taskMatch({ q, locale }: TaskSearch, title: SQL, language: SQL, number: SQL | null = sql`a.number`): SQL {
  const lang = locale ? sql`${language} = ${locale}` : sql`true`;
  if (!q) return lang;
  const ref = /^(#|№)?\s*(\d{1,12})$/.exec(q);
  const contains = searchText(title, q);
  if (!ref) return sql`(${lang} and ${contains})`;
  const exact = number ? sql`${number} = ${ref[2]}::bigint` : sql`false`;
  return ref[1] ? sql`(${lang} and ${exact})` : sql`(${lang} and (${exact} or (${contains})))`;
}
