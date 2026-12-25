import * as z from 'zod';

// Курсор списков базы знаний в адресе страницы (план HDK3, Ж3; HDK2 У15): время строки в микросекундах и её ключ, "1765950000000000.<ключ>".
// Ключ у списков разный: идентификатор строки либо номер статьи с языком. Чистая проверка, общая для страниц и слоя api:
// страница отбрасывает чужое значение, слой api отвечает на него отказом.

export type ListCursor = { micros: string; key: string };

const SHAPE = /^(\d{1,16})\.(\S{1,40})$/;
const KEYS = {
  uuid: (key: string) => z.uuid().safeParse(key).success,
  translation: (key: string) => /^\d{1,12}\.(ru|uz|en)$/.test(key),
};
export type CursorKind = keyof typeof KEYS;

export function parseListCursor(value: string, kind: CursorKind): ListCursor | null {
  const found = SHAPE.exec(value);
  return found && KEYS[kind](found[2]!) ? { micros: found[1]!, key: found[2]! } : null;
}

/** Курсор из адреса страницы: значение не по образцу не передаётся дальше. */
export const listCursorParam = (value: unknown, kind: CursorKind): string | undefined => (typeof value === 'string' && parseListCursor(value, kind) ? value : undefined);
