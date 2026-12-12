import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { searchKb } from '@/modules/hdk/api/kb-search';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { orgTicketModules } from '@/modules/hdt/api';
import { ensureServiceOrg } from '@/modules/hdu/api/guests';
import { clientSmartup, getOrganization, setOrgSmartup } from '@/modules/hdu/api/orgs';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Справка под клиента (план EXT1-4, шаг 4a, KX-1; решение 0344). Модули и версию Smartup организации задают Customer
// Care и администратор на карточке (журнал org.smartup_saved, только действующие модули справочника). Клиент в
// кабинете и виджете видит статьи своих модулей выше, ничего не скрывается; у статьи пометка версии. Другая
// организация и посетитель выдачу не меняют. Подсказка модулей из обращений организации за 180 дней.

registerSearch();
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
const NOW = new Date();
let f: Fixture;
let moduleA: string;
let moduleB: string;
let serial = 0;
const newId = () => `kfit${String(++serial).padStart(8, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const newModule = async (name: string) =>
  (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, $2) returning module_id`, [`kfit-${Date.now()}-${Math.random()}`, JSON.stringify({ ru: name })])).rows[0]
    .module_id as string;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  setAiClientForTests(new StubAiClient());
  moduleA = await newModule('Склад');
  moduleB = await newModule('Заказы');
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`delete from hdc_rate_limits`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setAiClientForTests();
});

/** Статья клиентам с одинаковым текстом: порядок решает только модуль организации. */
async function article(title: string, moduleId: string, version: string) {
  const doc = { version: 1 as const, blocks: [p('Остатки товара на складе считаются по документам прихода и отгрузки.'), step('Откройте отчёт по остаткам.'), step('Выберите склад и дату.')] };
  const created = await createDraftArticle(staffCtx(f.l1), { summary: title, locale: 'ru', title, audience: 'clients', moduleId, doc });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
  expect(outcome.status, JSON.stringify(outcome)).toBe('published');
  await pools.root.query(`update hdk_published set product_version = $2 where article_id = $1`, [created.articleId, version]);
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

const audits = async () => (await pools.root.query(`select org_id, object_id, diff from hdc_audit_log where action = 'org.smartup_saved' order by created_on`)).rows;

test('модули и версию задают care и admin: только действующие модули, журнал, служебной организации нет', async () => {
  const active = [moduleA, moduleB];
  await expect(setOrgSmartup(staffCtx(f.l1), { orgId: f.orgA.orgId, moduleIds: [moduleA], version: '5.2' }, active, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setOrgSmartup(staffCtx(f.care), { orgId: f.orgA.orgId, moduleIds: [moduleA], version: '5.x' }, active, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(setOrgSmartup(staffCtx(f.care), { orgId: f.orgA.orgId, moduleIds: [moduleA], version: '5.2' }, [moduleB], NOW)).rejects.toMatchObject({ code: 'invalid_input' });
  await ensureServiceOrg();
  await expect(setOrgSmartup(staffCtx(f.care), { orgId: SERVICE_ORG_ID, moduleIds: [], version: '' }, active, NOW)).rejects.toMatchObject({ code: 'not_found' });
  expect(await audits()).toEqual([]);

  await setOrgSmartup(staffCtx(f.care), { orgId: f.orgA.orgId, moduleIds: [moduleA, moduleB, moduleA], version: '5.2' }, active, NOW);
  // Повтор того же значения журнал не пишет.
  await setOrgSmartup(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, moduleIds: [moduleB, moduleA], version: '5.2' }, active, NOW);
  await setOrgSmartup(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, moduleIds: [moduleB], version: '' }, active, NOW);
  const rows = await audits();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ org_id: f.orgA.orgId, object_id: f.orgA.orgId, diff: { removed: [], version: { from: null, to: '5.2' } } });
  expect([...rows[0].diff.added].sort()).toEqual([moduleA, moduleB].sort());
  expect(rows[1].diff).toEqual({ added: [], removed: [moduleA], version: { from: '5.2', to: null } });
  expect(await getOrganization(staffCtx(f.care), f.orgA.orgId)).toMatchObject({ smartupModuleIds: [moduleB], smartupVersion: null });

  // Клиент читает только свою организацию; другая организация своё.
  expect(await clientSmartup((await clientCtx(f.aUser)).actor)).toEqual({ moduleIds: [moduleB], version: null });
  expect(await clientSmartup((await clientCtx(f.bUser)).actor)).toEqual({ moduleIds: [], version: null });
});

test('выдача клиента поднимает статьи модулей его организации и помечает версию; другой организации порядок прежний', async () => {
  const first = await article('Остатки на складе: отчёт', moduleA, '5.1');
  const second = await article('Остатки на складе: отчёт для заказов', moduleB, '5.4');
  await setOrgSmartup(staffCtx(f.care), { orgId: f.orgA.orgId, moduleIds: [moduleB], version: '5.2' }, [moduleA, moduleB], NOW);

  const text = 'остатки товара на складе отчёт';
  const forA = await searchKb((await clientCtx(f.aUser)).actor, { text, locale: 'ru' });
  const forB = await searchKb((await clientCtx(f.bUser)).actor, { text, locale: 'ru' });
  const staffView = await searchKb(f.l1.actor, { text, locale: 'ru' });

  expect(forA.articles.map((a) => a.number)).toEqual([second.number, first.number]);
  expect(forA.articles.map((a) => [a.productVersion, a.versionFit])).toEqual([
    ['5.4', 'newer'],
    ['5.1', 'yours'],
  ]);
  // Без модулей и версии организации: порядок прежний (по оценке, при равной по номеру), пометки нет.
  expect(forB.articles.map((a) => a.number)).toEqual(staffView.articles.map((a) => a.number));
  expect(forB.articles.every((a) => (a.versionFit ?? null) === null)).toBe(true);
  expect(staffView.articles.every((a) => a.versionFit === undefined)).toBe(true);
});

test('подсказка модулей: из обращений организации за 180 дней, чаще упомянутые первыми, только сотруднику', async () => {
  // У организации А три обращения фикстуры: два про "Заказы" недавно, одно про "Склад" 200 дней назад.
  // Триггер отметок не даёт сдвинуть created_on: старое обращение готовится без триггеров (только тест).
  const set = async (ticketId: string, moduleId: string, daysAgo: number) => {
    const client = await pools.root.connect();
    try {
      await client.query('begin');
      await client.query(`set local session_replication_role = replica`);
      await client.query(`update hdt_tickets set module_id = $2, created_on = now() - make_interval(days => $3) where ticket_id = $1`, [ticketId, moduleId, daysAgo]);
      await client.query('commit');
    } finally {
      client.release();
    }
  };
  await set(f.tickets.aOrg.ticketId, moduleB, 3);
  await set(f.tickets.aPrivate.ticketId, moduleB, 10);
  await set(f.tickets.aMine.ticketId, moduleA, 200);
  expect(await orgTicketModules(staffCtx(f.care), f.orgA.orgId, NOW)).toEqual([{ moduleId: moduleB, count: 2 }]);
  expect(await orgTicketModules(staffCtx(f.care), f.orgB.orgId, NOW)).toEqual([]);
  await expect(orgTicketModules({ actor: (await clientCtx(f.aUser)).actor } as never, f.orgA.orgId, NOW)).rejects.toMatchObject({ code: 'forbidden' });
});
