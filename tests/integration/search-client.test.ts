import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { getEnv } from '@/env';
import { setLogSinkForTests } from '@/lib/log';
import { scopeFor } from '@/modules/hdc/search/scoped-key';
import { runSearchSync, searchCounters, type SearchIndexWriter, type SearchReader, STOPWORD_SETS } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests, createStubSearch, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/testing';
import { listTickets } from '@/modules/hdt/api';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { searchSolutions } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { runIdeaIndexJob } from '@/modules/hdi/api/jobs';
import { similarIdeas } from '@/modules/hdi/api/similar';
import { listIdeas } from '@/modules/hdi/api/board';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools, system } from './helpers/db';
import { liveSearch, master, typesenseSkip } from './helpers/search';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

// Поиск клиента, подсказка решений и похожие идеи через Typesense (план W6, задачи 6-8, решения 2, 5, 6; "На что
// смотреть", пункт 1): клиент А не получает обращений Б ни при сломанном фильтре заглушки, ни при ключе без фильтра
// на живом Typesense; внутреннее решение не приходит клиенту ни поиском, ни правилом курирования; ответ портала
// не содержит текста из Typesense; при сбое прежний путь.

registerSearch();
let f: Fixture;
const keys = { client: 'client-key-0000000001', staff: 'staff-key-00000000002' };

async function useSearch(reader: SearchReader, writer: SearchIndexWriter, k = keys) {
  setSearchForTests(reader, writer);
  setSearchKeysForTests(k);
  await runSearchSync(system, writer);
}
const clientNumbers = async (q: string) => (await listTickets(await clientCtx(f.aUser), { q })).items.map((t) => t.number).sort();

test('Ваш ход: ждём ответа или проверки решения, только видимые клиенту обращения', async () => {
  const { aOrg, aMine, aPrivate, bOrg } = f.tickets;
  await pools.root.query("update hdt_tickets set status = 'waiting_customer' where ticket_id in ($1,$2,$3)", [aOrg.ticketId, aPrivate.ticketId, bOrg.ticketId]);
  await pools.root.query("update hdt_tickets set status = 'resolved' where ticket_id = $1", [aMine.ticketId]);
  const ctx = await clientCtx(f.aUser);
  const rows = await listTickets(ctx, { status: 'client_turn' });
  expect(rows.items.map((item) => item.number).sort()).toEqual([aMine.number, aOrg.number].sort());
  await pools.root.query("update hdt_tickets set status = 'closed' where ticket_id = $1", [aMine.ticketId]);
  expect((await listTickets(ctx, { status: 'client_turn', scope: 'mine' })).items.map((item) => item.number)).toEqual([aOrg.number]);
  expect((await listTickets(ctx, { status: 'resolved' })).items).toHaveLength(0);
});

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  // Заглушка векторов не нужна этим проверкам: без смыслового списка видно, что слова пришли из Typesense.
  setEmbedderForTests({ name: 'stub', dimensions: 1024, embed: async () => { throw new Error('нет векторов'); } });
  await pools.root.query(`update hdt_tickets set title = 'Оплата не проходит в кассе' where ticket_id in ($1, $2)`, [f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId]);
  await pools.root.query(`delete from hdc_rate_limits`);
});
afterEach(() => {
  setSearchForTests(null);
  setSearchKeysForTests(null);
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setLogSinkForTests(null);
});

describe('поиск клиента по своим обращениям', () => {
  let stub: StubSearch;
  beforeEach(async () => {
    stub = createStubSearch();
    await useSearch(stub, stub);
  });

  test('опечатка находит своё; чужое не приходит', async () => {
    expect(await clientNumbers('оплата не праходит')).toEqual([f.tickets.aOrg.number]);
  });

  test('SRCH1: ключ заглушки меняет фильтр только при включённом расширенном индексе', async () => {
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    const { aPrivate } = f.tickets;
    const filters: (string | undefined)[] = [];
    setSearchForTests({
      name: 'stub',
      searchIds(scope, specs, opts) {
        filters.push(scope.embedded.filter_by);
        return stub.searchIds(scope, specs, opts);
      },
    }, stub);
    try {
      await pools.root.query("update hdt_tickets set title = 'Термопринтер', visibility = 'org' where ticket_id = $1", [aPrivate.ticketId]);
      await runSearchSync(system, stub);
      for (const flag of ['off', 'on', 'off'] as const) {
        config.SEARCH_EXTENDED_INDEX = flag;
        expect(await clientNumbers('Термопринтер')).toEqual([aPrivate.number]);
        expect(filters.at(-1)).toContain(flag === 'on' ? '(org_visibility:=' : '(visibility:=org');
      }
      expect((await searchCounters(system)).fallbacks).toBe(0);
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('сломанный фильтр заглушки: RLS отбрасывает чужое, событие и сигнал изоляции без текста', async () => {
    stub.breakFilter(true);
    const events: string[] = [];
    setLogSinkForTests((_l, event, fields) => events.push(`${event} ${JSON.stringify(fields)}`));
    const found = await listTickets(await clientCtx(f.aUser), { q: 'оплата не праходит' });
    expect(found.items.map((t) => t.number)).toEqual([f.tickets.aOrg.number]);
    expect(JSON.stringify(found)).not.toContain(f.tickets.bOrg.ticketId);
    expect(events.filter((e) => e.startsWith('search.isolation_drop'))).toEqual(['search.isolation_drop {"collection":"tickets","count":1}']);
    expect((await searchCounters(system)).isolationDrops).toBe(1);
  });

  test('личное обращение коллеги, которое RLS не отдаёт, сигналом изоляции не считается', async () => {
    await pools.root.query(`update hdt_tickets set title = 'Закрытая смена кассира' where ticket_id = $1`, [f.tickets.aPrivate.ticketId]);
    await runSearchSync(system, stub);
    expect(await clientNumbers('закрытая смена')).toEqual([]);
    expect((await searchCounters(system)).isolationDrops).toBe(0);
  });

  test('личные обращения коллег не вытесняют свои: 260 чужих личных выше по выдаче, своё находится', async () => {
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
       select $1, $2, 'bug', 'minor', 'p3', 'private', 'Склад остаток ' || g, 'описание', 'ru', 'portal' from generate_series(1, 260) g`,
      [f.orgA.orgId, f.aAdmin.userId],
    );
    const own = (
      await pools.root.query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source) values ($1, $2, 'bug', 'minor', 'p3', 'private', 'Склад остаток мой', 'описание', 'ru', 'portal') returning number`,
        [f.orgA.orgId, f.aUser.userId],
      )
    ).rows[0].number;
    await runSearchSync(system, stub);
    const mine = await listTickets(await clientCtx(f.aUser), { q: 'склад остаток' });
    expect(mine.items.map((t) => t.number)).toEqual([Number(own)]);
    // Администратор клиента видит личные обращения своей организации, как и раньше.
    const admin = await listTickets(await clientCtx(f.aAdmin), { q: 'склад остаток' });
    expect(admin.items.length).toBe(20);
    expect((await searchCounters(system)).isolationDrops).toBe(0);
  });

  test('обращение перенесли в другую организацию, индекс ещё не обновлён: отброшенное сигналом изоляции не считается', async () => {
    await pools.root.query(`update hdt_tickets set org_id = $2 where ticket_id = $1`, [f.tickets.aOrg.ticketId, f.orgB.orgId]);
    expect(await clientNumbers('оплата не праходит')).toEqual([]);
    expect((await searchCounters(system)).isolationDrops).toBe(0);
  });

  test('Typesense не отвечает: поиск по части текста и опечатке в теме', async () => {
    stub.failWith('unreachable');
    expect(await clientNumbers('оплата не проходит')).toEqual([f.tickets.aOrg.number]);
    const result = await listTickets(await clientCtx(f.aUser), { q: 'оплата не праходит' });
    expect(result.items.map(row => row.number)).toEqual([f.tickets.aOrg.number]);
    expect(result.searchBasic).toBe(true);
  });
});

describe('подсказка решений и идеи', () => {
  let stub: StubSearch;
  let moduleId: string;
  let serial = 0;
  const id = () => `cs${String(++serial).padStart(10, '0')}`;
  const p = (pid: string, text: string) => ({ type: 'paragraph' as const, attrs: { id: pid }, content: [{ type: 'text' as const, text }] });
  const step = (sid: string, text: string) => ({ type: 'step' as const, attrs: { id: sid }, content: [p(`${sid}p`, text)] });
  async function solution(title: string, audience: 'clients' | 'internal') {
    const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, doc: { version: 1, blocks: [p(id(), title), step(id(), 'Откройте настройки кассы')] } });
    const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
    const l2 = staffCtx(await staffWithRole('agent_l2'));
    expect((await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
    await runIndexJob(system, { articleId: created.articleId }).catch(() => undefined);
    return created;
  }
  const suggest = async (actor: Parameters<typeof searchSolutions>[0], text: string, audiences: ('clients' | 'internal')[] = ['clients']) =>
    (await searchSolutions(actor, { text, signature: null, moduleId: null, locale: 'ru', audiences })).items.map((i) => i.number);

  beforeEach(async () => {
    moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('cs-${Date.now()}-${Math.random()}', '{"ru": "Касса"}') returning module_id`)).rows[0].module_id as string;
    await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
    await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
    stub = createStubSearch();
  });

  test('опечатка находит решение; внутреннее клиенту не приходит ни при сломанном фильтре, ни правилом курирования; сотрудник видит', async () => {
    const open = await solution('Касса не печатает чек', 'clients');
    const inner = await solution('Касса не печатает чек внутренняя памятка', 'internal');
    await useSearch(stub, stub);
    const client = (await clientCtx(f.aUser)).actor;
    expect(await suggest(client, 'касса не печатет чек')).toContain(open.number);
    stub.breakFilter(true);
    await stub.putCurations([{ id: 'r1', query: 'касса', match: 'contains', includes: [{ id: `${inner.articleId}_ru`, position: 1 }] }]);
    const found = await suggest(client, 'касса не печатет чек');
    expect(found).toContain(open.number);
    expect(found).not.toContain(inner.number);
    // Отброшенное внутреннее решение без ждущей строки очереди: сигнал изоляции.
    expect((await searchCounters(system)).isolationDrops).toBe(1);
    stub.breakFilter(false);
    const staffFound = await suggest(f.l1.actor, 'касса не печатет чек', ['clients', 'internal']);
    expect(staffFound).toEqual(expect.arrayContaining([open.number, inner.number]));
  });

  test('сбой Typesense: подсказка по прежним спискам SQL', async () => {
    const open = await solution('Касса не печатает чек', 'clients');
    await useSearch(stub, stub);
    stub.failWith('timeout');
    expect(await suggest((await clientCtx(f.aUser)).actor, 'касса не печатает чек')).toContain(open.number);
  });

  test('похожие идеи и поиск по доске: опечатка и другая письменность, скрытых нет, без организации в ответе', async () => {
    const shown = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных пачкой за день' });
    const hidden = await addIdea(f.orgB.orgId, f.bUser, 'pending_review', { title: 'Печать накладных пачкой за неделю' });
    for (const ref of [shown, hidden]) await runIdeaIndexJob(system, { ideaId: ref.ideaId }).catch(() => undefined);
    await useSearch(stub, stub);
    stub.breakFilter(true);
    const ctx = await clientCtx(f.aUser);
    const similar = await similarIdeas(ctx, { text: 'печат накладных пачкой', locale: 'ru' });
    expect(similar.map((i) => i.number)).toEqual([shown.number]);
    expect(JSON.stringify(similar)).not.toContain(f.orgB.name);
    const board = await listIdeas(ctx, { tab: 'new', locale: 'ru', q: 'pechat nakladnih' });
    expect(board.items.map((i) => i.number)).toEqual([shown.number]);
  });
});

describe.skipIf(typesenseSkip !== null)(`на Typesense 30.2${typesenseSkip ? ` (пропущено: ${typesenseSkip})` : ''}`, () => {
  test('SRCH1: клиентский список требует все слова даже при загруженном наборе стоп-слов', async () => {
    const { aOrg, aMine } = f.tickets;
    await pools.root.query("update hdt_tickets set title = 'Касса 42' where ticket_id = $1", [aOrg.ticketId]);
    await pools.root.query("update hdt_tickets set title = 'Рабочий день 42' where ticket_id = $1", [aMine.ticketId]);
    const live = await liveSearch();
    const stopwords = await master('GET', `/stopwords/${STOPWORD_SETS}`);
    expect(stopwords.status).toBe(200);
    // Typesense 30.2 возвращает нормализованные слова набора ru, «день» хранится как den.
    expect(stopwords.body).toMatchObject({ stopwords: { locale: 'ru', stopwords: expect.arrayContaining(['den']) } });
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const result = await listTickets(await clientCtx(f.aUser), { q: 'день 42' });
    expect(result.items.map(row => row.number)).toEqual([aMine.number]);
    expect(result.searchBasic).toBeUndefined();
    expect(await searchCounters(system)).toMatchObject({ fallbacks: 0, isolationDrops: 0 });
  });

  test('SRCH1: клиентский список находит опечатку с началом числа в описании обращения', async () => {
    const { aOrg, aMine, aPrivate, bOrg } = f.tickets;
    await pools.root.query(`update hdt_tickets set title = 'Печать',
      description = case when ticket_id = $1 then repeat('Письмо ', 80) else '' end || 'Касса 420'
      where ticket_id in ($1, $2, $3, $4)`, [aMine.ticketId, aOrg.ticketId, aPrivate.ticketId, bOrg.ticketId]);
    const live = await liveSearch();
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const result = await listTickets(await clientCtx(f.aUser), { q: 'косса 42' });
    expect(result.items.map(row => row.number).sort()).toEqual([aOrg.number, aMine.number].sort());
    expect(result.searchBasic).toBeUndefined();
    expect(await searchCounters(system)).toMatchObject({ fallbacks: 0, isolationDrops: 0 });
  });

  test('SRCH1: точное число из индекса и все начала чисел из SQL по словам в разных полях до листания', async () => {
    const { aOrg, aMine, aPrivate, bOrg } = f.tickets;
    await pools.root.query("update hdt_tickets set title = 'Касса отчёт 42' where ticket_id in ($1, $2, $3)",
      [aOrg.ticketId, aPrivate.ticketId, bOrg.ticketId]);
    await pools.root.query("update hdt_tickets set title = 'Касса', description = 'Отчёт 420' where ticket_id = $1", [aMine.ticketId]);
    const added = await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
       select $1, $2, 'bug', 'minor', 'p3', 'org',
         case when i = 30 then 'Склад отчёт' when i = 31 then 'Касса' else 'Касса отчёт' end,
         'Документ 42' || i, 'ru', 'portal' from generate_series(1, 31) i returning number, title`,
      [f.orgA.orgId, f.aAdmin.userId],
    );
    const expected = [aOrg.number, aMine.number, ...added.rows.filter(r => r.title === 'Касса отчёт').map(r => Number(r.number))];
    const live = await liveSearch();
    const prefixes: (boolean | undefined)[] = [];
    const indexed = new Set<string>();
    await useSearch({
      name: 'typesense',
      async searchIds(scope, specs, opts) {
        prefixes.push(...specs.map(s => s.prefix));
        const result = await live.reader.searchIds(scope, specs, opts);
        if (result.kind === 'ids') for (const row of result.results) for (const hit of row.hits) indexed.add(hit.id);
        return result;
      },
    }, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const ctx = await clientCtx(f.aUser);
    const q = 'касса отчёт 42';
    const first = await listTickets(ctx, { q });
    expect(first.nextCursor).not.toBeNull();
    const second = await listTickets(ctx, { q, cursor: first.nextCursor });
    expect([...first.items, ...second.items].map(row => Number(row.number)).sort()).toEqual(expected.sort());
    expect(second.nextCursor).toBeNull();
    for (const page of [first, second]) {
      expect(page.searchLimited).toBe(false);
      expect(page.searchBasic).toBeUndefined();
    }
    expect(prefixes.length).toBeGreaterThan(0);
    expect(prefixes.every(value => value === false)).toBe(true);
    expect([...indexed]).toEqual([aOrg.ticketId]);
    expect(await searchCounters(system)).toMatchObject({ fallbacks: 0, isolationDrops: 0 });
  });

  test('SRCH1: при отказе между страницами SQL учитывает смену видимости и цифры в середине номера', async () => {
    // stamp_row ставит всей вставке одно modified_on. Второй ключ сортировки по убыванию задаём явно.
    const added = await pools.root.query<{ number: string; description: string }>(
      `with added as (
       insert into hdt_tickets (ticket_id, org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
       select ('00000000-0000-7000-8000-' || lpad((23 - i)::text, 12, '0'))::uuid,
         $1, $2, 'bug', 'minor', 'p3', case when i = 21 then 'private' else 'org' end, 'Касса',
         case when i <= 20 then '42' when i = 21 then '1427' else '8429' end,
         'ru', 'portal'
       from generate_series(1, 22) i returning ticket_id, number, description)
       select number, description from added order by ticket_id desc`,
      [f.orgA.orgId, f.aAdmin.userId],
    );
    const numberOf = (text: string) => Number(added.rows.find(row => row.description === text)!.number);
    const setRole = (role: 'client_admin' | 'client_user') => pools.root.query(
      'update hdu_memberships set role = $1 where user_id = $2 and org_id = $3', [role, f.aUser.userId, f.orgA.orgId],
    );
    await setRole('client_admin');
    const live = await liveSearch();
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const ctx = await clientCtx(f.aUser);
    expect(ctx.actor.orgRole).toBe('client_admin');
    const q = 'касса 42';
    const first = await listTickets(ctx, { q });
    expect(first.searchBasic).toBeUndefined();
    expect(first.nextCursor).not.toBeNull();
    expect(first.items.map(row => row.number)).toEqual(added.rows
      .filter(row => row.description === '42').map(row => Number(row.number)));
    const next = { q, cursor: first.nextCursor };
    const before = await listTickets(ctx, next);
    expect(before.items.map(row => row.number)).toEqual([numberOf('1427'), numberOf('8429')]);
    expect(before.searchBasic).toBeUndefined();
    // Меняем права, а не само обращение: при UPDATE stamp_row переместил бы его перед курсором.
    await setRole('client_user');
    const restricted = await clientCtx(f.aUser);
    expect(restricted.actor.orgRole).toBe('client_user');
    setSearchKeysForTests({ client: 'wrong-client-key-00001', staff: live.keys.staffSearch });
    const second = await listTickets(restricted, next);
    expect(second.items.map(row => row.number)).toEqual([numberOf('8429')]);
    expect(second.searchBasic).toBe(true);
    expect(second.nextCursor).toBeNull();
    expect(await searchCounters(system)).toEqual({ fallbacks: 1, isolationDrops: 0 });
  });

  test('SRCH1: клиентский поиск сохраняет цифры смешанного запроса, ведущий ноль и начало слова', async () => {
    const { aOrg, aMine, aPrivate, bOrg } = f.tickets;
    for (const [ticket, code] of [[aOrg, '41'], [aMine, '420'], [aPrivate, '42'], [bOrg, '42']] as const) {
      await pools.root.query('update hdt_tickets set title = $1 where ticket_id = $2', [`Касса ${code}`, ticket.ticketId]);
    }
    const live = await liveSearch();
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const ctx = await clientCtx(f.aUser);
    const found = async (q: string) => {
      const result = await listTickets(ctx, { q });
      expect(result.searchBasic).toBeUndefined();
      expect(result.searchLimited).toBe(false);
      return result.items.map((row) => row.number);
    };
    // Точная 42 есть у коллеги в личном обращении и в другой организации.
    for (const q of ['касса 42', 'касса 420', 'косса 42', 'rfccf 42']) {
      expect.soft(await found(q), q).toEqual([aMine.number]);
    }
    expect.soft(await found('касса 43')).toEqual([]);
    expect.soft(await found('касса 042')).toEqual([]);
    expect.soft(await found('касса инвентаризация')).toEqual([]);
    await pools.root.query("update hdt_tickets set title = 'Касса 042' where ticket_id = $1", [aOrg.ticketId]);
    await runSearchSync(system, live.writer);
    expect(await found('касса 042')).toEqual([aOrg.number]);
    expect(await searchCounters(system)).toEqual({ fallbacks: 0, isolationDrops: 0 });
  });

  test('ключ клиента без фильтра организации: RLS отбрасывает чужое, клиент получает только своё', async () => {
    const live = await liveSearch();
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    expect(await clientNumbers('оплата не праходит')).toEqual([f.tickets.aOrg.number]);
    // Ключ без фильтра организации (ключ сотрудника): Typesense отдаёт и чужое, проверка после отбрасывает.
    const unfiltered: SearchReader = { name: 'typesense', searchIds: (_scope, specs, o) => live.reader.searchIds(scopeFor(f.l1.actor, 'tickets', { client: live.keys.clientSearch, staff: live.keys.staffSearch }), specs, o) };
    setSearchForTests(unfiltered, live.writer);
    const found = await listTickets(await clientCtx(f.aUser), { q: 'оплата не праходит' });
    expect(found.items.map((t) => t.number)).toEqual([f.tickets.aOrg.number]);
    expect((await searchCounters(system)).isolationDrops).toBe(1);
  });
});
