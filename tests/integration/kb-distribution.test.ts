import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { type Actor, type SystemActor, withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { createSolutionDraftFromAgentTx } from '@/modules/hdk/api/from-agent';
import { createSolutionFromCandidateTx } from '@/modules/hdk/api/from-candidate';
import { createSolutionFromTicket } from '@/modules/hdk/api/from-ticket';
import { distributeToModuleSections } from '@/modules/hdk/api/spaces';
import { migrate } from '../../scripts/db/migrate.mjs';
import { seedAgentToken } from './helpers/agent';
import { staffCtx, staffWithRole } from './helpers/auth';
import { dropMigratedObjects, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха K0, задача 3 (KB-35; ТЗ 18.8, строка 4426; решения 0188 и 0191): решения этапа 1 распределяются по
// пространствам и разделам модулей; номера, адреса, версии, переводы, источники, сигнатуры, исходы подсказки, счётчики
// и hdt_tickets.solution_id не меняются (снимок до и после); права пяти ролей на таблицы знаний те же, что до вехи
// (решение 0188, пункт 4; снимок прав до и после миграций 0144 и 0145).

const SYSTEM: SystemActor = { type: 'system', job: 'integration-test' };
const LABELS = { what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' };
let serial = 0;
const newId = () => `kbd${String(++serial).padStart(10, '0')}`;
const DOC = JSON.stringify({ version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'p1' } }] });

let jobs: MemoryJobQueue;
beforeEach(() => {
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
});
afterEach(() => setJobQueueForTests(null));

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};

const space = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
const q = (sql: string, params: unknown[] = []) => pools.root.query(sql, params).then((r) => r.rows);

type Seeded = { articleId: string; number: number; versionId: string; publishedId: string | null };

/** Решение суперпользователем: статья, версия, язык, при публикации копия и строка индекса. */
async function article(opts: { audience: 'clients' | 'internal'; moduleId: string | null; published: boolean; archived?: boolean; counters?: boolean }): Promise<Seeded> {
  const a = (
    await pools.root.query(
      `insert into hdk_articles (audience, module_id, original_locale, status, archived_on, shown_count, helped_count, not_helped_count)
       values ($1, $2, 'ru', $3, $4, $5, $6, $7) returning article_id, number`,
      [opts.audience, opts.moduleId, opts.archived ? 'archived' : 'active', opts.archived ? new Date() : null, opts.counters ? 7 : 0, opts.counters ? 3 : 0, opts.counters ? 1 : 0],
    )
  ).rows[0];
  const state = opts.published ? 'published' : 'draft';
  const versionId = (
    await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Решение', $2, $3) returning version_id`, [a.article_id, DOC, state])
  ).rows[0].version_id as string;
  await pools.root.query(
    `insert into hdk_article_translations (article_id, locale, ${opts.published ? 'published_version_id' : 'draft_version_id'}, slug) values ($1, 'ru', $2, $3)`,
    [a.article_id, versionId, opts.published ? 'reshenie' : ''],
  );
  let publishedId: string | null = null;
  if (opts.published && !opts.archived) {
    publishedId = (
      await pools.root.query(
        `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, module_ids)
         values ($1, $2, 'ru', $3, $4, 'Решение', $5, 'Текст решения', 'reshenie', 'ru', $6) returning published_id`,
        [a.article_id, a.number, versionId, opts.audience, DOC, opts.moduleId ? [opts.moduleId] : []],
      )
    ).rows[0].published_id as string;
    await pools.root.query(
      `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience, module_id) values ($1, $2, 'article', 'solution', 'ru', 'Решение', 'Текст решения', $3, $4)`,
      [publishedId, a.article_id, opts.audience, opts.moduleId],
    );
  }
  return { articleId: a.article_id, number: Number(a.number), versionId, publishedId };
}

const SNAPSHOT_TABLES: [string, string][] = [
  ['hdk_articles', 'number'],
  ['hdk_article_versions', 'version_id'],
  ['hdk_article_translations', 'translation_id'],
  ['hdk_article_sources', 'source_id'],
  ['hdk_published', 'published_id'],
  ['hdk_article_files', 'file_id'],
  ['hdk_error_signatures', 'signature_id'],
  ['hdk_signature_orgs', 'signature_org_id'],
  ['hdk_deflection_events', 'deflection_event_id'],
  ['hdk_search_documents', 'search_document_id'],
];
/** Колонки таблиц снимка на момент вызова: снимок "до" и "после" сравниваются по одному набору. */
async function snapshotColumns(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const [table] of SNAPSHOT_TABLES) {
    out[table] = (await q(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by column_name`, [table])).map((r) => r.column_name as string);
  }
  return out;
}
const MISSING = '<колонки нет>';
/**
 * Строки знаний и привязки обращений по колонкам columns (набор колонок снимка "до"). Колонки, добавленные более
 * поздними миграциями (space_id, section_id, machine_hashes и следующие), в снимок не входят: их значения тест проверяет
 * отдельно. Прежняя колонка, которой больше нет, даёт MISSING, поэтому удаление или изменение значения любой прежней
 * колонки снимок ловит (решение 0244, п. 1). stamps: без отметок изменения статьи и копии (каскад раздела).
 */
async function contentSnapshot(columns: Record<string, string[]>, withoutStamps = false): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const [table, key] of SNAPSHOT_TABLES) {
    const keep = columns[table].filter((c) => !(withoutStamps && (table === 'hdk_articles' || table === 'hdk_published') && (c === 'modified_on' || c === 'modified_by')));
    const rows = await q(`select to_jsonb(t) as row from ${table} t order by ${key}`);
    out[table] = rows.map((r) => {
      const row = r.row as Record<string, unknown>;
      return { row: Object.fromEntries(keep.map((c) => [c, c in row ? row[c] : MISSING])) };
    });
  }
  out.hdt_tickets = await q(`select ticket_id, solution_id from hdt_tickets order by ticket_id`);
  return out;
}

/** Запрос от имени актора в транзакции, которая всегда откатывается: итог и код ошибки, данные не меняются. */
async function probe(actor: Actor, sql: string, params: unknown[]): Promise<string> {
  const client: PoolClient = await pools.app.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.actor_type', $1, true), set_config('app.user_id', $2, true), set_config('app.org_id', $3, true),
              set_config('app.org_role', $4, true), set_config('app.staff_role', $5, true)`,
      [actor.type, 'userId' in actor ? actor.userId : '', actor.type === 'client' ? actor.orgId : '', actor.type === 'client' ? actor.orgRole : '', actor.type === 'staff' ? actor.staffRole : ''],
    );
    const result = await client.query(sql, params);
    return `ok ${result.rowCount}`;
  } catch (error) {
    return `error ${(error as { code?: string }).code}`;
  } finally {
    await client.query('rollback').catch(() => {});
    client.release();
  }
}

type Ids = { a: Seeded; b: Seeded; c: Seeded; ticketId: string; orgId: string };

/** Чтение и каждое изменение таблиц знаний этапа 1 для пяти ролей, системы и клиента. */
async function rightsSnapshot(actors: Record<string, Actor>, ids: Ids): Promise<Record<string, string>> {
  const { a, b, c } = ids;
  const probes: [string, string, unknown[]][] = [
    ...['hdk_articles', 'hdk_article_versions', 'hdk_article_translations', 'hdk_article_sources', 'hdk_published', 'hdk_article_files', 'hdk_search_documents', 'hdk_error_signatures', 'hdk_signature_orgs', 'hdk_deflection_events', 'hdk_suggest_misses'].map(
      (table) => [`read ${table}`, `select 1 from ${table}`, []] as [string, string, unknown[]],
    ),
    ['insert clients article', `insert into hdk_articles (audience, original_locale) values ('clients', 'ru')`, []],
    ['insert internal article', `insert into hdk_articles (audience, original_locale) values ('internal', 'ru')`, []],
    ['update draft module', `update hdk_articles set module_id = null where article_id = $1`, [c.articleId]],
    ['archive published', `update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [a.articleId]],
    ['widen published internal', `update hdk_articles set audience = 'clients' where article_id = $1`, [b.articleId]],
    ['narrow published clients', `update hdk_articles set audience = 'internal' where article_id = $1`, [a.articleId]],
    ['insert draft version', `insert into hdk_article_versions (article_id, locale, number, doc) values ($1, 'uz', 1, '{"version":1,"blocks":[]}')`, [c.articleId]],
    ['insert published version', `insert into hdk_article_versions (article_id, locale, number, doc, state) values ($1, 'en', 1, '{"version":1,"blocks":[]}', 'published')`, [c.articleId]],
    ['update draft title', `update hdk_article_versions set title = 'Новое' where version_id = $1`, [c.versionId]],
    ['publish draft version', `update hdk_article_versions set state = 'published' where version_id = $1`, [c.versionId]],
    ['insert translation', `insert into hdk_article_translations (article_id, locale) values ($1, 'uz')`, [c.articleId]],
    ['update translation slug', `update hdk_article_translations set slug = 'novoe' where article_id = $1`, [c.articleId]],
    ['set published version', `update hdk_article_translations set published_version_id = draft_version_id where article_id = $1`, [c.articleId]],
    ['insert source', `insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [ids.orgId, c.articleId, ids.ticketId]],
    [
      'insert published copy',
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale) values ($1, $2, 'ru', $3, 'clients', 'Т', '{"version":1,"blocks":[]}', 'т', 't', 'ru')`,
      [c.articleId, c.number, c.versionId],
    ],
    ['update published copy', `update hdk_published set title = 'Другое' where published_id = $1`, [a.publishedId]],
    ['delete published copy', `delete from hdk_published where published_id = $1`, [a.publishedId]],
    ['insert file', `insert into hdk_article_files (article_id, storage_key, file_name, mime, size) values ($1, 'kb/x', 'x.png', 'image/png', 1)`, [c.articleId]],
    ['update file scan', `update hdk_article_files set scan_status = 'clean'`, []],
    ['update search row', `update hdk_search_documents set title = 'Другое' where published_id = $1`, [a.publishedId]],
    ['delete search row', `delete from hdk_search_documents where published_id = $1`, [a.publishedId]],
    [
      'insert search row',
      `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience) values ($1, $2, 'article', 'solution', 'en', 'T', 't', 'internal')`,
      [b.publishedId, b.articleId],
    ],
  ];
  const out: Record<string, string> = {};
  for (const [who, actor] of Object.entries(actors)) for (const [name, sql, params] of probes) out[`${who}: ${name}`] = await probe(actor, sql, params);
  return out;
}

// Свой предел: тест откатывает схему базы воркера, обрыв по пределу набора 30 с под нагрузкой оставлял её старой и ронял следующие файлы (план AU2, И3-4).
test('migration puts internal solutions into Internal and clients solutions into For clients; content and rights of five roles are unchanged', async () => {
  await dropMigratedObjects();
  await upTo('0144');
  const f = await seedTwoOrgs();
  const actors: Record<string, Actor> = {
    agent_l1: (await staffWithRole('agent_l1')).actor,
    agent_l2: (await staffWithRole('agent_l2')).actor,
    care: (await staffWithRole('care')).actor,
    product: (await staffWithRole('product')).actor,
    admin: (await staffWithRole('admin')).actor,
    system: SYSTEM,
    client: f.aUser.actor,
  };
  const m1 = (await q(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад", "uz": "Ombor", "en": "Warehouse"}') returning module_id`))[0].module_id as string;
  const m2 = (await q(`insert into hdr_product_modules (code, name) values ('orders', '{"ru": "Заказы"}') returning module_id`))[0].module_id as string;
  const a = await article({ audience: 'clients', moduleId: m1, published: true, counters: true });
  const b = await article({ audience: 'internal', moduleId: m2, published: true });
  const c = await article({ audience: 'clients', moduleId: null, published: false });
  const d = await article({ audience: 'clients', moduleId: m1, published: true, archived: true, counters: true });
  // Источник, файл, сигнатура, исход подсказки и привязка обращения к решению.
  await q(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, a.articleId, f.tickets.aOrg.ticketId]);
  await q(`insert into hdk_article_files (article_id, storage_key, file_name, mime, size) values ($1, 'kb/1', 'a.png', 'image/png', 10)`, [a.articleId]);
  const sig = (await q(`insert into hdk_error_signatures (article_id, signature) values ($1, repeat('b', 32)) returning signature_id`, [a.articleId]))[0].signature_id;
  await q(`insert into hdk_signature_orgs (org_id, signature_id) values ($1, $2)`, [f.orgA.orgId, sig]);
  await q(`insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids, outcome) values ($1, $2, uuidv7(), repeat('f', 64), $3, 'helped')`, [
    f.orgA.orgId,
    f.aUser.userId,
    [a.articleId],
  ]);
  await q(`update hdt_tickets set solution_id = $2 where ticket_id = $1`, [f.tickets.aOrg.ticketId, a.articleId]);
  const ids: Ids = { a, b, c, ticketId: f.tickets.aOrg.ticketId, orgId: f.orgA.orgId };

  const columnsBefore = await snapshotColumns();
  const contentBefore = await contentSnapshot(columnsBefore);
  const rightsBefore = await rightsSnapshot(actors, ids);
  // Права сверяются до миграции 0163: она по решению владельца меняет уровни ролей на ТЗ 18.5 (решения 0220, п. 2, и
  // 0211; product пишет "Для клиентов"), это проверяет kb-role-levels.test.ts. Остальные миграции применяются после.
  await upTo('0163');
  expect(await contentSnapshot(columnsBefore)).toEqual(contentBefore);
  expect(await rightsSnapshot(actors, ids)).toEqual(rightsBefore);
  await migrate();
  const rightsMigrated = await rightsSnapshot(actors, ids);

  // Пространство по аудитории; раздела пока нет; копия и индекс в пространстве статьи.
  const [clients, internal] = [await space('clients'), await space('internal')];
  const placed = await q(`select number, space_id, section_id, space_max_audience from hdk_articles order by number`);
  expect(placed).toEqual([
    { number: String(a.number), space_id: clients, section_id: null, space_max_audience: 'clients' },
    { number: String(b.number), space_id: internal, section_id: null, space_max_audience: 'internal' },
    { number: String(c.number), space_id: clients, section_id: null, space_max_audience: 'clients' },
    { number: String(d.number), space_id: clients, section_id: null, space_max_audience: 'clients' },
  ]);
  expect(await q(`select article_id, space_id, section_id from hdk_published order by article_number`)).toEqual([
    { article_id: a.articleId, space_id: clients, section_id: null },
    { article_id: b.articleId, space_id: internal, section_id: null },
  ]);
  expect(await q(`select ref_id, space_id from hdk_search_documents order by title, ref_id`)).toEqual(
    [
      { ref_id: a.articleId, space_id: clients },
      { ref_id: b.articleId, space_id: internal },
    ].sort((x, y) => x.ref_id.localeCompare(y.ref_id)),
  );

  // Разделы модулей (решение 0188, пункт 6): команда hub kb:distribute от имени системы.
  const first = await distributeToModuleSections(SYSTEM);
  expect(first).toEqual({ sectionsCreated: 4, placed: { clients: 2, internal: 1 }, alreadyDistributed: [] });
  const sections = await q(
    `select s.space_id, s.module_id, s.parent_id, jsonb_object_agg(t.locale, t.name order by t.locale) as names
       from hdk_sections s join hdk_section_translations t using (section_id) group by s.section_id order by s.space_id, s.module_id`,
  );
  expect(sections).toEqual(
    [
      { space_id: clients, module_id: m1, parent_id: null, names: { en: 'Warehouse', ru: 'Склад', uz: 'Ombor' } },
      { space_id: clients, module_id: m2, parent_id: null, names: { ru: 'Заказы' } },
      { space_id: internal, module_id: m1, parent_id: null, names: { en: 'Warehouse', ru: 'Склад', uz: 'Ombor' } },
      { space_id: internal, module_id: m2, parent_id: null, names: { ru: 'Заказы' } },
    ].sort((x, y) => (x.space_id + x.module_id).localeCompare(y.space_id + y.module_id)),
  );
  const sectionOf = async (spaceId: string, moduleId: string) => (await q(`select section_id from hdk_sections where space_id = $1 and module_id = $2`, [spaceId, moduleId]))[0].section_id as string;
  expect(await q(`select number, section_id from hdk_articles order by number`)).toEqual([
    { number: String(a.number), section_id: await sectionOf(clients, m1) },
    { number: String(b.number), section_id: await sectionOf(internal, m2) },
    { number: String(c.number), section_id: null },
    { number: String(d.number), section_id: await sectionOf(clients, m1) },
  ]);
  // Копия получила раздел каскадом; адрес /help/a/{номер}-{slug} и остальное содержимое прежние.
  expect((await q(`select section_id from hdk_published where article_id = $1`, [a.articleId]))[0].section_id).toBe(await sectionOf(clients, m1));
  expect(await contentSnapshot(columnsBefore, true)).toEqual(
    Object.fromEntries(
      Object.entries(contentBefore).map(([table, rows]) => [
        table,
        table === 'hdk_articles' || table === 'hdk_published' ? rows.map((r) => ({ row: Object.fromEntries(Object.entries((r as { row: Record<string, unknown> }).row).filter(([k]) => k !== 'modified_on' && k !== 'modified_by')) })) : rows,
      ]),
    ),
  );
  expect((await q(`select diff from hdc_audit_log where action = 'kb.spaces_distributed'`)).map((r) => r.diff)).toEqual([{ modules: 2, sectionsCreated: 4, placed: { clients: 2, internal: 1 } }]);
  // Повторный запуск разделов не дублирует: пространства уже разложены (решение 0199).
  expect(await distributeToModuleSections(SYSTEM)).toEqual({ sectionsCreated: 0, placed: { clients: 0, internal: 0 }, alreadyDistributed: ['clients', 'internal'] });
  // Распределение по разделам прав не меняет (сверка с правами после всех миграций, включая 0163).
  expect(await rightsSnapshot(actors, ids)).toEqual(rightsMigrated);
}, 120_000);

test('kb:distribute again does not restore a deleted module section nor place an article left without section; parallel runs give one section per module', async () => {
  const [m1, m2] = [
    (await q(`insert into hdr_product_modules (code, name) values ('stock', '{"ru": "Склад"}') returning module_id`))[0].module_id as string,
    (await q(`insert into hdr_product_modules (code, name) values ('orders', '{"ru": "Заказы"}') returning module_id`))[0].module_id as string,
  ];
  const kept = await article({ audience: 'clients', moduleId: m1, published: true });
  // Два запуска одновременно: каждое пространство раскладывает один из них, разделов модуля по одному.
  const runs = await Promise.all([distributeToModuleSections(SYSTEM), distributeToModuleSections(SYSTEM)]);
  expect(runs.map((r) => r.sectionsCreated).reduce((x, y) => x + y)).toBe(4);
  expect(runs.flatMap((r) => r.alreadyDistributed).sort()).toEqual(['clients', 'internal']);
  expect(await q(`select space_id, module_id, count(*)::int as n from hdk_sections where module_id is not null group by 1, 2 having count(*) > 1`)).toEqual([]);
  // Второй запуск ждёт отметки первого и пропускает оба пространства: строка журнала одна.
  expect((await q(`select count(*)::int as n from hdc_audit_log where action = 'kb.spaces_distributed'`))[0].n).toBe(1);
  // Управляющий удалил пустой раздел модуля, автор нарочно оставил решение без раздела.
  const clients = await space('clients');
  await q(`delete from hdk_sections where space_id = $1 and module_id = $2`, [clients, m2]);
  await q(`update hdk_articles set section_id = null where article_id = $1`, [kept.articleId]);
  expect(await distributeToModuleSections(SYSTEM)).toEqual({ sectionsCreated: 0, placed: { clients: 0, internal: 0 }, alreadyDistributed: ['clients', 'internal'] });
  expect(await q(`select 1 from hdk_sections where space_id = $1 and module_id = $2`, [clients, m2])).toEqual([]);
  expect((await q(`select section_id from hdk_articles where article_id = $1`, [kept.articleId]))[0].section_id).toBeNull();
  // Второй раздел того же модуля верхнего уровня база не даёт создать.
  await expect(q(`insert into hdk_sections (space_id, module_id) values ($1, $2)`, [clients, m1])).rejects.toThrow(/hdk_sections_u3/);
  await q(`insert into hdk_sections (space_id, module_id, parent_id) select space_id, $2, section_id from hdk_sections where space_id = $1 and module_id = $2`, [clients, m1]);
});

test('audience toggle moves the article between For clients and Internal in one transaction with one audit row', async () => {
  await seedTwoOrgs();
  const moduleId = (await q(`insert into hdr_product_modules (code, name) values ('stock', '{"ru": "Склад"}') returning module_id`))[0].module_id as string;
  const draft = await article({ audience: 'clients', moduleId, published: false });
  const published = await article({ audience: 'clients', moduleId, published: true });
  await distributeToModuleSections(SYSTEM);
  const [clients, internal] = [await space('clients'), await space('internal')];
  const sectionIn = async (spaceId: string) => (await q(`select section_id from hdk_sections where space_id = $1 and module_id = $2`, [spaceId, moduleId]))[0].section_id as string;
  const l1 = staffCtx(await staffWithRole('agent_l1'));
  const l2 = staffCtx(await staffWithRole('agent_l2'));

  await saveSolutionMeta(l1, { number: draft.number, moduleId, audience: 'internal' });
  expect((await q(`select space_id, section_id, audience from hdk_articles where article_id = $1`, [draft.articleId]))[0]).toEqual({ space_id: internal, section_id: await sectionIn(internal), audience: 'internal' });
  const rows = await q(`select action, diff from hdc_audit_log where object_id = $1 order by created_on`, [draft.articleId]);
  expect(rows).toEqual([
    {
      action: 'solution.audience_changed',
      diff: { number: draft.number, from: 'clients', to: 'internal', fromSpace: clients, toSpace: internal, fromSection: await sectionIn(clients), toSection: await sectionIn(internal) },
    },
  ]);

  // Опубликованное: сузить может автор, копия и индекс идут следом; открыть снова клиентам только публикующий.
  await saveSolutionMeta(l1, { number: published.number, moduleId, audience: 'internal' });
  expect(await q(`select space_id, audience from hdk_published where article_id = $1`, [published.articleId])).toEqual([{ space_id: internal, audience: 'internal' }]);
  expect(await q(`select space_id, audience from hdk_search_documents where ref_id = $1`, [published.articleId])).toEqual([{ space_id: internal, audience: 'internal' }]);
  await expect(saveSolutionMeta(l1, { number: published.number, moduleId, audience: 'clients' })).rejects.toMatchObject({ code: 'forbidden' });
  await saveSolutionMeta(l2, { number: published.number, moduleId, audience: 'clients' });
  expect(await q(`select space_id, section_id from hdk_published where article_id = $1`, [published.articleId])).toEqual([{ space_id: clients, section_id: await sectionIn(clients) }]);
  // Аудиторию public сотрудник метаданными не ставит: у статьи, которая ещё не публичная, это "нет прав" (решения 0212,
  // п. 11, и 0217, п. 6; публичной её делает только публикующий флагом makePublic). Статья остаётся "Для клиентов".
  await expect(saveSolutionMeta(l2, { number: published.number, moduleId, audience: 'public' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await q(`select audience from hdk_articles where article_id = $1`, [published.articleId])).toEqual([{ audience: 'clients' }]);
});

test('drafts from candidate, code and AI staff land in Internal, from ticket in For clients', async () => {
  const f = await seedTwoOrgs();
  const [clients, internal] = [await space('clients'), await space('internal')];
  const spaceOf = async (number: number) => (await q(`select space_id from hdk_articles where number = $1`, [number]))[0].space_id as string;
  const l1 = await staffWithRole('agent_l1');
  const fromCandidate = await withActor(l1.actor, (tx) =>
    createSolutionFromCandidateTx(tx, l1.actor, { locale: 'ru', title: 'Из кандидата', problem: 'Текст', steps: ['Шаг'], moduleId: null, sources: [{ ticketId: f.tickets.aOrg.ticketId, orgId: f.orgA.orgId }] }, LABELS, newId),
  );
  expect(await spaceOf(fromCandidate.number)).toBe(internal);
  const token = await seedAgentToken({ tools: ['draft_solution'] });
  const fromAgent = await withActor(token.actor, (tx) => createSolutionDraftFromAgentTx(tx, token.actor, { title: 'От AI-сотрудника', body: 'Текст', locale: 'ru', moduleId: null, revisesArticleId: null, sources: [] }));
  expect(await spaceOf(fromAgent.number)).toBe(internal);
  // Другое обращение: из aOrg уже вырос черновик кандидата, и функция вернула бы его.
  await q(`update hdt_tickets set status = 'resolved' where ticket_id = $1`, [f.tickets.bOrg.ticketId]);
  const fromTicket = await createSolutionFromTicket(staffCtx(f.l1), { number: f.tickets.bOrg.number }, () => LABELS, newId);
  expect(fromTicket.created).toBe(true);
  expect(await spaceOf(fromTicket.number)).toBe(clients);
  // Черновик из записи каталога ошибок создаёт та же функция createDraftTx с аудиторией internal, что и кандидат.
});

test('moving a published article to a space with lower max audience narrows nothing silently: refused until audience is narrowed', async () => {
  await seedTwoOrgs();
  const published = await article({ audience: 'clients', moduleId: null, published: true });
  // Публикующий во всех трёх пространствах: Customer Care (agent_l2 в Справке с K2 рецензент, решение 0211).
  const l2 = staffCtx(await staffWithRole('care'));
  await expect(saveSolutionMeta(l2, { number: published.number, moduleId: null, audience: 'clients', spaceCode: 'internal' })).rejects.toMatchObject({ code: 'conflict' });
  await expect(pools.root.query(`update hdk_articles set space_id = $2 where article_id = $1`, [published.articleId, await space('internal')])).rejects.toThrow(/hdk_articles_c11/);
  expect((await q(`select audience, space_id from hdk_published where article_id = $1`, [published.articleId]))[0]).toEqual({ audience: 'clients', space_id: await space('clients') });
  // Сначала сузить аудиторию: тогда перенос проходит, копия и индекс закрыты от клиентов в той же строке.
  await saveSolutionMeta(l2, { number: published.number, moduleId: null, audience: 'internal', spaceCode: 'internal' });
  expect((await q(`select audience, space_id from hdk_published where article_id = $1`, [published.articleId]))[0]).toEqual({ audience: 'internal', space_id: await space('internal') });
  // В Справку (до public) статья для клиентов переносится явно: аудитория не шире пространства.
  await saveSolutionMeta(l2, { number: published.number, moduleId: null, audience: 'clients', spaceCode: 'help' });
  expect((await q(`select audience, space_id from hdk_published where article_id = $1`, [published.articleId]))[0]).toEqual({ audience: 'clients', space_id: await space('help') });
  const audit = await q(`select action from hdc_audit_log where object_id = $1 order by created_on`, [published.articleId]);
  expect(audit.map((r) => r.action)).toEqual(['solution.audience_changed', 'solution.audience_changed']);
});
