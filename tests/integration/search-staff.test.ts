import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { getEnv } from '@/env';
import { foldText } from '@/lib/search-fold';
import { nameCodes } from '@/lib/search';
import { runSearchSync, type SearchIndexWriter, type SearchReader } from '@/modules/hdc/api';
import { createStubSearch, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/testing';
import { listQueue } from '@/modules/hdt/api/agent';
import { findUserIds, searchOrganizations } from '@/modules/hdu/api';
import { directoryPersonIds } from '@/modules/hdu/core/directory-search';
import { findUserIdsTx } from '@/modules/hdu/core/staff-lookup';
import { registerSearch } from '@/worker/search';
import { staffCtx } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { pools, system } from './helpers/db';
import { liveSearch, typesenseSkip } from './helpers/search';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Поиск сотрудника через Typesense (план W6, задача 5, решения 4 и 14; FR-AG-10): опечатка, свёртка письменности,
// переписка и внутренние заметки, ИНН частью; номер и фильтры как раньше; больше 250 даёт подсказку; сбой Typesense
// даёт прежнюю выдачу containsText и событие без текста; адрес почты ищется только в PostgreSQL.

registerSearch();
let f: Fixture;

async function useSearch(reader: SearchReader, writer: SearchIndexWriter, keys = { client: 'client-key-0000000001', staff: 'staff-key-00000000002' }) {
  setSearchForTests(reader, writer);
  setSearchKeysForTests(keys);
  await runSearchSync(system, writer);
}
const numbers = async (q: string) => (await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q })).items.map((r) => r.number).sort();

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`update hdt_tickets set title = 'Оплата не проходит в кассе' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  await pools.root.query(`update hdu_organizations set inn = '305123456' where org_id = $1`, [f.orgB.orgId]);
});
afterEach(() => {
  setSearchForTests(null);
  setSearchKeysForTests(null);
  setLogSinkForTests(null);
});

test('SQL и выбор сотрудника используют одинаковую свёртку, фонетику и перестановку', async () => {
  const row = await pools.root.query("select app.srch_fold('Õçiriş ҲИСОБОТ') folded, app.srch_codes('Юсуфов Robert') codes, app.srch_typo('invoice','invioce') typo");
  expect(row.rows[0]).toEqual({ folded: 'ochirish hisobot', codes: expect.arrayContaining(['Y211','R163']), typo: true });
  await pools.root.query('update hdu_organizations set name = $1 where org_id = $2', ['Rupert', f.orgB.orgId]);
  expect((await searchOrganizations(staffCtx(f.l1), { query: 'Robert' })).items.map(o => o.orgId)).toContain(f.orgB.orgId);
  expect(await numbers('jgkfnf')).toContain(f.tickets.aOrg.number);
});

describe('на заглушке', () => {
  let stub: StubSearch;
  beforeEach(async () => {
    stub = createStubSearch();
    await useSearch(stub, stub);
  });

  test('опечатка, свёртка и внутренняя заметка находят обращение; номер как раньше', async () => {
    expect(await numbers('оплата не праходит')).toEqual([f.tickets.aOrg.number]);
    expect(await numbers('nakladnaya')).toEqual([f.tickets.bOrg.number]);
    expect(await numbers('yfrkflyfz')).toEqual([f.tickets.bOrg.number]);
    // Внутренняя заметка фикстуры: "Внутренняя заметка сотрудника".
    const note = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and is_internal`, [f.tickets.aOrg.ticketId])).rows[0].body as string;
    expect((await numbers(note.split(' ').slice(0, 2).join(' '))).includes(f.tickets.aOrg.number)).toBe(true);
    expect(await numbers(String(f.tickets.bOrg.number))).toEqual([f.tickets.bOrg.number]);
    expect(stub.calls).toBeGreaterThan(0);
  });

  test('почта и телефон остаются в PostgreSQL, включая свёрнутые варианты', async () => {
    const before = stub.calls;
    await numbers('private@example.test');
    await numbers('+998 90 123-45-67');
    expect(stub.calls).toBe(before);
  });

  test('фильтр очереди и порядок сохраняются: найденное в Typesense сужается условием очереди', async () => {
    await pools.root.query(`update hdt_tickets set status = 'closed' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
    expect((await listQueue(staffCtx(f.l1), { queue: 'new', q: 'оплата не проходит' })).items).toEqual([]);
    expect((await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q: 'оплата не проходит' })).items.map((r) => r.number)).toEqual([f.tickets.aOrg.number]);
  });

  test('больше 250 совпадений, доступна последняя страница', async () => {
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source)
       select $1, $2, 'bug', 'minor', 'p3', 'Склад остаток ' || g, 'описание', 'ru', 'portal' from generate_series(1, 251) g`,
      [f.orgA.orgId, f.aUser.userId],
    );
    await runSearchSync(system, stub);
    const list = await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q: 'склад остаток' });
    expect(list.searchTruncated).toBe(false);
    expect((await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q: 'склад остаток', page: 6 })).items).toHaveLength(1);
    expect(list.items).toHaveLength(50);
    expect((await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q: 'оплата' })).searchTruncated).toBe(false);
  });

  test('организация по названию с опечаткой и по ИНН; адрес почты только в PostgreSQL', async () => {
    const orgs = await searchOrganizations(staffCtx(f.l1), { query: 'Glbex' });
    expect(orgs.items.map((o) => o.orgId)).toContain(f.orgB.orgId);
    expect((await searchOrganizations(staffCtx(f.l1), { query: '305123456' })).items.map((o) => o.orgId)).toEqual([f.orgB.orgId]);
    // Адреса в индексе нет, а поиск по подтверждённому адресу работает.
    await pools.root.query(`update auth."user" set email = 'buyer@acme.example', "emailVerified" = true where id = $1`, [f.bUser.userId]);
    expect(await findUserIds(staffCtx(f.l1), 'buyer@acme')).toEqual([f.bUser.userId]);
    expect(JSON.stringify(stub.documents('people'))).not.toContain('buyer@acme');
    expect(await findUserIds(staffCtx(f.l1), f.aUser.name)).toContain(f.aUser.userId);
    await pools.root.query(`update auth."user" set email = 'u-' || id || '@users.invalid', "emailVerified" = true where id = $1`, [f.aUser.userId]);
    expect(await findUserIds(staffCtx(f.l1), '@users.invalid')).toEqual([]);
    expect(await findUserIds(staffCtx(f.l1), f.aUser.name)).toContain(f.aUser.userId);
  });

  test('пропущенная буква выше пяти фонетических совпадений, исчезнувший ID отсекается', async () => {
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    try {
      config.SEARCH_EXTENDED_INDEX = 'on';
      await pools.root.query(`insert into auth."user" (name, email, "emailVerified")
        select 'Ochase ' || g, 'collision-' || g || '@users.invalid', false from generate_series(1, 6) g`);
      await runSearchSync(system, stub);
      await pools.root.query('update auth."user" set name = $1 where id = $2', ['Ўчириш', f.aUser.userId]);
      const deleted = '00000000-0000-4000-8000-000000000123';
      await stub.upsert('people', [{ id: deleted, version: 1, name: 'Ўчииш' }]);
      const indexed = await directoryPersonIds(f.l1.actor, 'ўчииш');
      expect(indexed?.ids).toHaveLength(7);
      expect(indexed?.ids).not.toContain(f.aUser.userId);
      const result = await findUserIdsTx(f.l1.actor, 'ўчииш');
      expect(result).not.toContain(deleted);
      expect(result).toHaveLength(7);
      expect(result[0]).toBe(f.aUser.userId);
      stub.clear();
      const fallback = await findUserIdsTx(f.l1.actor, 'ўчииш');
      expect(fallback).toHaveLength(7);
      expect(fallback[0]).toBe(f.aUser.userId);
      expect(fallback.slice(1)).toEqual(fallback.slice(1).sort());
      stub.failWith('timeout');
      expect(await findUserIdsTx(f.l1.actor, 'ўчииш')).toEqual(fallback);
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('точное имя с ё выше записи с е даже при одинаковой свёртке и двойной букве', async () => {
    const [folded, exact] = [f.aUser.userId, f.bUser.userId].sort();
    await pools.root.query('update auth."user" set name = $1 where id = $2', ['Бессенов', folded]);
    await pools.root.query('update auth."user" set name = $1 where id = $2', ['Бессёнов', exact]);
    await runSearchSync(system, stub);
    expect((await directoryPersonIds(f.l1.actor, 'бессёнов'))?.ids).toEqual([folded, exact]);
    expect(await findUserIdsTx(f.l1.actor, 'бессёнов')).toEqual([exact, folded]);
  });

  test('короткое имя с двумя одинаковыми буквами не запускает перебор опечаток при ответе индекса', async () => {
    await pools.root.query('update auth."user" set name = $1 where id = $2', ['Анна', f.aUser.userId]);
    await runSearchSync(system, stub);
    const { result, queries } = await captureQueries(() => findUserIdsTx(f.l1.actor, 'анна'), { identity: true });
    expect(result).toContain(f.aUser.userId);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.text).not.toContain('app.srch_typo');
  });

  test('организаций больше 250: список листается до последней, а не обрывается на 250', async () => {
    await pools.root.query(`insert into hdu_organizations (server_id, external_company_id, name) select $1, 'ext-' || g, 'Торговый дом ' || g from generate_series(1, 251) g`, [f.server.serverId]);
    await runSearchSync(system, stub);
    const last = await searchOrganizations(staffCtx(f.l1), { query: 'торговый дом', page: 6 });
    expect(last.items).toHaveLength(1);
    expect(last.hasMore).toBe(false);
    const layout = await searchOrganizations(staffCtx(f.l1), { query: 'njhujdsq ljv', page: 6 });
    expect(layout.items).toHaveLength(1);
    expect(layout.hasMore).toBe(false);
  });

  test('Typesense не отвечает: SQL с опечатками и событие без текста', async () => {
    const before = await numbers('оплата не проходит');
    stub.failWith('timeout');
    const events: string[] = [];
    setLogSinkForTests((_level, event, fields) => events.push(`${event} ${JSON.stringify(fields)}`));
    expect(await numbers('оплата не проходит')).toEqual(before);
    // SQL поддерживает опечатки в теме и сообщает об ограничении по переписке.
    expect(await numbers('оплата не праходит')).toEqual([f.tickets.aOrg.number]);
    expect((await listQueue(staffCtx(f.l1), { queue: 'all', q: 'оплата' })).searchBasic).toBe(true);
    const fallbacks = events.filter((e) => e.startsWith('search.fallback'));
    expect(fallbacks.length).toBeGreaterThan(0);
    expect(fallbacks.join('\n')).not.toMatch(/оплата|праходит/);
    expect(fallbacks[0]).toContain('"reason":"timeout"');
  });
});

describe.skipIf(typesenseSkip !== null)(`на Typesense 30.2${typesenseSkip ? ` (пропущено: ${typesenseSkip})` : ''}`, () => {
  test('опечатка с двойной буквой при пустом индексе, конкурирующем кандидате и точном совпадении', async () => {
    const live = await liveSearch();
    const config = getEnv();
    const old = config.SEARCH_EXTENDED_INDEX;
    const actor = f.l1.actor;
    const query = 'ўчииш';
    const target = f.aUser.userId;
    const other = f.bUser.userId;
    const exact = f.aAdmin.userId;
    const rename = async (id: string, name: string, indexed: boolean) => {
      await pools.root.query('update auth."user" set name = $1 where id = $2', [name, id]);
      if (indexed) await live.writer.upsert('people', [{ id, name, name_fold: foldText(name), name_codes: nameCodes(name).join(' '), version: 1 }]);
    };
    try {
      config.SEARCH_EXTENDED_INDEX = 'on';
      setSearchForTests(live.reader, live.writer);
      setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
      await rename(target, 'Ўчириш', false);
      expect((await directoryPersonIds(actor, query))?.ids).toEqual([]);
      expect(await findUserIdsTx(actor, query)).toEqual([target]);

      await rename(other, 'Ўчиишов', true);
      expect((await directoryPersonIds(actor, query))?.ids).toEqual([other]);
      expect.soft(await findUserIdsTx(actor, query)).toEqual(expect.arrayContaining([other, target]));

      await rename(exact, 'Ўчииш', true);
      const indexed = await directoryPersonIds(actor, query);
      expect(indexed?.ids).toEqual(expect.arrayContaining([other, exact]));
      const final = await findUserIdsTx(actor, query);
      expect(final[0]).toBe(exact);
      expect(final.filter(id => id === exact)).toHaveLength(1);
    } finally {
      config.SEARCH_EXTENDED_INDEX = old;
    }
  });

  test('опечатка, свёртка, ИНН частью, заметка; остановленный поиск даёт прежнюю выдачу', async () => {
    const live = await liveSearch();
    await useSearch(live.reader, live.writer, { client: live.keys.clientSearch, staff: live.keys.staffSearch });
    expect(await numbers('оплата не праходит')).toEqual([f.tickets.aOrg.number]);
    expect(await numbers('nakladnaya')).toEqual([f.tickets.bOrg.number]);
    expect(await numbers('yfrkflyfz')).toEqual([f.tickets.bOrg.number]);
    expect((await searchOrganizations(staffCtx(f.l1), { query: '51234' })).items.map((o) => o.orgId)).toEqual([f.orgB.orgId]);
    const note = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and is_internal`, [f.tickets.bOrg.ticketId])).rows[0].body as string;
    expect(await numbers(note)).toContain(f.tickets.bOrg.number);
    // Ключ поиска отозван: Typesense отвечает 401, выдача прежняя.
    setSearchKeysForTests({ client: 'wrong-client-key-00001', staff: 'wrong-staff-key-000002' });
    expect(await numbers('оплата не проходит')).toEqual([f.tickets.aOrg.number]);
  });
});
