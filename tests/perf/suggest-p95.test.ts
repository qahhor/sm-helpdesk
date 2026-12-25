import { randomUUID } from 'node:crypto';
import { measureSuggestWarmup, QUERIES, suggestionCase } from './suggest-load';
import { afterAll, expect, test } from 'vitest';
import { RATE_RULES } from '../helpers/rate-rules';
import { type Breaker, createBreaker } from '@/modules/hdc/search/breaker';
import { setSearchForTests } from '@/modules/hdc/testing';
import { suggestForClient } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder, stubVector } from '@/modules/hdk/embeddings/stub';
import { clientCtx, staffWithRole } from '../integration/helpers/auth';
import { seedBulkSolutions, seedBulkTickets } from '../integration/helpers/bulk';
import { pools } from '../integration/helpers/db';
import { type Fixture, seedTwoOrgs } from '../integration/isolation/fixture';
import { usesProvider } from './srch1-metrics';
import { indexProfile, logProfile, profileDuring, profileReader, profileSuggestLoad, repeats, resetProfile, startProfile, withIndex } from './srch1-profile';

// Замер FR-SOL-14 (план M5, задача 10): 95% ответов подсказки не дольше 500 мс при 50 запросах в секунду на 1000
// решений (3000 строк индекса) и 200 тысячах обращений, векторы заглушки. Не входит в CI: pnpm exec vitest run
// --project perf --silent=false. Пределы частоты на время замера сняты: меряется поиск и запись исхода, а не отказ по пределу.

// По умолчанию PostgreSQL. PERF_TYPESENSE=1 добавляет те же ступени на тестовом индексе.
const requestedIndex = process.env.PERF_TYPESENSE === '1';
const diagnoseFallback = process.env.PERF_SUGGEST_FALLBACK === '1';
let f: Fixture;
const rules = RATE_RULES as unknown as Record<string, { limit: number }>;
const saved = { user: rules.kbSuggestPerUser!.limit, org: rules.kbSuggestPerOrg!.limit };

// Каждый тест начинается с пустой базы (tests/integration/setup/each.ts): набор заливается внутри теста.
async function seed(): Promise<void> {
  f = await seedTwoOrgs();
  await pools.root.query(`delete from hdk_search_documents`);
  setEmbedderForTests(createStubEmbedder());
  rules.kbSuggestPerUser!.limit = 1_000_000;
  rules.kbSuggestPerOrg!.limit = 1_000_000;
  const staff = await staffWithRole('agent_l1');
  const started = performance.now();
  await seedBulkTickets(200_000, 500, staff.userId);
  await seedBulkSolutions(1000, stubVector);
  console.log(`Набор: 200000 обращений и 1000 решений за ${Math.round((performance.now() - started) / 1000)} с`);
}
afterAll(() => {
  rules.kbSuggestPerUser!.limit = saved.user;
  rules.kbSuggestPerOrg!.limit = saved.org;
  setEmbedderForTests(null);
  resetProfile();
});

test('FR-SOL-14: подсказки при 10, 25 и 50 запросах в секунду', async () => {
  await startProfile('подсказка, 200 тыс. обращений, векторы заглушки, лимиты подсказки сняты', requestedIndex && withIndex);
  await seed();
  const members = [f.aUser, f.aAdmin, f.bUser, f.bAdmin];
  const contexts = await Promise.all(members.map(m => clientCtx(m)));
  const failures: string[] = [];
  const call = (i: number) => suggestForClient(contexts[i % contexts.length]!, {
    ...suggestionCase(i), sessionId: randomUUID(),
  });
  async function measure(name: string, indexed: boolean | 'fallback', breaker?: Breaker) {
    // Прогрев соединений и планов, те же два прохода по исходному набору.
    const warm = await profileDuring(() => measureSuggestWarmup(i => suggestForClient(contexts[0]!, {
      text: QUERIES[i % QUERIES.length], sessionId: randomUUID(), locale: 'ru',
    }), breaker));
    logProfile({ name, warm });
    if (warm.errors || warm.limited || warm.poolTimeouts || !usesProvider(warm, indexed)
      || (indexed === 'fallback' && !warm.diagnostic?.pass)) failures.push(name + ', прогрев');
    for (const rps of [10, 25, 50]) {
      const load = await profileSuggestLoad(call, rps, indexed);
      logProfile({ name, ...load });
      if (!load.pass) failures.push(name + ', ' + rps + ' в секунду');
    }
  }
  for (let i = 1; i <= repeats; i++) await measure('PostgreSQL #' + i, false);
  if (requestedIndex && withIndex) {
    const live = await indexProfile(['solutions']);
    for (let i = 1; i <= repeats; i++) {
      live.startRepeat();
      await measure('Typesense #' + i, true);
    }
    // Дополнительные ступени только после штатных. Как в pilot-p95, недоступный
    // локальный адрес. Считаем все отказы от прогрева до конца третьей ступени.
    if (diagnoseFallback) for (let i = 1; i <= repeats; i++) {
      const breaker = createBreaker();
      setSearchForTests(profileReader('http://127.0.0.1:9', breaker), live.writer);
      await measure('Диагностика отката #' + i, 'fallback', breaker);
    }
  } else if (requestedIndex) failures.push('Нет тестового сервера Typesense');
  else if (diagnoseFallback) failures.push('Для диагностики отката требуется PERF_TYPESENSE=1');
  expect(failures).toEqual([]);
}, 900_000 * repeats);
