import { expect, test } from 'vitest';
import { unvoteIdea, voteIdea } from '@/modules/hdi/api/votes';
import { clientCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

// Голос одного клиента из двух вкладок одновременно (сценарий 7, ideas-scenario.spec.ts:95; разбор подготовки M9,
// задача 10): база принимает один голос, ни один запрос не падает, счётчик равен числу строк голосов.

const count = async (ideaId: string) =>
  (await pools.root.query(`select (select count(*)::int from hdi_votes where idea_id = $1) as rows, (select vote_count from hdi_ideas where idea_id = $1) as counter`, [ideaId])).rows[0];

test('два одновременных голоса и отзыв с голосом одного человека сходятся к одному состоянию без ошибок', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Две вкладки' });
  const a = await clientCtx(f.aUser);
  const b = await clientCtx(f.bUser);
  for (let round = 0; round < 10; round++) {
    await Promise.all([voteIdea(a, { number: idea.number }), voteIdea(a, { number: idea.number }), voteIdea(b, { number: idea.number })]);
    expect(await count(idea.ideaId), `раунд ${round}: два голоса`).toEqual({ rows: 2, counter: 2 });
    await unvoteIdea(a, { number: idea.number });
    await unvoteIdea(b, { number: idea.number });
    expect(await count(idea.ideaId)).toEqual({ rows: 0, counter: 0 });
  }
});

test('HDI1, Б1: при счёте по организациям голос возвращает число организаций, второй голос той же организации его не меняет', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Счёт организаций' });
  await pools.root.query(`insert into hdc_settings (code, value) values ('ideas.vote_mode', '"per_org"') on conflict (code) do update set value = excluded.value`);
  expect(await voteIdea(await clientCtx(f.aUser), { number: idea.number })).toEqual({ voted: true, voteCount: 1, score: 1 });
  expect(await voteIdea(await clientCtx(f.aAdmin), { number: idea.number })).toEqual({ voted: true, voteCount: 2, score: 1 });
  expect(await voteIdea(await clientCtx(f.bUser), { number: idea.number })).toEqual({ voted: true, voteCount: 3, score: 2 });
  expect(await unvoteIdea(await clientCtx(f.bUser), { number: idea.number })).toEqual({ voted: false, voteCount: 2, score: 1 });
  await pools.root.query(`update hdc_settings set value = '"per_user"' where code = 'ideas.vote_mode'`);
  expect(await voteIdea(await clientCtx(f.bUser), { number: idea.number })).toEqual({ voted: true, voteCount: 3, score: 3 });
});
