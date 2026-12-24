import { cleanQuery, compileSearch, type SearchProfile } from './search';

export function listQuery(params: object): string {
  const raw = 'find' in params ? params.find : '';
  return typeof raw === 'string' ? cleanQuery(raw).slice(0,100) : '';
}

/** Сохраняет порядок списка, передаются только поля, доступные на экране. */
export function filterList<T>(rows: T[], query: string, fields: (item:T) => unknown[], profile: SearchProfile = 'text'): T[] {
  if (!query) return rows;
  const match = compileSearch(query,profile);
  return rows.filter((item) => match(fields(item).filter((v) => typeof v === 'string' || typeof v === 'number').join(' ')) !== null);
}

type Fields = Partial<Record<SearchProfile, (string | null | undefined)[]>>;

/** Слова могут относиться к разным колонкам. Исправления имени не применяются к кодам и адресам. */
export function filterFields<T>(rows: T[], query: string, fields: (row: T) => Fields): T[] {
  if (!query) return rows;
  const profiles = ['name', 'text', 'literal'] as const;
  const terms = cleanQuery(query).split(' ').map(term =>
    profiles.map(profile => ({ profile, match: compileSearch(term, profile) })));
  return rows.filter(row => {
    const values = fields(row);
    return terms.every(checks => checks.some(({ profile, match }) =>
      values[profile]?.some(value => value && match(value) !== null)));
  });
}

/** Позиции в textarea считаются по текущему значению, включая пустые строки. */
export function matchingLines(text: string, query: string) {
  if (!query.trim()) return [];
  const rank = compileSearch(query);
  let start = 0;
  return text.split('\n').flatMap((line, index) => {
    const hit = { number: index + 1, start, end: start + line.length };
    start = hit.end + 1;
    return rank(line) === null ? [] : [hit];
  });
}
