import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { setLogSinkForTests } from '@/lib/log';
import {
  COLLECTION_SCHEMAS, getSearchReader, reconcileCollection, reindexCollection, runSearchSync, searchCounters,
  type SearchCollection, type SearchIndexWriter, SearchWriteError,
} from '@/modules/hdc/api';
import { stemsMarkOf } from '@/modules/hdc/search/collections';
import { createPostgresReader } from '@/modules/hdc/search/postgres';
import { createStubSearch, MemoryJobQueue, setJobQueueForTests, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { searchSolutions } from '@/modules/hdk/api/suggest';
import { typesenseWords } from '@/modules/hdk/core/word-search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { listTickets, setTicketVisibility } from '@/modules/hdt/api';
import { listQueue } from '@/modules/hdt/api/agent';
import { clientTextSearch } from '@/modules/hdt/core/text-search';
import { setMemberState } from '@/modules/hdu/api/members';
import { resolveClient } from '@/modules/hdu/api/orgs';
import { directoryOrgIds, directoryPersonIds } from '@/modules/hdu/core/directory-search';
import { registerSearch } from '@/worker/search';
import { clientCtx, clientSession, reload, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { liveSearch, master, typesenseSkip } from './helpers/search';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

// Индекс поиска и синхронизация (план W6, задача 3, решения 1, 10, 11, 12; "На что смотреть", пункты 3 и 5): строка
// очереди пишется в транзакции изменения, откат её не оставляет, неиндексируемая колонка её не пишет; клиент очередь
// не читает; повторы схлопываются; состав документов без заметок клиента, адресов, имён авторов и черновиков;
// архив, сужение аудитории, отклонение и объединение убирают документ; сбой оставляет строку с кодом.

registerSearch();
let f: Fixture;
let stub: StubSearch;
const queue = () => pools.root.query(`select entity_kind, entity_id, op, attempts, last_error_code from hdc_search_outbox order by outbox_id`).then((r) => r.rows);
const docsOf = (collection: Parameters<StubSearch['documents']>[0]) => stub.documents(collection);

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = createStubSearch();
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  setSearchForTests(null);
  setSearchKeysForTests(null);
  setEmbedderForTests(null);
  setJobQueueForTests(null);
  setLogSinkForTests(null);
});

async function connectIndex() {
  const live = await liveSearch();
  setSearchForTests(live.reader, live.writer);
  setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
  return live.writer;
}

// К моменту смены псевдонима копия v2 уже залита, а изменения успели попасть только в v1.
// Проверяем результат чтения v2 до того, как reindexCollection начнёт сверку с базой.
async function reindexDuringChange(
  writer: SearchIndexWriter, collection: SearchCollection, change: () => Promise<void>,
  inspect: (previous: Awaited<ReturnType<SearchIndexWriter['exportDocs']>>) => Promise<void>,
) {
  const old = await writer.aliasTarget(collection);
  expect(old).toBe(`hub_${collection}_v1`);
  let previous: Awaited<ReturnType<SearchIndexWriter['exportDocs']>> | undefined;
  const switching: SearchIndexWriter = {
    ...writer,
    async switchAlias(kind, target) {
      await change();
      expect(await runSearchSync(system, writer)).toMatchObject({ failed: 0 });
      expect(await queue()).toEqual([]);
      previous = await writer.exportDocs(kind);
      await writer.switchAlias(kind, target);
      await inspect(previous);
    },
  };
  const result = await reindexCollection(system, switching, collection);
  expect(await writer.aliasTarget(collection)).toBe(`hub_${collection}_v2`);
  return { ...result, previous };
}

test('строка очереди в транзакции изменения: откат не пишет, неиндексируемая колонка не пишет', async () => {
  await pools.root.query(`delete from hdc_search_outbox`);
  const ticketId = f.tickets.aOrg.ticketId;
  await expect(
    withActor(f.l1.actor, async (tx) => {
      await tx.execute(sql`update hdt_tickets set title = 'Новая тема' where ticket_id = ${ticketId}`);
      throw new Error('откат');
    }),
  ).rejects.toThrow('откат');
  expect(await queue()).toEqual([]);
  await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set priority = 'p3' where ticket_id = $1`, [ticketId]));
  expect(await queue()).toEqual([]);
  await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set title = 'Новая тема' where ticket_id = $1`, [ticketId]));
  expect(await queue()).toEqual([{ entity_kind: 'ticket', entity_id: ticketId, op: 'upsert', attempts: 0, last_error_code: null }]);
});

test.each(['visibility', 'author_id'] as const)('SRCH1: изменение только %s ставит в очередь одно обращение, повтор без изменения пропускается', async (field) => {
  const { ticketId } = f.tickets.aPrivate;
  await pools.root.query('delete from hdc_search_outbox');
  for (let i = 0; i < 2; i++) {
    if (field === 'visibility') {
      await pools.root.query("update hdt_tickets set visibility = 'org' where ticket_id = $1", [ticketId]);
    } else {
      await pools.root.query('update hdt_tickets set author_id = $2 where ticket_id = $1', [ticketId, f.aUser.userId]);
    }
    expect(await queue()).toMatchObject([{ entity_kind: 'ticket', entity_id: ticketId, op: 'upsert', attempts: 0 }]);
  }
});

test('строка, записанная в ту же миллисекунду, берётся сразу: время попытки сравнивается часами базы, а не процесса', async () => {
  await pools.root.query(`delete from hdc_search_outbox`);
  await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set title = 'Тема в ту же миллисекунду' where ticket_id = $1`, [f.tickets.aOrg.ticketId]));
  // Время строки в микросекундах; Date процесса знает только миллисекунды и на быстрой машине отстаёт на доли мс.
  const at = (await pools.root.query(`select (extract(epoch from next_attempt_on) * 1000)::float8 as ms from hdc_search_outbox`)).rows[0].ms as number;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(Math.floor(at)));
  try {
    expect(await runSearchSync(system, stub)).toMatchObject({ written: 1 });
  } finally {
    vi.useRealTimers();
  }
  expect(docsOf('tickets').map((d) => d.title_ru)).toEqual(['Тема в ту же миллисекунду']);
});

test('клиент и сотрудник очередь не читают и не меняют; система читает', async () => {
  const count = async (actor: Parameters<typeof asActor>[1]) => (await asActor(pools.app, actor, (c) => c.query(`select count(*)::int as n from hdc_search_outbox`))).rows[0].n;
  expect(await count(f.aUser.actor)).toBe(0);
  expect(await count(f.l1.actor)).toBe(0);
  expect(await count(system)).toBeGreaterThan(0);
  const deleted = await asActor(pools.app, f.aUser.actor, (c) => c.query(`delete from hdc_search_outbox`));
  expect(deleted.rowCount).toBe(0);
});

test('обращения и переписка: состав документа, повторы схлопываются, удаление уносит переписку', async () => {
  await pools.root.query(`delete from hdc_search_outbox`);
  const { ticketId, number } = f.tickets.aOrg;
  for (const title of ['Раз', 'Два', 'Накладная не печатается'])
    await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set title = $2 where ticket_id = $1`, [ticketId, title]));
  await asActor(pools.app, f.l1.actor, (c) =>
    c.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'внутренняя заметка про склад', true)`, [
      f.orgA.orgId,
      ticketId,
      f.l1.userId,
    ]),
  );
  const result = await runSearchSync(system, stub);
  expect(result).toMatchObject({ written: 2, failed: 0 });
  expect(await queue()).toEqual([]);
  const [doc] = docsOf('tickets');
  expect(Object.keys(doc!).sort()).toEqual(['author_id', 'content_hash', 'created_on', 'description_fold', 'description_ru', 'id', 'number', 'org_id', 'org_visibility', 'title_fold', 'title_ru', 'version', 'visibility']);
  expect(doc).toMatchObject({ id: ticketId, org_id: f.orgA.orgId, org_visibility: `o${f.orgA.orgId.replaceAll('-', '')}`, number, title_ru: 'Накладная не печатается', title_fold: 'nakladnaya ne pechataesya' });
  // Ни автора, ни названия организации, ни адресов.
  const all = JSON.stringify(stub.documents('tickets'));
  for (const secret of [f.aUser.name, f.orgA.name, '@']) expect(all).not.toContain(secret);
  const texts = docsOf('ticket_texts');
  expect(texts).toHaveLength(1);
  expect(texts[0]).toMatchObject({ ticket_id: ticketId, org_id: f.orgA.orgId, is_internal: true, body_ru: 'внутренняя заметка про склад' });
  expect(texts[0]!.id.startsWith(`${ticketId}_`)).toBe(true);
  // Удалённое обращение уносит документ и переписку.
  await stub.upsert('ticket_texts', [{ id: `${f.tickets.bOrg.ticketId}_x`, ticket_id: f.tickets.bOrg.ticketId, org_id: f.orgB.orgId, is_internal: false, version: 1 }]);
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`insert into hdc_search_outbox (entity_kind, entity_id, op) values ('ticket', $1, 'delete')`, ['00000000-0000-7000-8000-00000000dead']);
  await stub.upsert('tickets', [{ id: '00000000-0000-7000-8000-00000000dead', org_id: f.orgA.orgId, number: 1, created_on: 1, version: 1 }]);
  await stub.upsert('ticket_texts', [{ id: '00000000-0000-7000-8000-00000000dead_m', ticket_id: '00000000-0000-7000-8000-00000000dead', org_id: f.orgA.orgId, is_internal: true, version: 1 }]);
  await runSearchSync(system, stub);
  expect(docsOf('tickets').map((d) => d.id)).toEqual([ticketId]);
  expect(docsOf('ticket_texts').map((d) => d.ticket_id).sort()).toEqual([ticketId, f.tickets.bOrg.ticketId].sort());
});

describe('решения и идеи', () => {
  let moduleId: string;
  beforeEach(async () => {
    moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('srch-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
    await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
    await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
  });
  let serial = 0;
  const newId = () => `srch${String(++serial).padStart(8, '0')}`;
  const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
  const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
  async function draft(title: string, audience: 'clients' | 'internal') {
    return createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, doc: { version: 1, blocks: [p(newId(), 'Остаток не сходится'), step(newId(), 'Откройте склад и проверьте остаток')] } });
  }
  async function publish(number: number) {
    const state = await solutionEditorState(staffCtx(f.l1), { number });
    const l2 = staffCtx(await staffWithRole('agent_l2'));
    expect((await publishSolution(l2, { number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
    return l2;
  }

  test('черновик не попадает; опубликованное попадает с аудиторией; архив убирает документ', async () => {
    const created = await draft('Остаток склада не сходится', 'clients');
    await runSearchSync(system, stub);
    expect(docsOf('solutions')).toEqual([]);
    const l2 = await publish(created.number);
    await runSearchSync(system, stub);
    const docs = docsOf('solutions');
    expect(docs.map((d) => [d.id, d.audience, d.title_ru])).toEqual([[`${created.articleId}_ru`, 'clients', 'Остаток склада не сходится']]);
    expect(docs[0]!.body_ru).toContain('Откройте склад');
    expect(docs[0]!.module_ids).toEqual([moduleId]);
    await archiveSolution(l2, { number: created.number });
    await runSearchSync(system, stub);
    expect(docsOf('solutions')).toEqual([]);
  });

  test.skipIf(typesenseSkip !== null)('SRCH1: снятое с публикации во время перестроения решение не попадает к клиенту даже до сверки', async () => {
    const writer = await connectIndex();
    const text = 'Пересчёт остатков склада';
    const created = await draft(text, 'clients');
    const l2 = await publish(created.number);
    setEmbedderForTests(createStubEmbedder());
    await runIndexJob(system, { articleId: created.articleId });
    await runSearchSync(system, writer);
    // Недоступная векторизация запроса оставляет только словесную выдачу.
    setEmbedderForTests({ name: 'stub', dimensions: 1024, embed: async () => { throw new Error('нет векторов'); } });
    const actor = f.aUser.actor;
    const suggest = () => searchSolutions(actor, { text, signature: null, moduleId: null, locale: 'ru', audiences: ['clients'] });
    expect(await suggest()).toMatchObject({ mode: 'words', items: [{ number: created.number }] });
    const result = await reindexDuringChange(writer, 'solutions', async () => {
      await archiveSolution(l2, { number: created.number });
    }, async () => {
      expect(await typesenseWords(actor, 'solutions', text, ['ru'])).toMatchObject([{ refId: created.articleId }]);
      expect((await suggest()).items).toEqual([]);
    });
    expect(result.previous?.size).toBe(0);
    expect(await writer.exportDocs('solutions')).toEqual(result.previous);
    expect(await typesenseWords(actor, 'solutions', text, ['ru'])).toEqual([]);
    expect(await reconcileCollection(system, writer, 'solutions')).toMatchObject({ indexed: 0, drift: 0 });
    expect(await queue()).toEqual([]);
  });

  test('сужение аудитории до internal меняет документ: ключ клиента его больше не отдаёт', async () => {
    const created = await draft('Внутреннее про склад', 'clients');
    await publish(created.number);
    await runSearchSync(system, stub);
    await pools.root.query(`update hdk_articles set audience = 'internal' where article_id = $1`, [created.articleId]);
    await runSearchSync(system, stub);
    expect(docsOf('solutions').map((d) => d.audience)).toEqual(['internal']);
  });

  test('идеи: на модерации нет, опубликованная есть без автора и организации, отклонение и объединение убирают', async () => {
    const pending = await addIdea(f.orgB.orgId, f.bUser, 'pending_review', { title: 'Печать накладных пачкой' });
    const target = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных одной кнопкой' });
    await runSearchSync(system, stub);
    expect(docsOf('ideas').map((d) => d.idea_id)).toEqual([target.ideaId]);
    const doc = docsOf('ideas')[0]!;
    expect(Object.keys(doc).sort()).toEqual(['body_fold', 'body_ru', 'content_hash', 'id', 'idea_id', 'locale', 'status', 'title_fold', 'title_ru', 'version']);
    expect(JSON.stringify(doc)).not.toContain(f.bUser.name);
    await pools.root.query(`update hdi_ideas set status = 'open' where idea_id = $1`, [pending.ideaId]);
    await runSearchSync(system, stub);
    expect(docsOf('ideas').map((d) => d.idea_id).sort()).toEqual([pending.ideaId, target.ideaId].sort());
    await pools.root.query(`update hdi_ideas set status = 'merged', merged_into_id = $2 where idea_id = $1`, [pending.ideaId, target.ideaId]);
    await runSearchSync(system, stub);
    expect(docsOf('ideas').map((d) => d.idea_id)).toEqual([target.ideaId]);
    await pools.root.query(`update hdi_ideas set status = 'declined', decline_reason = 'дубль' where idea_id = $1`, [target.ideaId]);
    await runSearchSync(system, stub);
    expect(docsOf('ideas')).toEqual([]);
  });
});

test('организации и люди без адресов почты; у людей только имя (минимум данных, замечание M1 проверки)', async () => {
  await runSearchSync(system, stub);
  const orgs = docsOf('orgs');
  expect(orgs.map((o) => o.name).sort()).toEqual(expect.arrayContaining([f.orgA.name, f.orgB.name]));
  const people = docsOf('people');
  expect(people.find((p) => p.id === f.l1.userId)).toMatchObject({ name: f.l1.name });
  expect(JSON.stringify(people)).not.toMatch(/@/);
  for (const doc of people) expect(Object.keys(doc).sort().join(',')).toBe('content_hash,id,name,name_codes,name_fold,version');
});

test('сбой записи оставляет строку с кодом и паузой; после пятого сбоя строка не берётся', async () => {
  await pools.root.query(`delete from hdc_search_outbox`);
  await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set title = 'Сбой' where ticket_id = $1`, [f.tickets.aOrg.ticketId]));
  const broken: SearchIndexWriter = { ...stub, upsert: async () => { throw new SearchWriteError('http_503'); } };
  const events: string[] = [];
  setLogSinkForTests((_level, event, fields) => events.push(`${event} ${JSON.stringify(fields)}`));
  // Для имитации повторов берём время первой попытки из БД. У Date процесса
  // точность до миллисекунды, а next_attempt_on записан с микросекундами.
  const { rows: [attempt] } = await pools.root.query<{ at: Date }>(
    `select date_trunc('milliseconds', next_attempt_on) + interval '1 millisecond' as at
       from hdc_search_outbox where entity_kind = 'ticket' and entity_id = $1`, [f.tickets.aOrg.ticketId],
  );
  if (!attempt) throw new Error('Нет попытки индексации тестового обращения');
  const now = attempt.at;
  expect(await runSearchSync(system, broken, { now })).toMatchObject({ failed: 1, dropped: 0 });
  expect(await queue()).toEqual([{ entity_kind: 'ticket', entity_id: f.tickets.aOrg.ticketId, op: 'upsert', attempts: 1, last_error_code: 'http_503' }]);
  // Пауза 10 секунд: сразу строка не берётся.
  expect(await runSearchSync(system, broken, { now })).toMatchObject({ failed: 0 });
  for (let i = 1; i < 5; i++) await runSearchSync(system, broken, { now: new Date(now.getTime() + i * 3_600_000) });
  expect((await queue())[0]).toMatchObject({ attempts: 5 });
  expect(await runSearchSync(system, broken, { now: new Date(now.getTime() + 10 * 3_600_000) })).toMatchObject({ failed: 0 });
  expect(events.some((e) => e.startsWith('search.sync_failed') && e.includes('"dropped":1'))).toBe(true);
  // В событии нет текста и идентификаторов.
  expect(events.join('\n')).not.toContain('Сбой');
  expect(events.join('\n')).not.toContain(f.tickets.aOrg.ticketId);
});

test('без Typesense (SEARCH_PROVIDER=postgres) очередь очищается', async () => {
  expect((await queue()).length).toBeGreaterThan(0);
  expect((await runSearchSync(system, null)).cleared).toBeGreaterThan(0);
  expect(await queue()).toEqual([]);
});

describe.skipIf(typesenseSkip !== null)(`переиндексация на Typesense${typesenseSkip ? ` (пропущено: ${typesenseSkip})` : ''}`, () => {
  test('SRCH1: старая схема читается с off, после перестроения доступны name_codes и description_fold, включая изменённое имя', async () => {
    const writer = await connectIndex();
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    const collections = ['orgs', 'people', 'tickets'] as const;
    const orgs = (q: string) => directoryOrgIds(f.l1.actor, q);
    const people = (q: string) => directoryPersonIds(f.l1.actor, q);
    const tickets = (q: string) => clientTextSearch(f.aUser.actor, q);
    const checkLegacy = async (name: string) => {
      expect((await orgs('Rupert'))?.ids).toEqual([f.orgA.orgId]);
      expect((await people(name))?.ids).toEqual([f.aUser.userId]);
      expect((await tickets('Накладная'))?.ids).toEqual([f.tickets.aOrg.ticketId]);
      expect((await orgs('Robert'))?.ids).toEqual([]);
      expect((await tickets('nakladnaya'))?.ids).toEqual([]);
    };
    const checkExtended = async () => {
      expect((await people(f.aUser.name))?.ids).toEqual([]);
      expect((await orgs('Robert'))?.ids).toEqual([f.orgA.orgId]);
      expect((await people('Robert'))?.ids).toEqual([f.aUser.userId]);
      expect((await tickets('nakladnaya'))?.ids).toEqual([f.tickets.aOrg.ticketId]);
    };
    try {
      config.SEARCH_EXTENDED_INDEX = 'off';
      // liveSearch создаёт даже v1 по новой схеме. Здесь v1 действительно без полей SRCH1.
      for (const kind of collections) {
        const name = `hub_${kind}_v1`;
        const schema = COLLECTION_SCHEMAS[kind];
        const fields = schema.fields.filter((field) => !['name_codes', 'description_fold', 'org_visibility'].includes(field.name));
        await master('DELETE', `/aliases/hub_${kind}`);
        await writer.dropCollection(name);
        expect((await master('POST', '/collections', { name, ...schema, fields })).status).toBe(201);
        await writer.switchAlias(kind, name);
      }
      await pools.root.query("update hdu_organizations set name = 'Rupert' where org_id = $1", [f.orgA.orgId]);
      await pools.root.query("update hdt_tickets set description = 'Накладная' where ticket_id = $1", [f.tickets.aOrg.ticketId]);
      expect(await runSearchSync(system, writer)).toMatchObject({ failed: 0 });
      await checkLegacy(f.aUser.name);

      const oldOrgs = await writer.exportDocs('orgs');
      const oldTickets = await writer.exportDocs('tickets');
      await reindexCollection(system, writer, 'orgs');
      const changed = await reindexDuringChange(writer, 'people', async () => {
        await pools.root.query('update auth."user" set name = $1 where id = $2', ['Rupert', f.aUser.userId]);
      }, async () => {
        expect((await people(f.aUser.name))?.ids).toEqual([f.aUser.userId]);
      });
      expect(await queue()).toMatchObject([{ entity_kind: 'person', entity_id: f.aUser.userId }]);
      expect(await runSearchSync(system, writer)).toMatchObject({ written: 1, failed: 0 });
      const previous = { orgs: oldOrgs, tickets: oldTickets, people: changed.previous };
      await reindexCollection(system, writer, 'tickets');
      for (const kind of collections) {
        expect(await writer.aliasTarget(kind)).toBe(`hub_${kind}_v2`);
        expect((await reconcileCollection(system, writer, kind)).drift).toBe(0);
        expect(await writer.exportDocs(kind)).toEqual(previous[kind]);
      }
      expect(await queue()).toEqual([]);
      expect((await people('Robert'))?.ids).toEqual([]);
      config.SEARCH_EXTENDED_INDEX = 'on';
      await checkExtended();
      // Сначала выключаем чтение полей, затем возвращаем проверенные версии.
      config.SEARCH_EXTENDED_INDEX = 'off';
      for (const kind of collections) await writer.switchAlias(kind, `hub_${kind}_v1`);
      await checkLegacy('Rupert');
      for (const kind of collections) await writer.switchAlias(kind, `hub_${kind}_v2`);
      config.SEARCH_EXTENDED_INDEX = 'on';
      await checkExtended();
      expect((await searchCounters(system)).fallbacks).toBe(0);
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('SRCH1: ключ расширенного индекса учитывает смену видимости, автора и организации, до записи защищает RLS', async () => {
    const writer = await connectIndex();
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    const { ticketId, number } = f.tickets.aPrivate;
    const admin = await clientCtx(f.aAdmin);
    const a = await clientCtx(f.aUser);
    const q = 'Термопринтер';
    const ids = async (actor = a.actor) => (await clientTextSearch(actor, q))?.ids;
    const sync = async (messages = 0) => {
      const before = (await writer.exportDocs('tickets')).get(ticketId)?.hash;
      const pending = await queue();
      expect(pending.filter(row => row.entity_kind === 'ticket')).toMatchObject([{ entity_id: ticketId }]);
      expect(pending.filter(row => row.entity_kind === 'ticket_text')).toHaveLength(messages);
      expect(await runSearchSync(system, writer)).toMatchObject({ written: 1 + messages, failed: 0 });
      expect((await writer.exportDocs('tickets')).get(ticketId)?.hash).not.toBe(before);
      expect(await queue()).toEqual([]);
    };
    try {
      config.SEARCH_EXTENDED_INDEX = 'on';
      await pools.root.query('update hdt_tickets set title = $2 where ticket_id = $1', [ticketId, q]);
      await runSearchSync(system, writer);
      expect(await ids()).toEqual([]);
      expect(await ids(admin.actor)).toEqual([ticketId]);
      await setTicketVisibility(admin, { number, visibility: 'org' });
      await sync();
      expect(await ids()).toEqual([ticketId]);
      await setTicketVisibility(admin, { number, visibility: 'private' });
      expect(await ids()).toEqual([ticketId]);
      expect((await listTickets(a, { q })).items).toEqual([]);
      await sync();
      expect(await ids()).toEqual([]);
      await pools.root.query('update hdt_tickets set author_id = $2 where ticket_id = $1', [ticketId, a.actor.userId]);
      await sync();
      expect(await ids()).toEqual([ticketId]);
      // Автор остался тем же, но после переноса этого недостаточно для доступа.
      await pools.root.query("update hdt_tickets set org_id = $2, visibility = 'org' where ticket_id = $1", [ticketId, f.orgB.orgId]);
      // Организация меняется каскадом и у сообщения с внутренней заметкой (миграция 0037).
      await sync(2);
      expect(await ids()).toEqual([]);
      expect(await ids(f.bUser.actor)).toEqual([ticketId]);
      expect(await reconcileCollection(system, writer, 'tickets')).toMatchObject({ drift: 0 });
      expect(await reconcileCollection(system, writer, 'ticket_texts')).toMatchObject({ drift: 0 });
      expect(await searchCounters(system)).toMatchObject({ fallbacks: 0, isolationDrops: 0 });
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('SRCH1: перенос обращения и отзыв доступа при переключении, сверка и возврат на актуальную v1', async () => {
    const writer = await connectIndex();
    await runSearchSync(system, writer);
    const { ticketId, number } = f.tickets.aOrg;
    const q = 'грузится';
    const a = await clientCtx(f.aAdmin);
    const b = await clientCtx(f.bUser);
    const session = await clientSession(f.aUser, { activeOrgId: f.orgA.orgId });
    expect(await resolveClient(session)).toMatchObject({ actor: f.aUser.actor });
    const before = await writer.exportDocs('tickets');
    expect(before.size).toBe(5);
    expect((await clientTextSearch(a.actor, q))?.ids).toEqual([ticketId]);
    const denied = async () => {
      expect(await resolveClient(await reload(session))).toEqual({ denied: 'no_organization' });
      const found = await listTickets(a, { q });
      expect(found).toMatchObject({ searchLimited: false, searchTooShort: false, items: [] });
      expect(found.searchBasic).toBeUndefined();
    };
    const rebuilt = await reindexDuringChange(writer, 'tickets', async () => {
      await pools.root.query('update hdt_tickets set org_id = $2 where ticket_id = $1', [ticketId, f.orgB.orgId]);
      await setMemberState({ ctx: a }, { userId: f.aUser.userId, state: 'passive' });
    }, async () => {
      // Ключ ещё находит чужой ID. В ответе портала его нет, при пустой очереди срабатывает сигнал.
      expect((await clientTextSearch(a.actor, q))?.ids).toEqual([ticketId]);
      await denied();
      expect((await searchCounters(system)).isolationDrops).toBe(1);
    });
    expect(rebuilt.documents).toBe(5);
    expect(rebuilt.previous?.get(ticketId)?.hash).not.toBe(before.get(ticketId)?.hash);
    expect(await queue()).toMatchObject([{ entity_kind: 'ticket', entity_id: ticketId }]);
    await denied();
    // Пока ожидается обновление, повторного сигнала нет.
    expect((await searchCounters(system)).isolationDrops).toBe(1);
    const reader = getSearchReader();
    setSearchForTests(createPostgresReader(), writer);
    expect(await resolveClient(await reload(session))).toEqual({ denied: 'no_organization' });
    expect(await listTickets(a, { q })).toMatchObject({ searchBasic: true, searchLimited: false, items: [] });
    expect(await listTickets(b, { q })).toMatchObject({ searchBasic: true, items: [{ number }] });
    expect(await runSearchSync(system, writer)).toMatchObject({ written: 1, failed: 0 });
    expect(await reconcileCollection(system, writer, 'tickets')).toMatchObject({ expected: 5, indexed: 5, drift: 0 });
    // Возвращаться на v1 можно только после совпадения всех версий и отпечатков со сверенной v2.
    expect(await writer.exportDocs('tickets')).toEqual(rebuilt.previous);
    setSearchForTests(reader, writer);
    for (const target of [rebuilt.name, 'hub_tickets_v1', rebuilt.name]) {
      if (await writer.aliasTarget('tickets') !== target) await writer.switchAlias('tickets', target);
      expect(await writer.aliasTarget('tickets')).toBe(target);
      await denied();
      expect((await clientTextSearch(a.actor, q))?.ids).toEqual([]);
      expect((await clientTextSearch(b.actor, q))?.ids).toEqual([ticketId]);
      expect(await listTickets(b, { q })).toMatchObject({ items: [{ number }] });
      expect(await listQueue(staffCtx(f.l1), { queue: 'all', q })).toMatchObject({ items: [{ number }] });
    }
    expect(await queue()).toEqual([]);
    expect(await searchCounters(system)).toEqual({ isolationDrops: 1, fallbacks: 0 });
  });

  test('SRCH1: старый курсор после сужения доступа, страницы двух организаций при смене индекса и восстановлении без v1', async () => {
    const writer = await connectIndex();
    const reader = getSearchReader();
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    const q = 'Инвентаризация';
    const a = await clientCtx(f.aUser);
    const b = await clientCtx(f.bUser);
    const page = async (ctx: typeof a, basic: boolean, cursor?: string) => {
      const result = await listTickets(ctx, { q, cursor });
      expect(result).toMatchObject({ searchLimited: false, searchTooShort: false });
      expect(result.searchBasic).toBe(basic ? true : undefined);
      return { numbers: result.items.map(row => row.number), next: result.nextCursor };
    };
    const pages = async (basic: boolean) => {
      const first = await page(a, basic);
      expect(first.numbers).toHaveLength(20);
      expect(first.next).toBeNull();
      const other = await page(b, basic);
      expect(other.numbers).toHaveLength(20);
      expect(other.next).not.toBeNull();
      const last = await page(b, basic, other.next!);
      expect(last.numbers).toHaveLength(1);
      expect(last.next).toBeNull();
      expect(new Set([...first.numbers, ...other.numbers, ...last.numbers]).size).toBe(41);
      return { first, other, last };
    };
    try {
      config.SEARCH_EXTENDED_INDEX = 'off';
      for (const member of [f.aAdmin, f.bAdmin]) {
        await pools.root.query(
          `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
           select $1, $2, 'bug', 'minor', 'p3', 'org', 'Склад', $3, 'ru', 'portal' from generate_series(1, 21)`,
          [member.actor.orgId, member.userId, q],
        );
      }
      expect(await runSearchSync(system, writer)).toMatchObject({ failed: 0 });
      const before = await page(a, false);
      expect(before.next).not.toBeNull();
      const tail = await page(a, false, before.next!);
      expect(tail.numbers).toHaveLength(1);
      const hidden = await pools.root.query<{ ticket_id: string }>('select ticket_id from hdt_tickets where number = $1', [tail.numbers[0]]);
      const hiddenId = hidden.rows[0]!.ticket_id;
      const admin = await clientCtx(f.aAdmin);
      const rebuilt = await reindexDuringChange(writer, 'tickets', async () => {
        await setTicketVisibility(admin, { number: tail.numbers[0], visibility: 'private' });
      }, async (previous) => {
        // При off ключ ограничивает только организацию. Отставание v2 проверяем по отпечатку.
        const currentHash = previous.get(hiddenId)?.hash;
        const staleHash = (await writer.exportDocs('tickets')).get(hiddenId)?.hash;
        expect(currentHash).toBeTruthy();
        expect(staleHash).toBeTruthy();
        expect(staleHash).not.toBe(currentHash);
        expect((await clientTextSearch(a.actor, q))?.ids).toHaveLength(21);
        expect(await page(a, false, before.next!)).toEqual({ numbers: [], next: null });
        expect(await page(a, false)).toEqual({ numbers: before.numbers, next: null });
      });
      expect(await runSearchSync(system, writer)).toMatchObject({ written: 1, failed: 0 });
      expect(await writer.exportDocs('tickets')).toEqual(rebuilt.previous);
      const clean = { expected: 47, indexed: 47, missing: 0, stale: 0, extra: 0, drift: 0 };
      expect(await reconcileCollection(system, writer, 'tickets')).toMatchObject(clean);
      setSearchForTests(createPostgresReader());
      const reference = await pages(true);
      setSearchForTests(reader, writer);
      config.SEARCH_EXTENDED_INDEX = 'on';
      expect((await clientTextSearch(a.actor, q))?.ids).toHaveLength(20);
      expect(await pages(false)).toEqual(reference);

      // Подменяем только возраст v1. Сверка действительно удаляет её из Typesense.
      config.SEARCH_EXTENDED_INDEX = 'off';
      setSearchForTests(createPostgresReader());
      const aged = {
        ...writer,
        listCollections: async () => (await writer.listCollections()).map(c => c.name === 'hub_tickets_v1' ? { ...c, createdAt: 0 } : c),
      };
      expect(await reconcileCollection(system, aged, 'tickets')).toMatchObject(clean);
      expect((await writer.listCollections()).filter(c => c.name.startsWith('hub_tickets_v')).map(c => c.name)).toEqual([rebuilt.name]);
      expect(await pages(true)).toEqual(reference);
      const restored = await reindexCollection(system, writer, 'tickets');
      expect(await writer.aliasTarget('tickets')).toBe('hub_tickets_v3');
      expect(restored.documents).toBe(47);
      expect(await reconcileCollection(system, writer, 'tickets')).toMatchObject(clean);
      expect(await queue()).toEqual([]);
      setSearchForTests(reader, writer);
      config.SEARCH_EXTENDED_INDEX = 'on';
      expect(await pages(false)).toEqual(reference);
      expect(await page(a, false, before.next!)).toEqual({ numbers: [], next: null });
      expect(await searchCounters(system)).toEqual({ fallbacks: 0, isolationDrops: 0 });
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('SRCH1: потеря служебного индекса ограничивает поиск переписки сотрудника, после возврата заметка снова находится', async () => {
    const writer = await connectIndex();
    await runSearchSync(system, writer);
    const q = 'заметка';
    const staff = () => listQueue(staffCtx(f.l1), { queue: 'all', q });
    const client = await clientCtx(f.aUser);
    expect((await staff()).items).toHaveLength(5);
    await master('DELETE', '/aliases/hub_ticket_texts');
    expect(await staff()).toMatchObject({ searchBasic: true, items: [] });
    expect(await listQueue(staffCtx(f.l1), { queue: 'all', q: 'грузится' })).toMatchObject({
      searchBasic: true, items: [{ number: f.tickets.aOrg.number }],
    });
    expect((await clientTextSearch(client.actor, 'грузится'))?.ids).toEqual([f.tickets.aOrg.ticketId]);
    expect(await listTickets(client, { q })).toMatchObject({ searchLimited: false, items: [] });
    await writer.switchAlias('ticket_texts', 'hub_ticket_texts_v1');
    const restored = await staff();
    expect(restored.searchBasic).toBeUndefined();
    expect(restored.items).toHaveLength(5);
    expect(await reconcileCollection(system, writer, 'ticket_texts')).toMatchObject({ expected: 10, drift: 0 });
  });

  test('строит v2, переключает псевдоним, число документов совпадает, аудит без текста', async () => {
    const live = await liveSearch();
    await runSearchSync(system, live.writer);
    const before = await live.writer.exportDocs('tickets');
    const result = await reindexCollection(system, live.writer, 'tickets');
    expect(result).toEqual({ name: 'hub_tickets_v2', documents: 5 });
    expect(await live.writer.aliasTarget('tickets')).toBe('hub_tickets_v2');
    expect([...(await live.writer.exportDocs('tickets')).keys()].sort()).toEqual([...before.keys()].sort());
    const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'search.reindexed'`)).rows;
    expect(audit).toEqual([{ diff: { collection: 'tickets', version: 2, documents: 5 } }]);
  });

  test('версия коллекции хранит отметку словаря, с которым создана; смена словаря без переиндексации отметку не меняет (проверка, B1)', async () => {
    const live = await liveSearch();
    const pairs = [{ word: 'tolovlar', root: 'tolov' }];
    // Коллекции первой версии созданы с пустым словарём.
    expect(await live.writer.stemsMark('solutions')).toBe(stemsMarkOf([]));
    await live.writer.putStems(pairs);
    expect(await live.writer.readStems()).toEqual(pairs);
    expect(await live.writer.stemsMark('solutions')).toBe(stemsMarkOf([]));
    await reindexCollection(system, live.writer, 'solutions', { audit: false });
    expect(await live.writer.aliasTarget('solutions')).toBe('hub_solutions_v2');
    expect(await live.writer.stemsMark('solutions')).toBe(stemsMarkOf(pairs));
    expect(await live.writer.stemsMark('ideas')).toBe(stemsMarkOf([]));
    // Версия, созданная до появления отметок (без метаданных): отметки нет.
    await master('DELETE', '/aliases/hub_ideas');
    await master('DELETE', '/collections/hub_ideas_v1');
    expect(await live.writer.stemsMark('ideas')).toBeNull();
    await master('POST', '/collections', { name: 'hub_ideas_v1', fields: [{ name: 'title_fold', type: 'string', optional: true }] });
    await master('PUT', '/aliases/hub_ideas', { collection_name: 'hub_ideas_v1' });
    expect(await live.writer.stemsMark('ideas')).toBeNull();
  });

  test('сбой заливки: новая версия удаляется, повтор проходит; оставленная прежним сбоем версия не мешает; вторая переиндексация той же коллекции ждёт', async () => {
    const live = await liveSearch();
    await runSearchSync(system, live.writer);
    let fail = true;
    const flaky: SearchIndexWriter = {
      ...live.writer,
      upsert: async (target, docs) => {
        if (typeof target !== 'string' && fail) throw new SearchWriteError('http_503');
        return live.writer.upsert(target, docs);
      },
    };
    await expect(reindexCollection(system, flaky, 'tickets')).rejects.toMatchObject({ code: 'http_503' });
    expect((await live.writer.listCollections()).map((c) => c.name).filter((n) => n.startsWith('hub_tickets_'))).toEqual(['hub_tickets_v1']);
    expect(await live.writer.aliasTarget('tickets')).toBe('hub_tickets_v1');
    // Процесс упал посреди прошлой заливки: коллекция v2 осталась без псевдонима.
    await live.writer.createVersion('tickets', 2);
    fail = false;
    const done = await reindexCollection(system, flaky, 'tickets');
    expect(await live.writer.aliasTarget('tickets')).toBe(done.name);
    expect(done.documents).toBe(5);
    // В createVersion первый запуск уже захватил блокировку и ещё не переключил псевдоним.
    const overlapping: SearchIndexWriter = {
      ...live.writer,
      async createVersion(collection, version) {
        await expect(reindexCollection(system, live.writer, collection)).rejects.toMatchObject({ code: 'reindex_running' });
        expect(await live.writer.aliasTarget(collection)).toBe(done.name);
        return live.writer.createVersion(collection, version);
      },
    };
    const result = await reindexCollection(system, overlapping, 'tickets');
    expect(result).toEqual({ name: 'hub_tickets_v4', documents: 5 });
    expect(await live.writer.aliasTarget('tickets')).toBe(result.name);
  });
});
