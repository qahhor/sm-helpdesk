import { expect, test } from 'vitest';
import { searchFeatures } from '@/lib/search-features';
import { readBatch } from '@/modules/hdc/search/batch';
import type { ScopedKey, SearchReader, SearchSpec } from '@/modules/hdc/search/types';

const scope = {} as ScopedKey;
const spec: SearchSpec = { collection: 'tickets', q: 'rfccf', queryBy: ['title'], perPage: 250 };
const hit = (id: string) => ({ id, textMatch: 1, tokensMatched: 1 });

test('часть из другой раскладки не занимает второе место перевода перед ограничением списка', async () => {
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, queries) {
      return { kind: 'ids', results: queries.map(({ q }) => {
        const ids = q === spec.q ? ['A_ru_1'] : ['A_ru_2', 'A_uz', 'B_ru_1'];
        return { found: ids.length, hits: ids.map(hit) };
      }) };
    },
  };
  const query = { ...spec, collection: 'solutions', groupBy: 'article_id,locale', perPage: 3 } as const;
  expect(await readBatch(reader, scope, [query], 1000)).toEqual({ kind: 'ids', results: [{
    found: 3, hits: [hit('A_ru_1'), { ...hit('A_uz'), layout: true }, { ...hit('B_ru_1'), layout: true }],
  }] });
});

const byWord: SearchReader = {
  name: 'stub',
  async searchIds(_, queries) {
    return { kind: 'ids', results: queries.map(({ q }) => {
      // Исключение несуществующего слова в Typesense даёт все документы.
      const ids = q.startsWith('-') ? ['other', 'target'] : q === 'ғўза' ? ['target'] : [];
      return { found: ids.length, hits: ids.map(hit) };
    }) };
  },
};

test('клавиша ғ не превращает прямой и обратный поиск в исключение', async () => {
  const result = await readBatch(byWord, scope, ['-opf', 'ғўза'].map(q => ({ ...spec, q })), 1000);
  expect(result).toEqual({ kind: 'ids', results: [
    { found: 1, hits: [{ ...hit('target'), layout: true }] },
    { found: 1, hits: [hit('target')] },
  ] });
});

test('в ФИО исключение убирается только на месте клавиши ғ, соседние реквизиты сохраняются', async () => {
  const queries: string[] = [];
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, specs) {
      queries.push(...specs.map(item => item.q));
      return { kind: 'ids', results: specs.map(() => ({ found: 0, hits: [] })) };
    },
  };
  const terms = ['  rfvjk  -opf\t-42  IT-OPS', 'камол ғўза -42 IT-OPS', 'ғўза -42', 'rfvjk -42', 'ғўза -fkf,f'];
  await readBatch(reader, scope, terms.map(q => ({ ...spec, q })), 1000);
  expect(queries).toEqual([
    'rfvjk ғўза -42 IT-OPS', 'камол ғўза -42 IT-OPS', 'камол ғўза -42 IT-OPS', 'rfvjk ғўза -42 IT-OPS',
    'ғўза -42', 'rfvjk -42', 'камол -42', 'ғўза ғалаба',
  ]);
});

test('обратная раскладка сохраняет узбекскую букву қ в соседнем слове при исправлении ғ', async () => {
  const queries: string[] = [];
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, specs) {
      queries.push(...specs.map(item => item.q));
      return { kind: 'ids', results: specs.map(() => ({ found: 0, hits: [] })) };
    },
  };
  await readBatch(reader, scope, [{ ...spec, q: 'sjlbh ғани -42' }], 1000);
  expect(queries).toEqual(['sjlbh ғани -42', 'ыодир ғани -42', 'қодир ғани -42']);
});

test('смешанное ФИО сохраняет кандидата при конкурирующей полной смене раскладки', async () => {
  const labels = ['Камол ғани', 'rfvjk ғани'];
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, specs) {
      return { kind: 'ids', results: specs.map(({ q }) => {
        const hits = labels.filter(label => label.toLowerCase() === q.toLowerCase()).map(hit);
        return { found: hits.length, hits };
      }) };
    },
  };
  const terms = ['Камол -fyb', 'rfvjk ғани', 'Камол ғани'];
  const result = await readBatch(reader, scope, terms.map(q => ({ ...spec, q })), 1000);
  if (result.kind !== 'ids') throw Error(result.reason);
  for (const { hits } of result.results) {
    expect(hits.map(row => row.id).sort()).toEqual([...labels].sort());
  }
  expect(result.results[0]?.hits[0]).toEqual({ ...hit('Камол ғани'), layout: true });
  expect(result.results[2]?.hits[0]).toEqual(hit('Камол ғани'));
});

test.each(['people', 'orgs'] as const)('%s / исправленное имя учитывает регистр через запрошенную свёртку', async collection => {
  const sent: SearchSpec[] = [];
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, specs) {
      sent.push(...specs);
      return { kind: 'ids', results: specs.map(({ q, queryBy }) => {
        const label = queryBy.includes('name_fold') ? 'kamol gani' : 'Камол ғани';
        const hits = q === label ? [hit('target')] : [];
        return { found: hits.length, hits };
      }) };
    },
  };
  const raw = { ...spec, collection, q: 'rfvjk ғани', queryBy: collection === 'orgs' ? ['name', 'inn'] : ['name'] };
  const folded = { ...raw, q: 'rfvjk gani', queryBy: ['name_fold'] };
  const result = await readBatch(reader, scope, [raw, folded], 1000);
  expect(sent.map(item => item.q)).toContain('камол ғани');
  expect(result).toEqual({ kind: 'ids', results: [
    { found: 0, hits: [] },
    { found: 1, hits: [{ ...hit('target'), layout: true }] },
  ] });
  sent.length = 0;
  await readBatch(reader, scope, [raw], 1000);
  expect(sent.some(item => item.queryBy.includes('name_fold'))).toBe(false);
  sent.length = 0;
  const withCode = { ...folded, q: 'rfvjk gani 42' };
  await readBatch(reader, scope, [{ ...raw, q: 'rfvjk ғани -42' }, withCode], 1000);
  expect(sent.filter(item => item.queryBy.includes('name_fold'))).toEqual([withCode]);
});

test('технические поля, коды, отрицательные числа и выключенная раскладка не меняются', async () => {
  const queries: SearchSpec[] = [];
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, specs) {
      queries.push(...specs);
      return { kind: 'ids', results: specs.map(() => ({ found: 0, hits: [] })) };
    },
  };
  const direct = [
    ...['-007', 'IT-OPS', 'UZ-014', '-abc@example.org'].map(q => ({ ...spec, q })),
    ...['name_fold', 'name_codes'].map(field => ({ ...spec, q: '-opf', queryBy: [field] })),
  ];
  await readBatch(reader, scope, direct, 1000);
  const { keyboard } = searchFeatures;
  try {
    searchFeatures.keyboard = false;
    await readBatch(reader, scope, [{ ...spec, q: '-opf' }], 1000);
  } finally {
    searchFeatures.keyboard = keyboard;
  }
  expect(queries).toEqual([...direct, { ...spec, q: '-opf' }]);
});

test('прямой вариант побеждает дубль, достаём результат 251, раскладка отмечена отдельно', async () => {
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(key, queries) {
      expect(key).toBe(scope);
      return { kind: 'ids', results: queries.map(({ q, page }) =>
        q === 'rfccf' ? { found: 251, hits: page === 2 ? [hit('251')] : Array.from({ length: 250 }, (_, i) => hit(String(i + 1))) }
          : { found: 2, hits: [hit('1'), hit('other')] }) };
    },
  };
  const result = await readBatch(reader, scope, [spec], 1000);
  if (result.kind !== 'ids') throw Error(result.reason);
  const {hits, found} = result.results[0]!;
  expect(found).toBe(252);
  expect(hits[0]).toEqual(hit('1'));
  expect(hits.slice(-2)).toEqual([hit('251'), { ...hit('other'), layout: true }]);
});

test('2001 совпадение, у вызывающего остаётся признак неполной выдачи', async () => {
  let calls = 0;
  const reader: SearchReader = {
    name: 'stub',
    async searchIds(_, queries) {
      calls++;
      return { kind:'ids', results:queries.map(({page = 1}) => ({
        found: 2001, hits: Array.from({length: 250}, (_, i) => hit(String((page - 1) * 250 + i))),
      })) };
    },
  };
  const result = await readBatch(reader, scope, [{ ...spec, q: '007' }], 1000);
  if (result.kind !== 'ids') throw Error(result.reason);
  expect(calls).toBe(8);
  expect(result.results[0]?.hits).toHaveLength(2000);
  expect(result.results[0]?.found).toBe(2001);
  expect(await readBatch(reader, scope, [spec], 0)).toEqual({ kind:'fallback', reason:'timeout' });
  expect(calls).toBe(8);
});
