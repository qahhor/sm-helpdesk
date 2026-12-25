import { afterAll, expect, test } from 'vitest';
import { RATE_RULES } from '../helpers/rate-rules';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { clientCtx } from '../integration/helpers/auth';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { seedPilot } from './pilot-seed';
import { indexProfile, repeats, resetProfile, startProfile, withIndex } from './srch1-profile';
import { profileSuggestionPairs } from './suggest-pairs';

const rules = RATE_RULES as unknown as Record<string, { limit: number }>;
const saved = { user: rules.kbSuggestPerUser!.limit, org: rules.kbSuggestPerOrg!.limit };

afterAll(() => {
  rules.kbSuggestPerUser!.limit = saved.user;
  rules.kbSuggestPerOrg!.limit = saved.org;
  setEmbedderForTests(null);
  resetProfile();
});

test('SRCH1: парное сравнение 1000 подсказок SQL и Typesense без разметки', async ctx => {
  const build = await startProfile('синтетические пары, векторы заглушки, лимиты подсказки сняты');
  if (!withIndex && process.env.PERF_TYPESENSE !== '1' && process.env.HUB_REQUIRE_TYPESENSE !== '1') {
    ctx.skip('Парное сравнение пропущено без тестового сервера Typesense');
  }
  expect(withIndex, 'Нужен тестовый сервер Typesense').toBe(true);
  const f = await seedTwoOrgs();
  const clients = await Promise.all([f.aUser, f.aAdmin, f.bUser, f.bAdmin].map(member => clientCtx(member)));
  const { summary } = await seedPilot(f, true);
  console.log('Набор диагностики', summary);
  rules.kbSuggestPerUser!.limit = 1_000_000;
  rules.kbSuggestPerOrg!.limit = 1_000_000;
  setEmbedderForTests(createStubEmbedder());
  const live = await indexProfile(['solutions']);
  await profileSuggestionPairs(clients, build, live.startRepeat);
}, 600_000 * repeats);
