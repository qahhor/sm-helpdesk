import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, test } from 'vitest';
import type { Tx } from '@/db/client';
import { hybridIdeaSearchTx, hybridSearchTx } from '@/modules/hdk/core/search';

// Проверяем запрос на границе драйвера. Повторное сведение заголовков при проходе всех
// строк под RLS занимало большую часть времени поиска и решений, и идей.
test.each(['статья', 'идея'])('%s: триграммы используют сохранённый заголовок нулевой части', async kind => {
  const queries: string[] = [];
  const tx = { execute: async (sql: SQL) => {
    queries.push(new PgDialect().sqlToQuery(sql).sql);
    return { rows: [] };
  } } as unknown as Tx;
  const query = { text: 'Ҳисобот бўлими', locales: ['uz', 'ru'], vector: null } as const;
  if (kind === 'идея') await hybridIdeaSearchTx(tx, query);
  else await hybridSearchTx(tx, { ...query, audiences: ['clients'] });
  const sql = queries.at(-1)!;
  expect(sql).toContain('d.title_key');
  expect(sql).not.toMatch(/hdk_search_text\([^)]*d\.title/);
  expect(sql).toMatch(/where d\.part = 0/);
  expect(sql).toMatch(/order by sim desc, id\s+limit/i);
  expect(sql).toMatch(/order by rank desc, id\s+limit/i);
  // Миграция 0200 исключает несколько частей идеи. Сортировка всех совпадений
  // ради выбора части нужна только статьям, до отсечения первых 20 мест.
  expect(/distinct on \(ref_id, locale\)/i.test(sql)).toBe(kind === 'статья');
  // Одна оценка для равных пар, затем возвращаем все идентификаторы до LIMIT.
  if (kind === 'статья') {
    expect(sql).toMatch(/array_agg\(row\(id, ref_id, locale::text\)\)[\s\S]+group by t, qt/i);
    expect(sql).toMatch(/unnest\(scores\.members\)[\s\S]+order by sim desc, id\s+limit/i);
    expect(sql).not.toMatch(/titles join scores/i);
  }
});

test.each(['статья', 'идея'])('%s: только автоматическая выдача SQL исключает заведомо слабые пары до точной оценки', async kind => {
  const queries: string[] = [];
  const tx = { execute: async (statement: SQL) => {
    queries.push(new PgDialect().sqlToQuery(statement).sql);
    return { rows: [] };
  } } as unknown as Tx;
  const query = { text: 'Печать накладных', locales: ['ru', 'uz'], audiences: ['clients'], vector: null } as const;
  const search = kind === 'идея' ? hybridIdeaSearchTx : hybridSearchTx;
  await search(tx, query);
  await search(tx, { ...query, manual: true });
  await search(tx, { ...query, words: [] });
  const [automatic, ...others] = queries;
  expect(automatic).toContain('bit_count');
  expect(automatic).toContain('word_similarity');
  expect(automatic).toMatch(/d\.title_mask/);
  expect(automatic).toMatch(/d\.title_trigrams/);
  if (kind === 'идея') {
    expect(automatic).toMatch(/with idea_titles as materialized \([\s\S]+bit_count[\s\S]+word_similarity[\s\S]+as sim from idea_titles/i);
  }
  for (const other of others) expect(other).not.toMatch(/title_mask|title_trigrams|bit_count|idea_titles/);
});

test('смысловой список сортирует по уже вычисленному расстоянию', async () => {
  const queries: string[] = [];
  const tx = { execute: async (sql: SQL) => {
    queries.push(new PgDialect().sqlToQuery(sql).sql);
    return { rows: [] };
  } } as unknown as Tx;
  await hybridIdeaSearchTx(tx, { text: 'Печать накладных', locales: ['ru', 'en', 'uz'], vector: [1, 2] });
  const query = queries.at(-1)!;
  expect(query.match(/embedding <=>/g)).toHaveLength(1);
  expect(query).toMatch(/order by dist\s+limit/i);
});
