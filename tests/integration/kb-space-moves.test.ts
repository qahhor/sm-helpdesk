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
  // Публикующий в обоих переносит (agent_l2 с личным уровнем 4 в Справке: по умолчанию с K2 он там рецензент, решение 0211).
  const full = await member('agent_l2', 4, ['help']);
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

test('audience toggle of a published solution: an author narrows it, only a publisher opens it again', async () => {
  const d = await publishedIn('clients');
  // "Только через сотрудника" у опубликованного решения закрывает его от клиентов: автор делает это сразу, как на
  // этапе 1 (FR-SOL-17), хотя статья переходит во "Внутреннее".
  const author = await member('agent_l1');
  expect(await saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'internal' })).toMatchObject({ spaceCode: 'internal', audience: 'internal' });
  // Обратно это перенос с расширением: только публикующий в обоих пространствах.
  await expect(saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'clients' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await spaceOf(d.articleId)).toBe('internal');
  const half = await member('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [await spaceId('internal'), half.userId]);
  await expect(saveSolutionMeta(staffCtx(half), { number: d.number, moduleId, audience: 'clients' })).rejects.toMatchObject({ code: 'forbidden' });
  const publisher = await member('agent_l2');
  expect(await saveSolutionMeta(staffCtx(publisher), { number: d.number, moduleId, audience: 'clients' })).toMatchObject({ spaceCode: 'clients', audience: 'clients' });
});

// Волна W15, строка A1.2 (долг K0 B3; решение 0224): послабление "сузить аудиторию может автор" действует только для
// переключателя "только через сотрудника", который сам ведёт статью из "Для клиентов" во "Внутреннее". Вместе с
// сужением автор не выбирает пространство: иначе опубликованная статья уходила бы куда угодно с уровнем 2 в исходном.
test('narrowing the audience does not let an author move a published article into a space of his choice', async () => {
  const d = await publishedIn('clients');
  const archive = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('archive', 'internal') returning space_id`)).rows[0].space_id as string;
  const author = await member('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [archive, author.userId]);
  await expect(saveSolutionMeta(staffCtx(author), { number: d.number, moduleId, audience: 'internal', spaceCode: 'archive' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    asActor(pools.app, author.actor, (c) => c.query(`update hdk_articles set audience = 'internal', space_id = $2 where article_id = $1`, [d.articleId, archive])),
  ).rejects.toThrow(/уровня публикующего/);
  expect(await spaceOf(d.articleId)).toBe('clients');
  // Публикующий исходного пространства с уровнем автора в целевом: тоже нет, нужен уровень 4 в обоих.
  const half = await member('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [archive, half.userId]);
  await expect(saveSolutionMeta(staffCtx(half), { number: d.number, moduleId, audience: 'internal', spaceCode: 'archive' })).rejects.toMatchObject({ code: 'forbidden' });
  // Публикующий в обоих переносит с сужением.
  const full = await member('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 4)`, [archive, full.userId]);
  expect(await saveSolutionMeta(staffCtx(full), { number: d.number, moduleId, audience: 'internal', spaceCode: 'archive' })).toMatchObject({ spaceCode: 'archive', audience: 'internal' });
  // Сам переключатель автору остаётся (FR-SOL-17): проверяет тест выше.
});
