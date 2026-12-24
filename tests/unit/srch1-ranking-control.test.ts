import { expect, test } from 'vitest';
import type { Locale } from '@/i18n/locales';
import type { SearchHit } from '@/modules/hdk/core/search';
import { rankHits } from '@/modules/hdk/ranking';
import { scoreRelevance, type RelevanceCase } from '../eval/relevance';

// Отложенный контроль только сортировки. Синтетические пары с обратными местами
// в списках слов и векторов. Данные из парных прогонов и учебной оценки не участвуют.
const chains = { ru: ['ru', 'uz', 'en'], uz: ['uz', 'ru', 'en'], en: ['en', 'ru', 'uz'] } as const;
type Pair = [query: string, locale: Locale, first: [Locale, string], second: [Locale, string], expected: 1 | 2];
const pairs: Pair[] = [
  ['QR PDF', 'ru', ['en', 'QR PDF'], ['ru', 'QR PDF'], 2],
  ['CSV UTF8', 'uz', ['ru', 'CSV UTF8'], ['uz', 'CSV UTF8'], 2],
  ['API XML', 'en', ['uz', 'API XML'], ['ru', 'API XML'], 2],
  ['HTTPS TLS', 'en', ['en', 'HTTPS TLS'], ['ru', 'HTTPS TLS'], 1],
  ['Ошибка 0042', 'ru', ['ru', 'Ошибка 42'], ['ru', 'Ошибка 0042'], 2],
  ['Terminal 0081', 'uz', ['uz', 'Terminal 0081'], ['uz', 'Terminal 0082'], 1],
  ['Balance 0051', 'en', ['en', 'Balance 0050'], ['en', 'Balance 0051'], 2],
];

function candidate(number: number, locale: Locale, title: string, query: string): SearchHit {
  return { articleId: String(number), number, locale, title, type: 'solution', audience: 'clients', moduleId: null,
    part: number, blockIds: [], heading: null, slug: 'sample-' + number,
    rrf: 1 / (60 + number) + 1 / (60 + 3 - number), distance: 0.3, lists: 2, allWords: title === query };
}

// В этом наборе нет модулей, сигнатур и нескольких переводов одной статьи.
// На тех же кандидатах воспроизводим исходное правило для этой ветки.
function previous(hits: readonly SearchHit[]) {
  return hits.filter(h => h.lists >= 2 || h.allWords || (h.distance !== null && h.distance <= 0.25))
    .sort((a, b) => b.rrf - a.rrf || a.number - b.number).slice(0, 3);
}

const ref = (hit: { articleId: string; locale: Locale; part?: number }) => ({
  ref: hit.articleId, locale: hit.locale, part: hit.part ?? null,
});

test('отложенные пары на одних кандидатах: качество первого ответа и тройки по языкам', () => {
  const before: RelevanceCase[] = [];
  const after: RelevanceCase[] = [];
  for (const [query, locale, a, b, expected] of pairs) {
    const one = candidate(1, ...a, query);
    const two = candidate(2, ...b, query);
    const answer = { ref: String(expected), locale: expected === 1 ? a[0] : b[0], part: expected };
    const opts = { exact: null, moduleId: null, locales: chains[locale], queryText: query };
    // Порядок создания статей не даёт преимущества ни одной из сторон.
    for (const number of [1, 2]) {
      const hits = [{ ...one, number }, { ...two, number: 3 - number }];
      const result = rankHits(hits, opts);
      expect(rankHits([...hits].reverse(), opts)).toEqual(result);
      expect(result.map(h => h.score)).toEqual([one.rrf, two.rrf]);
      expect(result[0]?.articleId, query).toBe(answer.ref);
      const label = { query, locale, context: 'corpus-' + number, preferred: answer, acceptable: [answer], noSolution: false };
      before.push({ ...label, shown: previous(hits).map(ref) });
      after.push({ ...label, shown: result.map(ref) });
    }
  }
  for (const locale of ['ru', 'uz', 'en'] as const) {
    const query = 'E-0022';
    const weak = { ...candidate(1, locale, 'E-0023', query), rrf: 1 / 61, lists: 1, distance: null };
    const shown = rankHits([weak], { exact: null, moduleId: null, locales: chains[locale], queryText: query });
    const label = { query, locale, context: 'client', preferred: null, acceptable: [], noSolution: true };
    before.push({ ...label, shown: previous([weak]).map(ref) });
    after.push({ ...label, shown: shown.map(ref) });
  }
  const baseline = scoreRelevance(before).unique;
  const candidateScores = scoreRelevance(after).unique;
  for (const language of ['all', 'ru', 'uz', 'en'] as const) {
    const prev = baseline[language];
    const next = candidateScores[language];
    console.info('SRCH1, отложенная синтетика', language, { before: prev, after: next });
    expect(next.hit1).toBeGreaterThan(prev.hit1!);
    expect(next.mrr3).toBeGreaterThan(prev.mrr3!);
    expect(next.hit3).toBe(prev.hit3);
    expect(next.falseShow).toBe(0);
  }
});
