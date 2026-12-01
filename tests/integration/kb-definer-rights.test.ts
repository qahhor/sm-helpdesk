import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { draft, member, publish, spaceId } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { seedPublicArticle } from './isolation/seed-everything';

// Волна W15, строка A1.4 (долг K0 B9; решение 0224): функции SECURITY DEFINER вех K0-K2 читают таблицы с правами
// владельца, в обход политик. До миграции 0172 они отвечали любому актору, который знал идентификатор: числа, коды,
// признаки, а app.kb_expected_copy и текст версии. Теперь настоящий ответ получает только актор с правом на объект
// (система; сотрудник с уровнем 1 в пространстве объекта; клиент и посетитель там, где объект им открыт), остальные
// получают тот же ответ, что на несуществующий объект.

const PUBLIC: Actor = { type: 'public' };
const AGENT: Actor = { type: 'agent', tokenId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002', tools: [], ticketId: null };
let f: Fixture;
let moduleId: string;

const value = (actor: Actor | null, sql: string, params: unknown[]) =>
  actor === null
    ? pools.app.query(`select (${sql}) as v`, params).then((r) => r.rows[0].v as unknown)
    : asActor(pools.app, actor, (c) => c.query(`select (${sql}) as v`, params)).then((r) => r.rows[0].v as unknown);

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('dr-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

test('SECURITY DEFINER functions of K0-K2 answer only an actor with a right to the object', async () => {
  const internal = await spaceId('internal');
  const clients = await spaceId('clients');
  // Объекты "Внутреннего": раздел с вложенным, опубликованная статья с версией и копией, чужая блокировка черновика.
  const parent = (await pools.root.query(`insert into hdk_sections (space_id, module_id) values ($1, $2) returning section_id`, [internal, moduleId])).rows[0].section_id as string;
  const child = (await pools.root.query(`insert into hdk_sections (space_id, parent_id) values ($1, $2) returning section_id`, [internal, parent])).rows[0].section_id as string;
  const publisher = await member('agent_l2');
  const inner = await draft(publisher, moduleId, 'internal');
  await publish(publisher, inner, inner.versionId);
  await pools.root.query(`insert into hdk_draft_locks (article_id, locale, user_id, expires_at) values ($1, 'ru', $2, now() + interval '5 minutes')`, [inner.articleId, publisher.userId]);
  // Статья "Для клиентов": её считает app.hdk_space_wider_articles при сужении пространства до internal.
  const open = await draft(publisher, moduleId, 'clients');
  await publish(publisher, open, open.versionId);

  // Вызов, ответ на несуществующий объект. Настоящий ответ должен от него отличаться, иначе строка ничего не проверяет.
  const CALLS: [sql: string, params: unknown[], neutral: unknown][] = [
    [`app.hdk_section_depth($1::uuid)`, [child], 0],
    [`app.hdk_section_height($1::uuid)`, [parent], 1],
    [`app.hdk_section_is_below($1::uuid, $2::uuid)`, [child, parent], false],
    [`app.kb_space_by_code('internal')`, [], null],
    [`app.kb_space_code($1::uuid)`, [internal], null],
    [`app.kb_space_max_audience($1::uuid)`, [internal], null],
    [`app.kb_module_section($1::uuid, $2::uuid)`, [internal, moduleId], null],
    [`app.kb_section_module($1::uuid)`, [parent], null],
    [`app.hdk_space_wider_articles($1::uuid, 'internal')`, [clients], 0],
    [`app.kb_articles_in(array[$1::uuid], array[$2::uuid])`, [inner.articleId, internal], false],
    [`app.kb_article_was_published($1::uuid)`, [inner.articleId], false],
    [`app.kb_article_active($1::uuid)`, [inner.articleId], false],
    [`select count(*)::int from app.kb_expected_copy($1::uuid, 'ru', 'internal', null)`, [inner.versionId], 0],
    [`select count(*)::int from app.kb_published_copy($1::uuid, 'ru')`, [inner.articleId], 0],
    [`app.kb_article_policy($1::uuid) is not null`, [inner.articleId], false],
    [`app.kb_user_level($1::uuid, $2::uuid)`, [internal, publisher.userId], 0],
    [`cardinality(app.kb_version_authors($1::uuid))`, [inner.versionId], 0],
    [`app.kb_version_cleared($1::uuid)`, [inner.versionId], false],
    [`app.kb_article_has_copy($1::uuid)`, [inner.articleId], false],
    [`cardinality(app.kb_space_managers($1::uuid))`, [internal], 0],
    [`app.kb_direct_publish($1::uuid, 'ru', false)`, [inner.articleId], false],
    [`app.kb_draft_locked_by_other($1::uuid, 'ru')`, [inner.articleId], false],
  ];

  // Читатель "Внутреннего" и "Для клиентов" (product с личным уровнем 1) и система получают настоящий ответ.
  const reader = await member('product', 1);
  const system: Actor = { type: 'system', job: 'integration-test' };
  // Сотрудник, которому оба пространства закрыты, клиент, посетитель, агент и подключение приложения без актора.
  const blind = await member('care', 0, ['internal', 'clients']);
  const outsiders: [string, Actor | null][] = [['сотрудник без доступа', blind.actor], ['клиент', f.aUser.actor], ['посетитель', PUBLIC], ['агент без токена', AGENT], ['без актора', null]];

  for (const [sql, params, neutral] of CALLS) {
    const real = await value(reader.actor, sql, params);
    expect(real, `${sql}: настоящий ответ читателю`).not.toEqual(neutral);
    // Блокировку и уровни другого сотрудника система не спрашивает от своего имени тем же ответом: остальное совпадает.
    if (!/kb_draft_locked_by_other/.test(sql)) expect(await value(system, sql, params), `${sql}: система`).toEqual(real);
    for (const [who, actor] of outsiders) {
      // app.kb_articles_in сотруднику отвечает как раньше: её считает политика на каждую строку, уровень внутри удвоил бы
      // цену чтения исходов подсказки (решение 0224). Не сотруднику и не системе ложь.
      if (/kb_articles_in/.test(sql) && actor?.type === 'staff') continue;
      expect(await value(actor, sql, params), `${sql}: ${who}`).toEqual(neutral);
    }
  }
  // Суперпользователь без актора (миграции, начальная настройка, тесты) получает настоящий ответ, как раньше.
  for (const [sql, params, neutral] of CALLS.filter(([sql]) => /hdk_section|kb_space_(by_code|code|max_audience)|kb_module_section|kb_section_module|wider_articles|kb_articles_in|was_published|kb_article_active|kb_expected_copy/.test(sql)))
    expect((await pools.root.query(`select (${sql}) as v`, params)).rows[0].v, `${sql}: суперпользователь`).not.toEqual(neutral);
});

test('readers keep what is open to them: a client asks about a client space, anyone reads the public copy text', async () => {
  const clients = await spaceId('clients');
  const section = (await pools.root.query(`insert into hdk_sections (space_id, module_id) values ($1, $2) returning section_id`, [clients, moduleId])).rows[0].section_id as string;
  // Пространство "Для клиентов" клиенту видно политикой hdk_spaces: функции отвечают ему про него, как и раньше.
  expect(await value(f.aUser.actor, `app.kb_space_code($1::uuid)`, [clients])).toBe('clients');
  expect(await value(f.aUser.actor, `app.hdk_section_depth($1::uuid)`, [section])).toBe(1);
  expect(await value(PUBLIC, `app.kb_space_code($1::uuid)`, [clients])).toBeNull();
  // Текст публичной копии открыт каждому актору; подключению без актора нет.
  const article = await seedPublicArticle();
  const version = (await pools.root.query(`select version_id from hdk_published where article_id = $1`, [article.articleId])).rows[0].version_id as string;
  const doc = `app.kb_public_copy_doc($1::uuid, 'ru', $2::uuid) is not null`;
  for (const actor of [f.aUser.actor, PUBLIC, (await staffWithRole('agent_l1')).actor]) expect(await value(actor, doc, [article.articleId, version])).toBe(true);
  expect(await value(null, doc, [article.articleId, version])).toBe(false);
});
