import { beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { rootWithoutTriggers, seedAgentToken } from '../helpers/agent';
import { staffCtx } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { member } from '../helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './fixture';

// План HDK3, Ж2 (миграции 0624, 0625; решение 0677): прямые запросы под ролью приложения. Архивную базу не видит никто, кроме
// администратора портала, её управляющего и системы, ни в одной таблице; соседняя база и базы по умолчанию видны как
// прежде; возврат даёт тот же набор строк. Ставит и снимает архив только администратор.

const OPEN = '00000000-0000-4000-8000-0000000000a1';
const NEAR = '00000000-0000-4000-8000-0000000000a2';
let f: Fixture;
let actors: Record<string, Actor>;

/** Строки базы по таблицам: каждая таблица, где есть база или статья, и представления для клиента и AI-сотрудника. */
const VIEWS: Record<string, string> = {
  hdk_spaces: `select 1 from hdk_spaces where space_id = $1`,
  hdk_space_translations: `select 1 from hdk_space_translations where space_id = $1`,
  hdk_space_members: `select 1 from hdk_space_members where space_id = $1`,
  hdk_sections: `select 1 from hdk_sections where space_id = $1`,
  hdk_section_translations: `select 1 from hdk_section_translations t where exists (select 1 from hdk_sections s where s.section_id = t.section_id and s.space_id = $1)`,
  hdk_help_sites: `select 1 from hdk_help_sites where space_id = $1`,
  hdk_articles: `select 1 from hdk_articles where space_id = $1`,
  hdk_article_versions: `select 1 from hdk_article_versions v where v.title = 'Статья ' || $1::text`,
  hdk_article_translations: `select 1 from hdk_article_translations t where exists (select 1 from hdk_article_versions v where v.article_id = t.article_id and v.title = 'Статья ' || $1::text)`,
  hdk_published: `select 1 from hdk_published where space_id = $1`,
  hdk_search_documents: `select 1 from hdk_search_documents where space_id = $1`,
  hdk_comments: `select 1 from hdk_comments where body = 'Комментарий ' || $1::text`,
  hdk_comments_shown: `select 1 from hdk_comments_shown where body = 'Комментарий ' || $1::text`,
  hdk_media: `select 1 from hdk_media where space_id = $1`,
  hdk_reusable_blocks: `select 1 from hdk_reusable_blocks where space_id = $1`,
  hda_agent_solutions: `select 1 from hda_agent_solutions where title = 'Статья ' || $1::text`,
};

async function base(space: string, code: string): Promise<void> {
  const article = space.replace(/^0{8}/, '11111111');
  const version = space.replace(/^0{8}/, '22222222');
  const sectionId = space.replace(/^0{8}/, '33333333');
  const published = space.replace(/^0{8}/, '44444444');
  const run = (sql: string, params: unknown[] = []) => rootWithoutTriggers(sql, params);
  await run(`insert into hdk_spaces (space_id, code, max_audience, approval_policy, position, ai_visible) values ($1, $2, 'public', '{"steps":1,"self_publish":false}', 50, true)`, [space, code]);
  await run(`insert into hdk_space_translations (space_id, locale, name) values ($1, 'ru', 'База ' || $2)`, [space, code]);
  await run(`insert into hdk_space_members (space_id, role, level) values ($1, 'agent_l1', 2), ($1, 'agent_l2', 4), ($1, 'care', 5)`, [space]);
  await run(`insert into hdk_sections (section_id, space_id, position) values ($1, $2, 0)`, [sectionId, space]);
  await run(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', 'Раздел', 'razdel')`, [sectionId]);
  await run(`insert into hdk_help_sites (space_id, code) values ($1, $2)`, [space, code]);
  await run(`insert into hdk_articles (article_id, original_locale, audience, space_id, space_max_audience, section_id) values ($1, 'ru', 'public', $2, 'public', $3)`, [article, space, sectionId]);
  await run(`insert into hdk_article_versions (version_id, article_id, locale, number, state, title, doc) values ($1, $2, 'ru', 1, 'published', 'Статья ' || $3::text, '{"version":1,"blocks":[]}')`, [version, article, space]);
  await run(`insert into hdk_article_translations (article_id, locale, status, published_version_id) values ($1, 'ru', 'reviewed', $2)`, [article, version]);
  await run(
    `insert into hdk_published (published_id, article_id, version_id, article_number, locale, type, audience, title, doc, body_text, slug, original_locale, space_id, section_key)
     select $1, $2, $3, a.number, 'ru', 'instruction', 'public', 'Статья ' || $4::text, '{"version":1,"blocks":[]}', 'текст', 'statya', 'ru', $4::uuid, $5 from hdk_articles a where a.article_id = $2`,
    [published, article, version, space, sectionId]);
  await run(`insert into hdk_search_documents (ref_id, kind, locale, title, body_text, audience, space_id, published_id, article_type) values ($1, 'article', 'ru', 'Статья', 'текст', 'public', $2, $3, 'instruction')`, [article, space, published]);
  await run(`insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body, status, moderated_on) select $1, $2, $3, a.number, 'ru', 'А', 'Комментарий ' || $4::text, 'published', now() from hdk_articles a where a.article_id = $2`, [f.orgA.orgId, article, f.aAdmin.userId, space]);
  await run(`insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status) select id, $1, 'files/kb/media/' || id, 'a.png', 'image/png', 10, 'clean' from (select uuidv7() as id) x`, [space]);
  await run(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale) values ($1, 'Блок', 'public', 'ru')`, [space]);
}

/** Сколько строк базы видит актор в каждой таблице; отказ прав это тоже ноль. */
async function seen(actor: Actor, space: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const [name, sql] of Object.entries(VIEWS)) {
    out[name] = await asActor(pools.app, actor, (db) => db.query(sql, [space])).then((r) => r.rowCount ?? 0, (error) => { expect(error.code, `${name}: ${error.message}`).toBe('42501'); return 0; });
  }
  return out;
}
const total = (rows: Record<string, number>) => Object.values(rows).reduce((sum, n) => sum + n, 0);
const matrix = async (space: string) => Object.fromEntries(await Promise.all(Object.entries(actors).map(async ([name, actor]) => [name, await seen(actor, space)] as const)));
const archive = (on: boolean) => pools.root.query(`update hdk_spaces set archived_on = ${on ? 'now()' : 'null'} where space_id = $1`, [OPEN]);

beforeEach(async () => {
  f = await seedTwoOrgs();
  await base(OPEN, 'dilery');
  await base(NEAR, 'partnery');
  actors = {
    visitor: { type: 'public' }, clientA: f.aUser.actor, adminA: f.aAdmin.actor, clientB: f.bAdmin.actor, agent: (await seedAgentToken()).actor,
    l1: staffCtx(await member('agent_l1')).actor, l2: staffCtx(await member('agent_l2')).actor,
    manager: staffCtx(await member('care')).actor, admin: staffCtx(await member('admin')).actor, system: { type: 'system', job: 'test' },
  };
});

test('архивная база закрыта во всех таблицах, соседняя открыта как прежде, возврат даёт те же строки', async () => {
  const before = { open: await matrix(OPEN), near: await matrix(NEAR) };
  for (const name of Object.keys(actors)) expect(total(before.open[name]!), `${name}: база видна до архива`).toBeGreaterThan(0);
  expect(before.open.clientA).toMatchObject({ hdk_published: 1, hdk_search_documents: 1, hdk_comments_shown: 1, hdk_help_sites: 1 });
  expect(before.open.agent).toMatchObject({ hda_agent_solutions: 1 });
  await archive(true);
  const during = await matrix(OPEN);
  for (const name of ['visitor', 'clientA', 'clientB', 'agent', 'l1', 'l2']) expect(during[name], name).toEqual(Object.fromEntries(Object.keys(before.open[name]!).map((key) => [key, 0])));
  // Свой комментарий автор видит в своей таблице: текст написал он сам, статьи и других комментариев там нет.
  expect({ ...during.adminA, hdk_comments: 0 }).toEqual(Object.fromEntries(Object.keys(before.open.adminA!).map((key) => [key, 0])));
  for (const name of ['manager', 'admin', 'system']) expect(during[name], name).toEqual(before.open[name]);
  expect(await matrix(NEAR)).toEqual(before.near);
  await archive(false);
  expect(await matrix(OPEN)).toEqual(before.open);
});

test('сотрудник ниже управляющего в архивной базе ничего не меняет, личный уровень тоже не действует', async () => {
  const personal = await member('product');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 4)`, [OPEN, personal.userId]);
  const list: Actor[] = [actors.l1!, actors.l2!, staffCtx(personal).actor];
  await archive(true);
  for (const actor of list) {
    expect((await asActor(pools.app, actor, (db) => db.query(`select app.kb_level($1) as level`, [OPEN]))).rows[0].level).toBe(0);
    for (const sql of [`update hdk_articles set audience = 'internal' where space_id = $1`, `update hdk_published set title = 'Чужое' where space_id = $1`, `update hdk_sections set position = 5 where space_id = $1`, `delete from hdk_published where space_id = $1`])
      expect((await asActor(pools.app, actor, (db) => db.query(sql, [OPEN])).then((r) => r.rowCount, (error) => (error.code === '42501' ? 0 : error.code))), sql).toBe(0);
  }
});

test('архив ставит и снимает только администратор портала, базы по умолчанию не архивируются', async () => {
  const put = (actor: Actor, code: string, value: string) => asActor(pools.app, actor, (db) => db.query(`update hdk_spaces set archived_on = ${value} where code = $1`, [code])).then((r) => r.rowCount, (error) => error.code as string);
  for (const [name, actor] of Object.entries(actors)) {
    if (name === 'admin') continue;
    expect([0, '42501'], name).toContain(await put(actor, 'dilery', 'now()'));
    await archive(true);
    expect([0, '42501'], name).toContain(await put(actor, 'dilery', 'null'));
    expect((await pools.root.query(`select archived_on is not null as archived from hdk_spaces where code = 'dilery'`)).rows[0].archived, name).toBe(true);
    await archive(false);
  }
  expect(await put(actors.admin!, 'dilery', 'now()')).toBe(1);
  expect(await put(actors.admin!, 'dilery', 'null')).toBe(1);
  for (const code of ['help', 'clients', 'internal']) expect(await put(actors.admin!, code, 'now()'), code).toBe('23514');
  // Остальную карточку базы управляющий правит как прежде, и в архиве тоже.
  await archive(true);
  expect(await asActor(pools.app, actors.manager!, (db) => db.query(`update hdk_spaces set position = 7 where code = 'dilery'`)).then((r) => r.rowCount)).toBe(1);
});
