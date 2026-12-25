import { randomUUID } from 'node:crypto';
import { QUERIES, suggestionCase } from './suggest-load';
import { profileSuggestionPairs } from './suggest-pairs';
import { afterAll, expect, test } from 'vitest';
import { loadTicketPage } from '@/app/[locale]/(agent)/agent/tickets/[number]/loader';
import { RATE_RULES } from '../helpers/rate-rules';
import { listComments } from '@/modules/hdi/api/comments';
import { ideaPage, listIdeas } from '@/modules/hdi/api/board';
import { similarIdeas } from '@/modules/hdi/api/similar';
import { getKnowledgeMetrics } from '@/modules/hdk/api/metrics';
import { suggestForClient } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { listTags } from '@/modules/hdr/api';
import { defaultQueueSort, getMetrics, getMetricsBreakdown, getTicket, listQueue, listTickets, QUEUE_KEYS, queueSidebar } from '@/modules/hdt/api';
import { clientTextSearch } from '@/modules/hdt/core/text-search';
import { listAssignableStaff, searchOrganizations } from '@/modules/hdu/api';
import { clientCtx, staffCtx } from '../integration/helpers/auth';
import { asActor, pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { seedPilot, TICKETS } from './pilot-seed';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { createTypesenseReader } from '@/modules/hdc/search/typesense';
import { setSearchForTests } from '@/modules/hdc/testing';
import { checkConditions, type ConditionResult } from './srch1-conditions';
import { passes, pilotOwnNumbers, type Threshold } from './srch1-metrics';
import { indexProfile, logProfile, profileCalls, profileReader, profileSuggestLoad, repeats, resetProfile, startProfile, withIndex } from './srch1-profile';

// Замер перед пилотом (план M9-prep, задача 4, решения 7 и 8): миллион обращений в 1000 организаций, 95% закрыты;
// 10 тысяч идей и 500 тысяч голосов; 1000 решений. Время функций, которые вызывают страницы, целиком (запросы и код)
// под ролью hub_app с актором из сессии, то есть с политиками RLS. 40 вызовов после прогрева по одному и 40 вызовов
// восемью одновременными вызывающими; p50, p95 и p99. Подсказка 50 запросов в секунду 20 секунд (FR-SOL-14). Пороги:
// аудит 23.11.2026, раздел 4.3 (страница клиента 300 мс, страница сотрудника 400 мс, запрос очереди 50 мс),
// страница показателей за 90 дней 2 секунды (решение 7). Запросов к базе на страницу до 25. Не входит в CI:
// pnpm exec vitest run --project perf tests/perf/pilot-p95.test.ts --silent=false.

// PERF_SRCH1_ONLY=1 оставляет сценарии поиска и карточки на полном наборе.
// PERF_HYBRID_ONLY=1 служит для диагностики идей и подсказок на 100 тыс. обращений.
// PERF_REPEATS=2 повторяет каждый сценарий на той же базе без выбора лучшего повтора.
const hybridOnly = process.env.PERF_HYBRID_ONLY === '1';
const full = !hybridOnly && process.env.PERF_SRCH1_ONLY !== '1';
const skipThroughput = process.env.PERF_SKIP_THROUGHPUT === '1';
const skipped = 'Диагностика без нагрузки 50 запросов/с (PERF_SKIP_THROUGHPUT=1). Приёмка не проведена.';
const failures: string[] = [];
const conditions: ConditionResult[] = [];
let build: string;
const rules = RATE_RULES as unknown as Record<string, { limit: number }>;
const savedLimits = Object.fromEntries(Object.entries(rules).map(([key, rule]) => [key, rule.limit]));

afterAll(() => {
  for (const [key, limit] of Object.entries(savedLimits)) rules[key]!.limit = limit;
  setEmbedderForTests(null);
  try {
    if (!full && !hybridOnly && repeats === 2) {
      const result = checkConditions(conditions);
      logProfile({ name: '44 условия SRCH1', build, ...result });
      if (withIndex && !skipThroughput) expect(result.ok).toBe(true);
    }
  } finally {
    resetProfile();
  }
});

/**
 * Цель p95 по одному вызову и сигнал тревоги аудита (раздел 4.3), с которым сравнивается p95 восьми одновременных
 * вызывающих. Где сигнала тревоги в аудите и ТЗ нет (показатели, похожие идеи), восемь одновременных только пишутся.
 */
const CLIENT: Threshold = { limit: 300, alarm: 600 };
const STAFF: Threshold = { limit: 400, alarm: 800 };
const QUEUE: Threshold = { limit: 50, alarm: 200 };
const METRICS: Threshold = { limit: 2000 };
// Похожие идеи ищутся тем же гибридным запросом, что подсказка, пока клиент печатает: порог FR-SOL-14.
const SIMILAR: Threshold = { limit: 500 };

async function measure(name: string, threshold: Threshold, fn: (index: number) => Promise<unknown>, condition?: [string, number]) {
  for (let i = 0; i < 3; i++) await fn(i);
  const { single, parallel } = await profileCalls(fn);
  const pass = passes(single, parallel, threshold) && single.queries > 0 && parallel.queries > 0;
  const key = condition && { code: condition[0], repeat: condition[1], build };
  if (key) conditions.push({ ...key, single, parallel, pass });
  logProfile({ name, ...key, ...threshold, single, parallel, pass });
  if (!pass) failures.push(name);
  return single.p95;
}

type Contexts = Awaited<ReturnType<typeof clientCtx>>[];

async function measureSuggestion(name: string, contexts: Contexts, indexed: Threshold['indexed'], repeat: number) {
  const call = (i: number) => suggestForClient(contexts[i % contexts.length]!, {
    ...suggestionCase(i), sessionId: randomUUID(),
  });
  for (const q of QUERIES) await suggestForClient(contexts[0]!, { text: q, sessionId: randomUUID(), locale: 'ru' });
  const [pair, code] = indexed === 'fallback' ? ['F03', 'L03'] : indexed ? ['T05', 'L02'] : ['P11', 'L01'];
  await measure(name, { limit: 500, indexed }, call, [pair, repeat]);
  if (skipThroughput) return;

  // FR-SOL-14. Открытый поток отдельно от одиночного вызова и восьми одновременных.
  const load = await profileSuggestLoad(call, 50, indexed);
  conditions.push({ code, repeat, build, load, pass: load.pass });
  logProfile({ name: name + ', 50 в секунду', code, repeat, build, ...load });
  if (!load.pass) failures.push(name + ', 50 в секунду');
}

const clientQuery = 'нагрузочное обращение 42';

/** Вне замера. Сверяем с распределением seedPilot и строками, доступными тому же актору под RLS. */
async function checkClientMatches(client: Awaited<ReturnType<typeof clientCtx>>) {
  const visible = pilotOwnNumbers(TICKETS).filter(g => g % 10 !== 0 || g % 3 === 0);
  const matches = visible.filter(g => String(g).includes('42'));
  const prefixes = matches.filter(g => String(g).startsWith('42'));
  expect([visible.length, matches.length, prefixes.length]).toEqual([934, 41, 11]);
  const { rows } = await asActor(pools.app, client.actor, c => c.query<{ g: number; ticket_id: string; number: string }>(
    `select g, t.ticket_id, t.number from unnest($2::int[]) g
       join hdt_tickets t on t.title = 'Нагрузочное обращение ' || g where t.org_id = $1`,
    [client.actor.orgId, matches],
  ));
  const expected = new Set(rows.map(row => Number(row.number)));
  expect(rows.length).toBe(matches.length);
  expect(new Set(rows.map(row => row.g)).size).toBe(matches.length);
  expect(expected.size).toBe(matches.length);
  const indexed = await clientTextSearch(client.actor, clientQuery);
  expect(indexed?.ids.length).toBe(1);
  expect(indexed?.ids[0] === rows.find(row => row.g === 42)?.ticket_id).toBe(true);
  const seen = new Set<number>();
  let cursor: string | null = null;
  do {
    const page = await listTickets(client, { q: clientQuery, cursor: cursor ?? undefined });
    expect(page.searchBasic || page.searchLimited || page.searchTooShort).toBeFalsy();
    expect(page.items.length).toBeGreaterThan(0);
    for (const row of page.items) {
      expect(expected.has(row.number)).toBe(true);
      expect(seen.has(row.number)).toBe(false);
      seen.add(row.number);
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  expect(seen.size).toBe(expected.size);
  console.log('Полнота списка клиента', { visible: visible.length, exact: indexed?.ids.length, prefixes: prefixes.length, substrings: seen.size });
}

test('пилот: p95 страниц и запросов на синтетическом наборе', async (ctx) => {
  if (skipThroughput) console.warn(skipped);
  build = await startProfile(hybridOnly ? 'диагностика гибридного поиска' : full ? 'пилот' : 'поиск на полном наборе');
  const f = await seedTwoOrgs();
  for (const rule of Object.values(rules)) rule.limit = 1_000_000_000;
  setEmbedderForTests(createStubEmbedder());
  const { page, idea, summary } = await seedPilot(f, hybridOnly);
  console.log('Набор с векторами заглушки, лимиты нагрузки сняты', summary);

  const client = await clientCtx(f.aUser);
  const l1 = staffCtx(f.l1);
  const care = staffCtx(f.care);
  const contexts = await Promise.all([f.aUser, f.aAdmin, f.bUser, f.bAdmin].map(m => clientCtx(m)));
  const clientSearch = () => listTickets(client, { q: clientQuery });
  const queueSearch = () => listQueue(l1, { queue: 'all', sort: 'updated', q: 'обращение 4242', page: 1 });
  const similar = () => similarIdeas(client, { text: 'хотим выгрузку заказов в Excel по дате', locale: 'ru' });
  const orgs = () => searchOrganizations(l1, { query: 'организация 42' });

  const baselines: { client: number; queue: number }[] = [];
  for (let repeat = 1; repeat <= repeats; repeat++) {
    const pg = 'PostgreSQL #' + repeat + ', ';
    if (!hybridOnly) {
      await measure(pg + 'клиент, список обращений', CLIENT, () => listTickets(client, {}), ['P01', repeat]);
      const clientP95 = await measure(pg + 'клиент, поиск по тексту', CLIENT, clientSearch, ['P02', repeat]);
      if (full) {
        await measure(pg + 'клиент, страница обращения (30 сообщений)', CLIENT, () => getTicket(client, String(page.number)));
        for (const tab of ['popular', 'new', 'in_work', 'released'] as const)
          await measure(pg + 'доска идей, вкладка ' + tab, CLIENT, () => listIdeas(client, { tab, locale: 'ru' }));
        await measure(pg + 'страница идеи с комментариями', CLIENT, async () => {
          await ideaPage(client, { number: Number(idea.number), locale: 'uz' });
          await listComments(client.actor, { number: Number(idea.number) });
        });
      }
      await measure(pg + 'доска идей, поиск', CLIENT, () => listIdeas(client, { tab: 'popular', locale: 'ru', q: 'выгрузка' }), ['P03', repeat]);

      await measure(pg + 'боковая панель очередей', QUEUE, () => queueSidebar(l1), ['P04', repeat]);
      if (full) for (const queue of QUEUE_KEYS)
        await measure(pg + 'очередь ' + queue, QUEUE, () => listQueue(l1, { queue, sort: defaultQueueSort(queue), page: 1 }));
      const queueP95 = await measure(pg + 'очередь all, поиск по тексту', QUEUE, queueSearch, ['P05', repeat]);
      baselines.push({ client: clientP95, queue: queueP95 });
      await measure(pg + 'очередь all, поиск по цифрам', QUEUE, () => listQueue(l1, { queue: 'all', sort: 'updated', q: '4242', page: 1 }), ['P06', repeat]);
      if (full) await measure(pg + 'страница очередей целиком', STAFF, () =>
        Promise.all([listQueue(l1, { queue: 'new', sort: 'sla', page: 1 }), queueSidebar(l1), listTags(l1), listAssignableStaff(l1)]),
      );
      await measure(pg + 'сотрудник, страница обращения', STAFF, () => loadTicketPage(l1, String(page.number), {}, 'ru'), ['P07', repeat]);
      await measure(pg + 'список организаций', STAFF, () => searchOrganizations(l1, {}), ['P08', repeat]);
      await measure(pg + 'поиск организаций', STAFF, orgs, ['P09', repeat]);

      if (full) await measure(pg + 'страница показателей за 90 дней', METRICS, async () => {
        const view = await getMetrics(care, { period: '90' });
        await getKnowledgeMetrics(care, { from: view.period.from, to: view.period.to });
        await Promise.all([
          getMetricsBreakdown(care, { period: '90', by: 'org', pages: 1, locale: 'ru' }),
          getMetricsBreakdown(care, { period: '90', by: 'module', pages: 1, locale: 'ru' }),
        ]);
      });
    }
    await measure(pg + 'похожие идеи', SIMILAR, similar, ['P10', repeat]);
    await measureSuggestion(pg + 'подсказка', contexts, false, repeat);
  }

  if (withIndex) {
    const live = await indexProfile(hybridOnly ? ['ideas', 'solutions'] : undefined);
    for (let repeat = 1; repeat <= repeats; repeat++) {
      live.startRepeat();
      const ts = 'Typesense #' + repeat + ', ';
      if (!hybridOnly) {
        await measure(ts + 'очередь all, поиск по тексту', { ...QUEUE, indexed: true }, queueSearch, ['T01', repeat]);
        await measure(ts + 'клиент, поиск по тексту', { ...CLIENT, indexed: true }, clientSearch, ['T02', repeat]);
        await measure(ts + 'поиск организаций', { ...STAFF, indexed: true }, orgs, ['T03', repeat]);
      }
      await measure(ts + 'похожие идеи', { limit: 150, indexed: true }, similar, ['T04', repeat]);
      await measureSuggestion(ts + 'подсказка', contexts, true, repeat);

      // Пять сбоев открывают выключатель. Сравниваем с тем же повтором SQL на этой же базе.
      const breaker = createBreaker();
      const offline = 'http://127.0.0.1:9';
      setSearchForTests(process.env.PERF_SUGGEST_DETAILS === '1'
        ? profileReader(offline, breaker) : createTypesenseReader({ url: offline, breaker }), live.writer);
      for (let i = 0; i < 6 && !breaker.isOpen(); i++) await queueSearch();
      expect(breaker.isOpen()).toBe(true);
      const fallback = 'Откат #' + repeat + ', ';
      if (!hybridOnly) {
        const pg = baselines[repeat - 1]!;
        await measure(fallback + 'очередь all, поиск по тексту', { limit: pg.queue + 2, indexed: 'fallback' }, queueSearch, ['F01', repeat]);
        await measure(fallback + 'клиент, поиск по тексту', { limit: pg.client + 2, indexed: 'fallback' }, clientSearch, ['F02', repeat]);
      }
      await measureSuggestion(fallback + 'подсказка', contexts, 'fallback', repeat);
    }
    if (!hybridOnly) {
      live.startRepeat();
      await checkClientMatches(client);
    }
    // На том же наборе после всех замеров скорости. Дополнительный SQL входит только в диагностику.
    if (process.env.PERF_SUGGEST_PAIRS === '1') {
      await profileSuggestionPairs(contexts, build, live.startRepeat);
    }
  } else if (process.env.PERF_SUGGEST_PAIRS === '1') {
    failures.push('Парное сравнение требует тестового сервера Typesense');
  }
  expect(failures).toEqual([]);
  if (skipThroughput) ctx.skip(skipped);
}, 3_600_000 * repeats);
