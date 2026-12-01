import { randomUUID } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publicPublishedArticle } from '@/modules/hdk/api/public';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { searchSolutions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { CLIENT_AUDIENCES } from '@/modules/hdk/pref';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { seedEverything, seedPublicArticle, withPublicAudience } from './isolation/seed-everything';

// Актор public и аудитория public (веха K0, задача 1; ТЗ KB-01, 18.10, K-T1, K-I1, K-I2; решение 0190). Проверки
// политик идут запросом напрямую в базу с переменными актора; выдача подсказки, помощника первой линии и виджета
// сравнивается с поиском с прежней аудиторией ['clients'] на наборе без публичных статей.

const VISITOR = { type: 'public' } as const;
const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
const read = (pool: typeof pools.app, sql: string) => asActor(pool, VISITOR, (c) => c.query(sql)).then((r) => r.rows);

let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `kbp${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

async function setup() {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  setAiClientForTests(new StubAiClient());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('kbp-${Date.now()}-${Math.random()}', '{"ru": "Заказы"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
}
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

/** Опубликованное и проиндексированное решение через службы этапа 1; public ставит только суперпользователь в обход запрета базы (решения 0190 и 0199). */
async function solution(title: string, what: string, todo: string, audience: 'clients' | 'internal' | 'public' = 'clients') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: audience === 'public' ? 'clients' : audience, moduleId, doc: { version: 1, blocks: [p(what), step(todo)] } });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  // Аудитория копии и индекса следует за статьёй каскадом (решение 0047, п. 4).
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [created.articleId]);
  return created;
}

test('public actor reads only public rows of hdk_published (K-I1)', async () => {
  await seedEverything();
  const pub = await seedPublicArticle();
  const rows = await read(pools.app, 'select article_number, audience from hdk_published');
  expect(rows).toEqual([{ article_number: String(pub.number), audience: 'public' }]);
  // Индекс поиска посетитель читает с вехи K4 (миграция 0201, решение владельца 0229, п. 2): только строки статей для
  // всех. Статьи и версии закрыты всегда.
  expect(await read(pools.app, `select ref_id, audience, kind from hdk_search_documents`)).toEqual([{ ref_id: pub.articleId, audience: 'public', kind: 'article' }]);
  for (const table of ['hdk_articles', 'hdk_article_versions', 'hdk_article_translations']) expect(await read(pools.app, `select 1 from ${table}`), table).toEqual([]);
});

test('client reads public and clients rows, no internal (K-I2)', async () => {
  const everything = await seedEverything();
  await seedPublicArticle();
  for (const query of ['select distinct audience from hdk_published order by 1', "select distinct audience from hdk_search_documents where kind = 'article' order by 1"]) {
    const audiences = (await asActor(pools.app, everything.aUser.actor, (c) => c.query(query))).rows;
    expect(audiences.map((r) => r.audience), query).toEqual(['clients', 'public']);
  }
  // Сотрудник видит все три аудитории.
  const staff = (await asActor(pools.app, everything.l1.actor, (c) => c.query(`select distinct audience from hdk_published order by 1`))).rows;
  expect(staff.map((r) => r.audience)).toEqual(['clients', 'internal', 'public']);
});

test('public actor reads no row of any other domain table and of identity tables', async () => {
  await seedEverything();
  await seedPublicArticle();
  for (const table of ['hdt_tickets', 'hdt_ticket_messages', 'hdu_organizations', 'hdu_memberships', 'hdu_contact_identities', 'hdu_invitations', 'hdi_ideas', 'hdp_problems_public', 'hdu_user_profiles'])
    for (const [role, pool] of [
      ['hub_app', pools.app],
      ['hub_auth', pools.auth],
    ] as const)
      expect(await read(pool, `select 1 from ${table}`).catch((error) => (String(error).includes('permission denied') ? [] : Promise.reject(error))), `${table} под ${role}`).toEqual([]);
  await expect(read(pools.app, 'select 1 from auth."user"')).rejects.toThrow(/permission denied/);
});

test('public actor cannot insert into hdc_audit_log', async () => {
  await seedTwoOrgs();
  for (const pool of [pools.app, pools.auth])
    await expect(asActor(pool, VISITOR, (c) => c.query(`insert into hdc_audit_log (action, object_type) values ('kb.viewed', 'article')`))).rejects.toThrow(/row-level security/);
  // Остальные акторы пишут журнал как раньше.
  const g = await seedTwoOrgs();
  for (const actor of [g.aUser.actor, g.l1.actor, { type: 'system', job: 'test' } as const])
    await asActor(pools.app, actor, (c) => c.query(`insert into hdc_audit_log (action, object_type) values ('kb.viewed', 'article')`));
});

test('public actor reads product modules but not SLA policies or calendars', async () => {
  const everything = await seedEverything();
  expect((await read(pools.app, 'select 1 from hdr_product_modules')).length).toBe((await pools.root.query('select 1 from hdr_product_modules')).rowCount);
  expect(await read(pools.app, 'select 1 from hdr_sla_policies')).toEqual([]);
  expect(await read(pools.app, 'select 1 from hdr_business_calendars')).toEqual([]);
  // Клиент, сотрудник, система и агент читают календари и сроки как раньше.
  for (const actor of [everything.aUser.actor, everything.l1.actor, { type: 'system', job: 'test' } as const, everything.agent]) {
    const n = (await asActor(pools.app, actor, (c) => c.query('select 1 from hdr_sla_policies'))).rowCount;
    expect(n, actor.type).toBe((await pools.root.query('select 1 from hdr_sla_policies')).rowCount);
    expect((await asActor(pools.app, actor, (c) => c.query('select 1 from hdr_business_calendars'))).rowCount, actor.type).toBeGreaterThan(0);
  }
});

test('withIdentity refuses the public actor', async () => {
  await expect(withIdentity(VISITOR, async (tx) => tx)).rejects.toThrow(/public/);
});

test('publicPublishedArticle returns only a public article and builds the public actor itself', async () => {
  await setup();
  const pub = await solution('Как открыть отчёт по складу', 'Отчёт по складу открывается из меню Отчёты', 'Откройте Отчёты и выберите Склад', 'public');
  const clients = await solution('Заказ не сохраняется', 'При сохранении заказа ошибка', 'Проверьте остаток', 'clients');
  const found = await publicPublishedArticle({ number: pub.number, locale: 'ru' });
  expect(found).toMatchObject({ number: pub.number, locale: 'ru', title: 'Как открыть отчёт по складу' });
  expect(await publicPublishedArticle({ number: clients.number, locale: 'ru' })).toBeNull();
  // Ввод проверяет схема: чужие поля и неверные значения отклоняются.
  for (const bad of [{ number: -1, locale: 'ru' }, { number: pub.number, locale: 'de' }, { number: pub.number, locale: 'ru', actor: { type: 'staff' } }, null])
    await expect(publicPublishedArticle(bad as never)).rejects.toThrow();
});

test('suggest, first line and widget return the same results as before for a set without public articles', async () => {
  await setup();
  const stock = await solution('Заказ не сохраняется: нет остатка на складе', 'При сохранении заказа выходит ошибка о нехватке остатка на складе', 'Откройте Склад и проверьте остаток товара');
  await solution('Сброс остатков склада через службу', 'Остатки склада сбрасываются службой обмена', 'Перезапустите службу обмена склада', 'internal');
  await solution('Как поменять пароль', 'Пароль входа нужно сменить', 'Откройте профиль');
  const text = 'При сохранении заказа ошибка: нет остатка на складе';
  const ctx = await clientCtx(f.aUser);
  // Прежняя выдача: тот же поиск с аудиторией этапа 1.
  const before = (await searchSolutions(ctx.actor, { text, signature: null, moduleId: null, locale: 'ru', audiences: ['clients'] })).items.map(({ number, slug, title, exact, orgCount }) => ({ number, slug, title, exact, orgCount }));
  expect(before.map((i) => i.number)).toEqual([stock.number]);
  const now = (await searchSolutions(ctx.actor, { text, signature: null, moduleId: null, locale: 'ru', audiences: CLIENT_AUDIENCES })).items.map(({ number, slug, title, exact, orgCount }) => ({ number, slug, title, exact, orgCount }));
  expect(now).toEqual(before);
  expect((await suggestForClient(ctx, { text, sessionId: randomUUID(), locale: 'ru' })).items).toEqual(before);
  expect((await suggestForWidget(ctx, { text, sessionId: randomUUID(), locale: 'ru' })).items).toEqual(before);
  const { number } = await createTicket(ctx, { description: text, type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: stock.articleId });
});

test('a public article is found by a client in suggest, widget and first line', async () => {
  await setup();
  const pub = await solution('Отчёт по складу не открывается', 'При открытии отчёта по складу выходит пустая страница', 'Обновите страницу и выберите период отчёта', 'public');
  const text = 'не открывается отчёт по складу, пустая страница';
  const ctx = await clientCtx(f.aUser);
  expect((await suggestForClient(ctx, { text, sessionId: randomUUID(), locale: 'ru' })).items.map((i) => i.number)).toEqual([pub.number]);
  expect((await suggestForWidget(ctx, { text, sessionId: randomUUID(), locale: 'ru' })).items.map((i) => i.number)).toEqual([pub.number]);
  const { number } = await createTicket(ctx, { description: text, type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: pub.articleId });
});
