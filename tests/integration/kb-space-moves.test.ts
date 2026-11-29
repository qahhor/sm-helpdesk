import { afterEach, beforeEach, expect, test } from 'vitest';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { draft, member, publish, spaceId } from './helpers/kb-flow';

// Веха K2, задача 4 (находка B3 проверки K0, решение 0200, п. 3; решение 14 плана K2): перенос статьи с опубликованной
// копией между пространствами и переключатель "только через сотрудника" у опубликованного решения требуют уровня
// публикующего (4) в исходном и в целевом пространстве; черновик без публикации переносит автор (уровень 2 в обоих).

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const spaceOf = (articleId: string) => pools.root.query(`select s.code from hdk_articles a join hdk_spaces s using (space_id) where a.article_id = $1`, [articleId]).then((r) => r.rows[0].code as string);

async function publishedIn(code: 'clients' | 'internal' | 'help') {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, code === 'help' ? 'clients' : code);
  await publish(publisher, d, d.versionId);
  return d;
}

test('moving a published article needs level 4 in source and target', async () => {
  const d = await publishedIn('clients');
  // Автор (уровень 2 в обоих пространствах) опубликованную не переносит ни точкой входа, ни запросом в базу.
  const author = await member('agent_l1');
  await expect(saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'clients', spaceCode: 'help' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    asActor(pools.app, author.actor, async (c) => c.query(`update hdk_articles set space_id = $2 where article_id = $1`, [d.articleId, await spaceId('help')])),
  ).rejects.toThrow(/уровня публикующего/);
  // Публикующий только в исходном: тоже нет.
  const half = await member('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [await spaceId('help'), half.userId]);
  await expect(saveSolutionMeta(staffCtx(half), { number: d.number, moduleId, audience: 'clients', spaceCode: 'help' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await spaceOf(d.articleId)).toBe('clients');
  // Публикующий в обоих переносит.
  const full = await member('agent_l2');
  expect(await saveSolutionMeta(staffCtx(full), { number: d.number, moduleId, audience: 'clients', spaceCode: 'help' })).toMatchObject({ spaceCode: 'help' });
  expect(await spaceOf(d.articleId)).toBe('help');
});

test('a draft without publication moves with level 2 in both', async () => {
  const author = await member('agent_l1');
  const d = await draft(author, moduleId, 'clients');
  expect(await saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'clients', spaceCode: 'help' })).toMatchObject({ spaceCode: 'help' });
  expect(await spaceOf(d.articleId)).toBe('help');
  // Уровня 2 в целевом нет: черновик туда не переносится.
  const reader = await member('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1)`, [await spaceId('internal'), reader.userId]);
  await expect(saveSolutionMeta(staffCtx(reader), { number: d.number, moduleId, audience: 'clients', spaceCode: 'internal' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await spaceOf(d.articleId)).toBe('help');
});

test('audience toggle of a published solution by an author is refused', async () => {
  const d = await publishedIn('clients');
  // "Только через сотрудника" у опубликованного решения переносит его во "Внутреннее": это перенос.
  const author = await member('agent_l1');
  await expect(saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'internal' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await spaceOf(d.articleId)).toBe('clients');
  const publisher = await member('agent_l2');
  expect(await saveSolutionMeta(staffCtx(publisher), { number: d.number, moduleId, audience: 'internal' })).toMatchObject({ spaceCode: 'internal', audience: 'internal' });
  // Черновик без публикации автор переключает, как на этапе 1.
  const own = await draft(author, moduleId, 'clients', 'Черновик автора');
  expect(await saveSolutionMeta(staffCtx(author), { number: own.number, moduleId, audience: 'internal' })).toMatchObject({ spaceCode: 'internal' });
});
