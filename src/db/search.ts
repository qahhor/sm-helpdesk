import 'server-only';
import { and, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { cleanQuery, layoutVariants, nameCodes, type SearchProfile } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { foldText } from '@/lib/search-fold';
import { containsText } from './contains';

// Для свёртки нужны согласные в том же порядке. Берём только однозначные позиции
// с известным полным набором написаний. Выражение собирается из констант, максимум шесть групп.
const consonants: Record<string, string> = {
  b: 'bб', d: 'dд', f: 'fф', g: 'gгғğ', k: 'kqкқ', l: 'lл', m: 'mм',
  n: 'nн', p: 'pп', r: 'rр', t: 'tт', v: 'vв', z: 'zз',
};

function foldedMatch(field: AnyColumn | SQL, folded: string): SQL {
  const match = containsText(sql`app.srch_fold(${field})`, folded);
  const groups = Array.from(folded, ch => consonants[ch]).filter(Boolean).slice(0, 6);
  if (groups.length < 2) return match;
  const pattern = groups.map(chars => '[' + chars + ']').join('.*');
  return sql`case when ${field} ~* ${pattern} then ${match} else false end`;
}

// При d правках хотя бы один из d+1 фрагментов цел. Оставляем между ними по букве,
// чтобы перестановка соседей тоже затрагивала только один фрагмент.
function typoCandidate(field: AnyColumn | SQL, term: string): SQL {
  const edits = term.length < 8 ? 1 : 2;
  // Соседняя перестановка меняет до четырёх триграмм. Для «палн» и «план»
  // совпадает одна из пяти, с двумя перестановками у восьми букв иногда одна из девяти.
  // При подсчёте доли общих триграмм в объединении каждая правка может
  // убрать четыре старых и добавить четыре новых. Один общий фрагмент
  // даёт минимум 1 / total в лучшем отрезке слова. Расстояние уточняет app.srch_typo.
  const padded = '  ' + term + ' ';
  const total = new Set(Array.from({ length: term.length + 1 }, (_, i) => padded.slice(i, i + 3))).size;
  const changed = 4 * edits;
  const lowerBound = Math.max(1 / total, (total - changed) / (total + changed));
  const threshold = Math.min(0.24, Math.floor(lowerBound * 100) / 100);
  const similar = sql`word_similarity(${term}, ${field}) >= ${threshold}`;
  if (!/^[a-zа-яёўғқҳõğşç]+$/u.test(term)) return similar;
  const size = Math.floor((term.length - edits) / (edits + 1));
  const parts = Array.from({ length: edits + 1 }, (_, i) => term.slice(i * (size + 1), i * (size + 1) + size));
  return sql`case when ${field} ~* ${parts.join('|')} then ${similar} else false end`;
}

/** Только разрешённые вызывающим поля под RLS, до LIMIT. typoPrefix ограничивает только проверку опечаток. */
export function searchText(field: AnyColumn | SQL, query: string, profile: SearchProfile | 'long' | { typoPrefix: number } = 'text'): SQL {
  const raw = (term: string) => containsText(field, term);
  // Сначала точные реквизиты. Для смешанного ввода отсекаем заведомо лишние строки до свёртки.
  const terms = [...new Set(cleanQuery(query).toLowerCase().split(' '))]
    .sort((a, b) => Number(/\d/.test(b)) - Number(/\d/.test(a)));
  return and(...terms.map((term) => {
    if (profile === 'literal') return raw(term);
    const variants = [raw(term), ...layoutVariants(term).map(raw)];
    if (/^[\p{L}‘’ʻʼ`'´]+$/u.test(term)) {
      const folded = foldText(term);
      if (folded) variants.push(foldedMatch(field, folded));
      if (profile === 'name' && searchFeatures.soundex) {
        const codes = nameCodes(term);
        if (codes.length) variants.push(sql`app.srch_codes(${field}) && ${sql.param(codes)}::text[]`);
      }
      // Дорогую проверку запускаем только для похожих слов в коротком поле или индексируемом отрывке.
      if (profile !== 'long' && term.length >= 4 && term.length <= 64) {
        const part = typeof profile === 'object' ? sql`left(${field}, ${profile.typoPrefix})` : field;
        const candidate = typoCandidate(part, term);
        const check = typeof profile === 'object' ? candidate : and(sql`length(${field}) <= 512`, candidate);
        variants.push(sql`case when ${check} then app.srch_typo(${part}, ${term}) else false end`);
      }
    }
    return or(...variants)!;
  }))!;
}
