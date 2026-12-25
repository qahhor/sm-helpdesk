import type { ReactNode } from 'react';

// Подсветка найденного в выдаче (план HDK3, Е2): слова запроса выделены в заголовке и "Коротко". Поиск находит формы
// слова, поэтому сравнивается начало: у слова запроса отбрасывается окончание до двух знаков, но не короче четырёх.

const WORD = /[\p{L}\p{N}]+/gu;
const plain = (word: string) => word.toLocaleLowerCase('ru').replaceAll('ё', 'е');

export function markParts(text: string, query: string): { text: string; hit: boolean }[] {
  const stems = [...new Set((query.match(WORD) ?? []).map(plain).filter((word) => word.length >= 3).map((word) => word.slice(0, Math.max(4, word.length - 2))))];
  if (stems.length === 0) return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(WORD)) {
    if (!stems.some((stem) => plain(match[0]).startsWith(stem))) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index), hit: false });
    parts.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < text.length || parts.length === 0) parts.push({ text: text.slice(last), hit: false });
  return parts;
}

/** Текст с выделенными словами запроса. Разметка из текста не берётся: это узлы React. */
export function markWords(text: string, query: string): ReactNode {
  return markParts(text, query).map((part, index) => (part.hit ? <mark key={index} className="bg-selected text-inherit">{part.text}</mark> : part.text));
}
