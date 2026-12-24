import { sql } from 'drizzle-orm';
import { afterAll, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { localeChain } from '@/modules/hdk/api/suggest';
import { stubVector } from '@/modules/hdk/embeddings/stub';
import { CLIENT_AUDIENCES, SEARCH_LIST_LIMIT, TRIGRAM_MIN_SIMILARITY } from '@/modules/hdk/pref';
import { clientCtx } from '../integration/helpers/auth';
import { seedBulkSolutions } from '../integration/helpers/bulk';
import { pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { quantiles } from './srch1-metrics';
import { logProfile, repeats, resetProfile, startProfile } from './srch1-profile';
import { QUERIES, suggestionCase } from './suggest-load';

// Изолируем только триграммный список обычной подсказки. Из EXPLAIN наружу уходит
// длительность выполнения, сам план содержит текст и остаётся в процессе.
const modes = ['inline', 'materialized', 'distinct'] as const;
type Mode = typeof modes[number];
afterAll(resetProfile);

function trigramQuery(unique: boolean, i: number, mode: Mode) {
  const { locale, text } = suggestionCase(i);
  // В синтетике переводы повторяют заголовок. Добавка языка даёт второй контроль,
  // где все заголовки различны. Строки индекса не меняем.
  const title = unique ? sql`d.title_key || ' ' || d.locale` : sql`d.title_key`;
  const score = sql`greatest(0, case when char_length(t) >= char_length(qt) then word_similarity(qt, t) else word_similarity(t, qt) end)`;
  const scored = mode === 'distinct'
    ? sql`scores as materialized (select t, qt, ${score} as sim from (select distinct t, qt from titles) keys),
          scored as (select id, sim from titles join scores using (t, qt))`
    : sql`scored as ${mode === 'materialized' ? sql`materialized` : sql``} (select id, ${score} as sim from titles)`;
  return sql`with q as materialized (select lower(app.hdk_search_text('uz', ${text})) as uz_text),
    docs as materialized (
      select d.search_document_id as id, d.part, d.locale, ${title} as t
        from hdk_search_documents d
       where d.kind = 'article' and d.audience = any(${sql.param(CLIENT_AUDIENCES)}::text[]) and d.locale = any(${sql.param(localeChain(locale))}::text[])
    ),
    titles as (
      select id, t, case when d.locale = 'uz' then q.uz_text else lower(${text}::text) end as qt
        from docs d, q
       where d.part = 0
    ),
    ${scored}
    select id, sim from scored where sim >= ${TRIGRAM_MIN_SIMILARITY} order by sim desc, id limit ${SEARCH_LIST_LIMIT}`;
}

test.skipIf(process.env.PERF_SUGGEST_PLANS !== '1')('SRCH1: одинаковая выдача при разных планах сравнения заголовков', async () => {
  await startProfile('EXPLAIN, только триграммная ветвь SQL', false);
  const f = await seedTwoOrgs();
  const { actor } = await clientCtx(f.aUser);
  await pools.root.query('delete from hdk_search_documents');
  await seedBulkSolutions(1000, stubVector);
  const counts = await withActor(actor, tx => tx.execute(sql`
    select count(*)::int as visible, count(distinct title_key)::int as titles,
           count(distinct (title_key || ' ' || locale))::int as varied
      from hdk_search_documents where kind = 'article' and part = 0`));
  expect(counts.rows[0]).toMatchObject({ visible: 2700, varied: 2700 });
  logProfile(counts.rows[0]!);
  for (const unique of [false, true]) {
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const ms: Record<Mode, number[]> = { inline: [], materialized: [], distinct: [] };
      for (let i = 0; i < QUERIES.length; i++) {
        const control = await withActor(actor, tx => tx.execute(trigramQuery(unique, i, 'inline')));
        for (let j = 0; j < modes.length; j++) {
          const mode = modes[(i + j + repeat) % modes.length]!;
          const q = trigramQuery(unique, i, mode);
          const elapsed = await withActor(actor, async tx => {
            const plan = await tx.execute<{ 'QUERY PLAN': { 'Execution Time': number }[] }>(
              sql`explain (analyze, timing off, format json) ${q}`);
            const actual = await tx.execute(q);
            expect(JSON.stringify(actual.rows) === JSON.stringify(control.rows)).toBe(true);
            return plan.rows[0]!['QUERY PLAN'][0]!['Execution Time'];
          });
          ms[mode].push(elapsed);
        }
      }
      for (const mode of modes) logProfile({ unique, repeat, mode, ...quantiles(ms[mode]) });
    }
  }
});
