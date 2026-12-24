import { randomUUID } from 'node:crypto';
import { afterAll, expect, test, vi } from 'vitest';
import { withActor } from '@/db/with-actor';
import { rateKey } from '@/modules/hdc/api';
import { searchIdeaDocuments } from '@/modules/hdk/api/idea-search';
import { suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import * as search from '@/modules/hdk/core/search';
import { CLIENT_AUDIENCES } from '@/modules/hdk/pref';
import { createStubEmbedder, stubVector } from '@/modules/hdk/embeddings/stub';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { clientCtx } from '../integration/helpers/auth';
import { type Captured, captureQueries, seedBulkIdeas, seedBulkSolutions } from '../integration/helpers/bulk';
import { asActor, pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { logProfile, resetProfile, startProfile } from './srch1-profile';
import { suggestionCase } from './suggest-load';

afterAll(() => {
  vi.restoreAllMocks();
  resetProfile();
  setEmbedderForTests(null);
});

// Текст и параметры остаются внутри теста. Время узла включает дочерние узлы.
type Node = Record<string, unknown> & { Plans?: Node[] };
function nodes(node: Node, path = '0'): Record<string, unknown>[] {
  const loops = Number(node['Actual Loops']);
  const ms = Number(node['Actual Total Time']) * loops;
  const info = {
    path, node: node['Node Type'], cte: node['Subplan Name'] ?? node['CTE Name'],
    source: node['Index Name'] ?? node['Relation Name'], sort: node['Sort Method'],
    ms, loops, estimate: node['Plan Rows'], rows: node['Actual Rows'],
    filtered: node['Rows Removed by Filter'], rejected: node['Rows Removed by Join Filter'],
    similarity: String(node.Filter).includes('word_similarity') || undefined,
    hit: node['Shared Hit Blocks'], read: node['Shared Read Blocks'], temp: node['Temp Written Blocks'],
  };
  return [info, ...(node.Plans ?? []).flatMap((child, i) => nodes(child, path + '.' + i))];
}

test.skipIf(process.env.PERF_SUGGEST_PLANS !== '1')('SRCH1: гибридный запрос под RLS и параллельный учёт подсказок', async () => {
  await startProfile('Планы PostgreSQL, штатные квоты, векторы заглушки', false);
  setEmbedderForTests(createStubEmbedder());
  const f = await seedTwoOrgs();
  const a = await clientCtx(f.aUser);
  const b = await clientCtx(f.bUser);
  const admin = await clientCtx(f.aAdmin);
  await pools.root.query('delete from hdk_search_documents');
  if (process.env.PERF_HYBRID_ONLY === '1') await seedBulkIdeas(10_000, [a.actor.orgId, b.actor.orgId], stubVector);
  await seedBulkSolutions(1000, stubVector);
  // Контроль и соседи границ 10, 15 и 20 с. Используем реальные параметры каждого
  // вызова, в том числе его вектор, цепочку языков и исходный числовой суффикс.
  const cases: { slot: number; q: Captured }[] = [];
  // Включаем штатные диагностические столбцы рангов только для сверяемых запросов.
  const originalSearch = search.hybridSearchTx;
  const traced = vi.spyOn(search, 'hybridSearchTx').mockImplementation((tx, input) => originalSearch(tx, input, []));
  for (const slot of [1, 497, 747, 748, 749, 996]) {
    const { queries } = await captureQueries(() => suggestForClient(a, { ...suggestionCase(slot), sessionId: randomUUID() }));
    const q = queries.find(query => /from hdk_search_documents d, q/.test(query.text));
    if (!q) throw new Error('Не найден гибридный SQL');
    expect(q.text).toContain('as vector_rank');
    cases.push({ slot, q });
  }
  traced.mockRestore();
  // Отделяем стоимость подтверждения от обращения к индексу. Даём SQL один и тот
  // же видимый ключ с разной уверенностью, без независимого векторного сигнала.
  const refId = await asActor(pools.app, a.actor, async client => (await client.query(
    "select ref_id from hdk_search_documents where kind = 'article' and locale = 'ru' order by ref_id limit 1",
  )).rows[0].ref_id as string);
  for (const allWords of [false, true]) {
    const { queries, result } = await captureQueries(() => withActor(a.actor, tx => search.hybridSearchTx(tx, {
      text: suggestionCase(497).text, locales: ['ru', 'uz', 'en'], audiences: CLIENT_AUDIENCES,
      vector: null, clientSuggestion: true, words: [{ refId, locale: 'ru', part: 0, allWords }],
    }, [])));
    const q = queries.find(query => query.text.includes('as index_rank'));
    if (!q) throw new Error('Нет плана подтверждения индекса');
    await asActor(pools.app, a.actor, async client => {
      const explain = await client.query('explain (analyze, buffers, format json) ' + q.text, q.values);
      const plan = explain.rows[0]['QUERY PLAN'][0];
      const steps = nodes(plan.Plan);
      const docs = steps.find(n => n.cte === 'CTE docs');
      expect(docs?.rows).toBe(allWords ? 0 : 2700);
      logProfile({ slot: 497, allWords, hits: result.length, execution: plan['Execution Time'], nodes: steps });
    });
  }
  await asActor(pools.app, a.actor, async client => {
    await client.query("select set_config('hnsw.iterative_scan', 'relaxed_order', true)");
    const { rows } = await client.query(`select current_user as role, row_security_active('hdk_search_documents') as rls,
      count(*)::int as visible, count(distinct title_key)::int as titles
      from hdk_search_documents where kind = 'article' and part = 0`);
    logProfile(rows[0]);
    expect(rows[0]).toMatchObject({ role: 'hub_app', rls: true, visible: 2700 });
    for (const { slot, q } of cases) {
      // Сравниваем с прежним соединением на одних и тех же ключах, в том числе
      // при равных оценках. Новый набор при повторном создании получит другие UUID.
      const original = q.text.replace(
        /select array_agg\(row\(id, ref_id, locale::text\)\) as members, ([\s\S]+?) as sim\s+from titles group by t, qt[\s\S]+?as m\(id uuid, ref_id uuid, locale text\)/,
        'select t, qt, $1 as sim from (select distinct t, qt from titles) pairs) select id, ref_id, locale, sim from titles join scores using (t, qt)',
      );
      expect(original !== q.text).toBe(true);
      const outputs = [];
      for (const statement of [original, q.text]) {
        const explain = await client.query('explain (analyze, buffers, format json) ' + statement, q.values);
        const plan = explain.rows[0]['QUERY PLAN'][0];
        const steps = nodes(plan.Plan);
        expect(steps.some(node => node.cte === 'CTE trg' && Number(node.rows) > 0)).toBe(true);
        // CTE включают вложенные узлы. Например, чтение docs может входить во время fts.
        const ctes = steps.filter(step => String(step.cte).startsWith('CTE '))
          .map(({ path, cte, ms, rows, estimate, loops, hit, read, temp }) => ({ path, cte, ms, rows, estimate, loops, hit, read, temp }));
        logProfile({ slot, grouped: statement === q.text, planning: plan['Planning Time'], execution: plan['Execution Time'], ctes, nodes: steps });
        const { rows } = await client.query(statement + ' order by rrf desc, h.ref_id, h.locale', q.values);
        outputs.push(rows);
      }
      expect(outputs[0]!.length).toBeGreaterThan(0);
      expect(JSON.stringify(outputs[0]) === JSON.stringify(outputs[1])).toBe(true);
    }
  });

  if (process.env.PERF_SUGGEST_STORAGE === '1') {
    // Только на синтетике этого теста. При изменении параметра старые строки
    // остаются на месте. Сериализация создаёт новое значение с теми же числами.
    const reference = new Map<number, string>();
    const storage = await pools.root.query("select reloptions from pg_class where oid = 'public.hdk_search_documents'::regclass");
    expect(storage.rows[0].reloptions).toContain('toast_tuple_target=6500');
    try {
      for (const target of [2040, 6500, 6500, 2040]) {
        await pools.root.query('alter table hdk_search_documents set (toast_tuple_target = ' + target + ')');
        await pools.root.query("update hdk_search_documents set embedding = embedding::text::vector where kind = 'article' and embedding is not null");
        await pools.root.query('vacuum analyze hdk_search_documents');
        const { rows: [size] } = await pools.root.query(`select pg_relation_size('hdk_search_documents') as heap,
          pg_total_relation_size('hdk_search_documents') as total`);
        await asActor(pools.app, a.actor, async client => {
          await client.query("select set_config('hnsw.iterative_scan', 'relaxed_order', true)");
          for (const { slot, q } of cases) {
            const explain = await client.query('explain (analyze, buffers, format json) ' + q.text, q.values);
            const steps = nodes(explain.rows[0]['QUERY PLAN'][0].Plan);
            const times = [];
            for (let i = 0; i < 6; i++) {
              const start = performance.now();
              const { rows } = await client.query(q.text + ' order by rrf desc, h.ref_id, h.locale', q.values);
              times.push(performance.now() - start);
              if (!reference.has(slot)) reference.set(slot, JSON.stringify(rows));
              expect(reference.get(slot) === JSON.stringify(rows)).toBe(true);
            }
            logProfile({ target, slot, times, size, nodes: steps.filter(step => step.cte === 'CTE vec' || step.cte === 'CTE docs') });
          }
        });
      }
    } finally {
      await pools.root.query('alter table hdk_search_documents set (toast_tuple_target = 6500)');
    }
  }

  // Один положительный запрос. Счётчик каждой показанной статьи растёт один раз на сессию.
  const text = 'накладная печатается пустым листом';
  const shown = async () => Number((await pools.root.query('select sum(shown_count) as n from hdk_articles')).rows[0].n);
  const hits = async (code: string) => Number((await pools.root.query(
    'select hits from hdc_rate_limits where code = $1', [code])).rows[0]?.hits ?? 0);
  for (const other of [a, admin, b]) {
    const same = other === a;
    const sessions = [randomUUID()];
    if (!same) sessions.push(randomUUID());
    const before = await shown();
    const expected = new Map<string, number>();
    for (const { actor } of [a, other]) {
      for (const code of [rateKey('kb-suggest:user', actor.userId), rateKey('kb-suggest:org', actor.orgId)]) {
        expected.set(code, (expected.get(code) ?? await hits(code)) + 1);
      }
    }
    const input = { text, locale: 'ru', sessionId: sessions[0] };
    const [first, second] = await Promise.all([
      suggestForClient(a, input),
      same ? suggestForClient(other, input) : suggestForWidget(other, { ...input, sessionId: sessions[1] }),
    ]);
    expect(first.limited || second.limited).toBe(false);
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThanOrEqual(3);
    expect(second.items.map(i => i.number)).toEqual(first.items.map(i => i.number));
    for (const [code, count] of expected) expect(await hits(code)).toBe(count);
    expect(await shown()).toBe(before + first.items.length * sessions.length);
    const events = await pools.root.query(`select session_id, user_id, org_id, zone from hdk_deflection_events
      where session_id = any($1::uuid[]) order by zone`, [sessions]);
    expect(events.rows).toEqual(sessions.map((session_id, i) => {
      const { userId, orgId } = (i ? other : a).actor;
      return { session_id, user_id: userId, org_id: orgId, zone: i ? 'widget' : 'portal' };
    }));
  }

  if (process.env.PERF_HYBRID_ONLY !== '1') return;
  const textQuery = 'хотим выгрузку заказов в Excel по дате';
  const ideas = await captureQueries(() => searchIdeaDocuments(a.actor, { text: textQuery, locale: 'ru', limit: 10 }));
  const query = ideas.queries.find(item => item.text.includes('from hdk_search_documents d, q'));
  if (!query) throw new Error('Не найден SQL похожих идей');
  // Только в диагностике исключаем предикат маски, сохраняя исходные параметры, RLS и все три списка.
  const full = query.text.replace(/and case when char_length\(d\.title_key\)[\s\S]+?<= d\.title_trigrams end/, '');
  expect(full !== query.text && !full.includes('bit_count')).toBe(true);
  await asActor(pools.app, a.actor, async client => {
    await client.query("select set_config('hnsw.iterative_scan', 'relaxed_order', true)");
    const { rows: [counts] } = await client.query(`with lookup as materialized (
        select uz, qt, app.hdk_trgm_mask(qt) as mask, cardinality(show_trgm(qt)) as n
        from (values (false, lower($1::text)), (true, lower(app.hdk_search_text('uz', $1)))) v(uz, qt)
      )
      select row_security_active('hdk_search_documents') as rls, count(*)::int as total,
        count(*) filter (where case when char_length(d.title_key) >= char_length(v.qt)
          then v.n > 1000000 or 2 * bit_count(v.mask & ~d.title_mask) <= v.n
          else d.title_trigrams > 1000000 or 2 * bit_count(d.title_mask & ~v.mask) <= d.title_trigrams end)::int as candidates
      from hdk_search_documents d join lookup v on (d.locale = 'uz') = v.uz
      where d.kind = 'idea' and d.audience = 'clients' and d.part = 0`, [textQuery]);
    expect(counts).toMatchObject({ rls: true, total: 21300 });
    expect(counts.candidates).toBeLessThan(counts.total);
    const outputs = [];
    for (const statement of [full, query.text]) {
      const explain = await client.query('explain (analyze, buffers, format json) ' + statement, query.values);
      const plan = explain.rows[0]['QUERY PLAN'][0];
      const steps = nodes(plan.Plan);
      // Учитываем и отброшенные точной оценкой строки. Проверяем фактический вход
      // фильтра word_similarity, а не только расчёт числа кандидатов отдельным SQL.
      const scans = steps.filter(step => step.node === 'CTE Scan' && step.cte === 'idea_titles' && step.similarity);
      const compared = scans.reduce((sum, scan) => sum + (Number(scan.rows) + Number(scan.filtered ?? 0)) * Number(scan.loops), 0);
      const { rows } = await client.query(statement + ' order by rrf desc, h.ref_id, h.locale', query.values);
      outputs.push(rows);
      const ids = [...new Set(rows.map(row => row.ref_id))];
      expect(ids.slice(0, 10)).toEqual(ideas.result.map(hit => hit.ideaId));
      logProfile({ ideas: counts, filtered: statement === query.text, compared, hits: rows.length,
        distinctIdeas: ids.length, top: ids.slice(0, 10).length,
        planning: plan['Planning Time'], execution: plan['Execution Time'], nodes: steps });
      expect(scans).toHaveLength(1);
      expect(scans[0]!.loops).toBe(1);
      expect(compared).toBe(statement === full ? counts.total : counts.candidates);
    }
    expect(ideas.result.length).toBeGreaterThan(0);
    expect(JSON.stringify(outputs[0]) === JSON.stringify(outputs[1])).toBe(true);
  });
}, process.env.PERF_SUGGEST_STORAGE === '1' ? 300_000 : 180_000);
