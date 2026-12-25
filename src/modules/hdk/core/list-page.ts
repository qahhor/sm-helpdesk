import 'server-only';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { HdkError } from '../error';
import { type CursorKind, type ListCursor, parseListCursor } from '../list-cursor';

// Модуль hdk, слой core: страницы списков по курсору (план HDK3, Ж3; HDK2 У15). Запрос берёт на строку больше страницы: лишняя
// строка значит, что есть следующая. Время передаётся в микросекундах: Date их теряет.

/** Время строки в микросекундах, текстом. */
export const microsOf = (column: SQLWrapper): SQL<string> => sql<string>`(extract(epoch from ${column}) * 1000000)::bigint::text`;
/** Время курсора для сравнения с колонкой. */
export const cursorTime = (cursor: ListCursor): SQL => sql`('epoch'::timestamptz + ${cursor.micros}::bigint * interval '1 microsecond')`;

export function cursorOrThrow(value: string | undefined, kind: CursorKind): ListCursor | undefined {
  if (value === undefined) return undefined;
  const cursor = parseListCursor(value, kind);
  if (!cursor) throw new HdkError('invalid_input');
  return cursor;
}

/** Первые limit строк и курсор следующей страницы (null: дальше строк нет). */
export function pageOf<T extends { micros: string }>(found: T[], limit: number, key: (row: T) => string): { rows: Omit<T, 'micros'>[]; next: string | null } {
  const shown = found.slice(0, limit);
  const last = shown.at(-1);
  return {
    rows: shown.map((row) => {
      const { micros, ...rest } = row;
      void micros;
      return rest;
    }),
    next: found.length > limit && last ? `${last.micros}.${key(last)}` : null,
  };
}
