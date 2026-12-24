import { afterAll, expect, test } from 'vitest';
import { stubVector } from '@/modules/hdk/embeddings/stub';
import { TRIGRAM_MIN_SIMILARITY } from '@/modules/hdk/pref';
import { seedBulkSolutions } from '../integration/helpers/bulk';
import { asActor, pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { quantiles } from './srch1-metrics';
import { logProfile, resetProfile, startProfile } from './srch1-profile';
import { QUERIES, suggestionCase } from './suggest-load';

afterAll(resetProfile);

// Временная копия только видимых пар. Измеряем влияние маски отдельно от RLS,
// чтения основной таблицы и построения индекса при публикации.
test.skipIf(process.env.PERF_SUGGEST_PLANS !== '1')('SRCH1: отсев по отсутствующим триграммам сохраняет все пары и оценки', async () => {
  await startProfile('Триграммы, временная копия видимых заголовков', false);
  const f = await seedTwoOrgs();
  await pools.root.query('delete from hdk_search_documents');
  await seedBulkSolutions(1000, stubVector);
  const titles = await asActor(pools.app, f.aUser.actor, async client => (await client.query(
    "select locale, title_key as t from hdk_search_documents where kind='article' and part=0")).rows);
  expect(titles).toHaveLength(2700);
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    for (const unique of [false, true]) {
      const built = performance.now();
      await client.query(`create temp table pairs on commit drop as
        select t, locale, cardinality(show_trgm(t)) as n, app.hdk_trgm_mask(t) as bits
          from (select case when $2 then t || ' ' || locale else t end as t, locale
            from jsonb_to_recordset($1) as docs(t text, locale text)) d`, [JSON.stringify(titles), unique]);
      const buildMs = performance.now() - built;
      await client.query('analyze pairs');
      const baseline: number[] = [];
      const filtered: number[] = [];
      let total = 0;
      let remaining = 0;
      let matches = 0;
      const inputs = [...QUERIES.map((_, i) => suggestionCase(i).text), 'Ҳисобот бўлими', 'ўзгартириш', 'invoice',
        'касса', 'накладная накладная накладная', '!!!', 'при работе не сохраняется документ по заказу зараз повторите попытку',
        '', 'А', 'АКТ СВЕРКИ', 'ҲИСОБОТ', 'o‘zgartirish', 'a a a', 'А'.repeat(500), '1', '1 2 3'];
      for (const [i, text] of inputs.entries()) {
        const scores = [];
        for (const filter of [!!(i % 2), !(i % 2)]) {
          const query = `with lookup as materialized (
              select uz, qt, app.hdk_trgm_mask(qt) as mask, cardinality(show_trgm(qt)) as m
                from (values (false, lower($1::text)), (true, lower(app.hdk_search_text('uz', $1)))) x(uz, qt)
            ), pairs_to_check as materialized (
              select distinct t, qt, char_length(t) >= char_length(qt) as longer
                from pairs join lookup on (locale='uz')=uz
                ${filter ? `where case when char_length(t) >= char_length(qt)
                  then 2 * bit_count(mask & ~bits) <= m else 2 * bit_count(bits & ~mask) <= n end` : ''}
            ), scored as materialized (
              select t, qt, case when longer then word_similarity(qt,t) else word_similarity(t,qt) end as sim
                from pairs_to_check
            )
            select (select count(*) from scored)::int as checked,
              coalesce(jsonb_agg(jsonb_build_array(t,qt,sim) order by t,qt) filter (where sim >= $2), '[]') as hits
              from scored`;
          const start = performance.now();
          const { rows: [result] } = await client.query(query, [text, TRIGRAM_MIN_SIMILARITY]);
          (filter ? filtered : baseline).push(performance.now() - start);
          if (filter) remaining += result.checked;
          else total += result.checked;
          scores.push(JSON.stringify(result.hits));
          if (filter) matches += result.hits.length;
        }
        expect(scores[0] === scores[1]).toBe(true);
      }
      expect(matches).toBeGreaterThan(0);
      expect(remaining).toBeLessThan(total);
      logProfile({ unique, buildMs, total, remaining, matches, baseline: quantiles(baseline), filtered: quantiles(filtered) });
      await client.query('drop table pg_temp.pairs');
    }
  } finally {
    await client.query('rollback');
    client.release();
  }
}, 120_000);
