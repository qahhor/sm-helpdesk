import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { expect, test } from 'vitest';
import type { Tx } from '@/db/client';
import { hybridSearchTx, type SearchHit } from '@/modules/hdk/core/search';
import { compareSuggestions } from '../perf/suggest-load';
import { attemptKey, checkAttempts, checkWordParts, traceCandidates } from '../perf/suggest-pairs';

const hit: SearchHit = {
  articleId: 'a', number: 1, title: 'Пример (97)', slug: 'секрет', locale: 'ru', audience: 'clients',
  moduleId: null, type: 'solution', lists: 2, distance: null, allWords: false, rrf: 0.03,
  part: 1, heading: null, blockIds: [],
};
const second = { ...hit, articleId: 'b', number: 2 };
const third = { ...hit, articleId: 'c', number: 3 };
const compare = (a: SearchHit[], b: SearchHit[]) => compareSuggestions(['ru', 'uz'], a, b, []);

test('часть из индекса подтверждается от исходного списка до SQL, без подстановки нуля', () => {
  const word = { refId: 'a', locale: 'ru', allWords: false } as const;
  const sources = [{ wordRank: 1, wordPart: 1, trigramRank: null, vectorRank: null, vectorPart: null }];
  const valid = [{ ...word, part: 1 }];
  const ids = new Set(['a_ru_1']);
  expect(() => checkWordParts(valid, ids, [hit], sources)).not.toThrow();
  expect(() => checkWordParts([word], ids, [hit], sources)).toThrow();
  expect(() => checkWordParts(valid, new Set(), [hit], sources)).toThrow();
  expect(() => checkWordParts(valid, ids, [hit], [{ ...sources[0]!, wordPart: 0 }])).toThrow();
  const indexed = { ...sources[0]!, indexPart: 1, indexRank: 1 };
  expect(() => checkWordParts(valid, ids, [hit], [indexed])).not.toThrow();
  expect(() => checkWordParts(valid, ids, [hit], [{ ...indexed, wordPart: null, wordRank: null }])).not.toThrow();
  expect(() => checkWordParts(valid, ids, [hit], [{ ...indexed, wordPart: 0 }])).toThrow();
  expect(() => checkWordParts(valid, ids, [hit], [{ ...indexed, wordRank: 2 }])).toThrow();
});

test('равное число пустых ответов не скрывает два встречных пропуска', () => {
  const a = compare([hit], []);
  const b = compare([], [hit]);
  expect([a.sqlEmpty + b.sqlEmpty, a.tsEmpty + b.tsEmpty]).toEqual([1, 1]);
  expect([a.sqlOnly + b.sqlOnly, a.tsOnly + b.tsOnly]).toEqual([1, 1]);
  expect(a.sameTop + b.sameTop).toBe(0);
});

test('первые три различают набор, порядок, язык, часть и отсутствие номера части', () => {
  expect(compare([hit], [hit])).toMatchObject({ sameTop: 1 });
  expect(compare([hit], [second])).toMatchObject({ idMismatch: 1, sameTop: 0 });
  expect(compare([hit], [{ ...hit, locale: 'uz' }])).toMatchObject({ localeMismatch: 1, sameTop: 0 });
  expect(compare([hit], [{ ...hit, part: 0 }])).toMatchObject({ partMismatch: 1, sameTop: 0 });
  expect(compare([hit, second, third], [hit, second, { ...third, rrf: 0.05 }]))
    .toMatchObject({ orderMismatch: 1, idMismatch: 0, sameTop: 0 });
  const unknown = { ...hit, part: undefined } as unknown as SearchHit;
  expect(compare([unknown], [unknown])).toMatchObject({ missingParts: 1, sameTop: 0 });
});

test('завершения в обратном порядке не подменяют попытки, пропуск и дубликат запрещены', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => attemptKey(i));
  expect(checkAttempts([...rows].reverse())).toEqual(rows);
  expect(() => checkAttempts(rows.slice(1))).toThrow();
  expect(() => checkAttempts([...rows.slice(1), rows[1]!])).toThrow();
  expect(() => checkAttempts([...rows.slice(1), { ...rows[0]!, slot: 3 }])).toThrow();
  expect(() => attemptKey(-1)).toThrow();
  expect(() => attemptKey(1000)).toThrow();
});

test('только диагностика читает места и части из исходных списков', async () => {
  const queries: string[] = [];
  const tx = { execute: async (sql: SQL) => {
    queries.push(new PgDialect().sqlToQuery(sql).sql);
    return { rows: [] };
  } } as unknown as Tx;
  const query = { text: 'Проверка', locales: ['ru'], audiences: ['clients'], vector: null } as const;
  await hybridSearchTx(tx, query);
  await hybridSearchTx(tx, query, []);
  expect(queries[0]).not.toContain('as word_rank');
  expect(queries[1]).toContain('fts.r::int as word_rank');
  expect(queries[1]).toContain('vec.part as vector_part');
});

test('отдельные части вектора и слов и отбор перевода сохраняются без текста и слага', () => {
  const hits = [{ ...hit, distance: 0.1 }, { ...hit, locale: 'uz' as const, rrf: 0.01 }];
  const trace = traceCandidates(['ru', 'uz'], hits, [
    { wordRank: 1, wordPart: 1, trigramRank: null, vectorRank: 3, vectorPart: 2 },
    { wordRank: 2, wordPart: 1, trigramRank: 2, vectorRank: null, vectorPart: null },
  ]);
  expect(trace.candidates).toMatchObject([
    { example: 97, wordPart: 1, vectorPart: 2, reason: 'shown' },
    { example: 97, reason: 'translation' },
  ]);
  expect(trace.top).toMatchObject([{ example: 97, articleId: 'a', part: 1 }]);
  expect(JSON.stringify(trace)).not.toMatch(/Пример|секрет/);
  expect(() => traceCandidates(['ru'], [hit], [])).toThrow();
});
