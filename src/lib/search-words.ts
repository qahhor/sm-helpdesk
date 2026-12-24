export const normalize = (text: string) => text.toLowerCase().replaceAll('ё', 'е').replace(/[‘’ʻʼ]/gu, "'");

// Поиск по словам без регулярного выражения из запроса. Сохраняем написание и регистр оригинала.
export function highlightParts(text: string, query: string) {
  const words = normalize(query).split(/\s+/u).filter(Boolean).sort((a, b) => b.length - a.length);
  const source = normalize(text);
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (let pos = 0; pos < source.length;) {
    const word = words.find((term) => source.startsWith(term, pos));
    if (!word) {
      pos++;
      continue;
    }
    if (pos > from) parts.push({ text: text.slice(from, pos), match: false });
    parts.push({ text: text.slice(pos, pos + word.length), match: true });
    from = pos + word.length;
    pos = from;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}
