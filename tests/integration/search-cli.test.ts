import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runCli } from '@/cli/commands';
import { reconcileCollection, runSearchSync, searchCounters } from '@/modules/hdc/api';
import { createPostgresReader } from '@/modules/hdc/search/postgres';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { listTickets } from '@/modules/hdt/api';
import { clientCtx } from './helpers/auth';
import { pools, system } from './helpers/db';
import { liveSearch, master, resetTypesense, typesenseMasterKey, typesenseSkip, typesenseUrl } from './helpers/search';
import { seedTwoOrgs } from './isolation/fixture';

// Команды hub search:* на настоящем Typesense (план W6, задачи 2-4): ключи процессов с аудитом без значений.

function fakeIo(env: Record<string, string | undefined>, secret = '') {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, io: { env: { ...process.env, ...env }, out: (l: string) => void lines.push(l), err: (l: string) => void errors.push(l), readSecret: async () => secret } };
}

const keyOf = (lines: string[], name: string) => lines.find((l) => l.includes(`${name}=`))?.split(`${name}=`)[1] ?? '';

describe.skipIf(typesenseSkip !== null)(`hub search:keys${typesenseSkip ? ` (пропущено: ${typesenseSkip})` : ''}`, () => {
  beforeEach(resetTypesense);
  afterEach(() => {
    setSearchForTests(null);
    setSearchKeysForTests(null);
  });

  test('создаёт три ключа, печатает их один раз, аудит без значений; --rotate гасит прежние', async () => {
    const first = fakeIo({ TYPESENSE_URL: typesenseUrl, TYPESENSE_API_KEY: undefined }, typesenseMasterKey);
    expect(await runCli(['search:keys'], first.io)).toBe(0);
    const write = keyOf(first.lines, 'TYPESENSE_WRITE_KEY');
    const search = keyOf(first.lines, 'TYPESENSE_SEARCH_KEY');
    expect(write.length).toBeGreaterThan(16);
    expect(search.length).toBeGreaterThan(16);
    expect(keyOf(first.lines, 'TYPESENSE_STAFF_SEARCH_KEY')).not.toBe(search);
    const audit = (await pools.root.query(`select actor_type, diff from hdc_audit_log where action = 'search.keys_created'`)).rows;
    expect(audit).toEqual([{ actor_type: 'system', diff: { processes: ['client_search', 'staff_search', 'write'], rotated: false, removed: 0 } }]);
    expect(JSON.stringify(audit)).not.toContain(write);

    const second = fakeIo({ TYPESENSE_URL: typesenseUrl, TYPESENSE_API_KEY: typesenseMasterKey });
    expect(await runCli(['search:keys', '--rotate'], second.io)).toBe(0);
    expect(second.lines.join('\n')).toContain('Прежних ключей удалено: 3');
    const old = await fetch(`${typesenseUrl}/collections`, { headers: { 'x-typesense-api-key': write } });
    expect(old.status).toBe(401);
    const fresh = await fetch(`${typesenseUrl}/collections`, { headers: { 'x-typesense-api-key': keyOf(second.lines, 'TYPESENSE_WRITE_KEY') } });
    expect(fresh.status).toBe(200);
  });

  test('search:reindex строит все коллекции, search:status показывает документы и очередь', async () => {
    const f = await seedTwoOrgs();
    const live = await liveSearch();
    const env = { SEARCH_PROVIDER: 'typesense', TYPESENSE_URL: typesenseUrl, TYPESENSE_WRITE_KEY: live.keys.write };
    const run = fakeIo(env);
    expect(await runCli(['search:reindex'], run.io), run.errors.join('\n')).toBe(0);
    expect(run.lines).toContain('tickets: построена hub_tickets_v2, документов 5.');
    expect(run.lines.find((l) => l.startsWith('ticket_texts:'))).toMatch(/документов 10\.$/);
    const status = fakeIo(env);
    expect(await runCli(['search:status'], status.io)).toBe(0);
    expect(status.lines).toContain('Typesense: отвечает.');
    expect(status.lines).toContain('tickets: hub_tickets_v2, документов 5.');
    expect(status.lines.join('\n')).not.toContain(live.keys.write);
    expect(status.lines.join('\n')).not.toContain(f.tickets.aOrg.title);
    const bad = fakeIo(env);
    expect(await runCli(['search:reindex', '--collection', 'secrets'], bad.io)).toBe(2);
    const off = fakeIo({ SEARCH_PROVIDER: 'postgres' });
    expect(await runCli(['search:reindex'], off.io)).toBe(2);
  });

  test('SRCH1: после потери коллекции и псевдонима search:reindex возвращает из БД изменения за время работы через SQL', async () => {
    const f = await seedTwoOrgs();
    const live = await liveSearch();
    const env = { SEARCH_PROVIDER: 'typesense', TYPESENSE_URL: typesenseUrl, TYPESENSE_WRITE_KEY: live.keys.write };
    const a = await clientCtx(f.aUser);
    const b = await clientCtx(f.bUser);
    const q = 'Инвентаризация';
    // Отсутствует даже старая версия. Изменения в режиме PostgreSQL не остаются в очереди.
    await master('DELETE', '/aliases/hub_tickets');
    await live.writer.dropCollection('hub_tickets_v1');
    expect(await live.writer.aliasTarget('tickets')).toBeNull();
    expect((await live.writer.listCollections()).some((c) => c.name.startsWith('hub_tickets_v'))).toBe(false);
    await pools.root.query('update hdt_tickets set title = $1 where ticket_id = $2', [q, f.tickets.bOrg.ticketId]);
    expect((await runSearchSync(system, null)).cleared).toBeGreaterThan(0);
    setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
    setSearchForTests(live.reader);
    expect(await listTickets(b, { q })).toMatchObject({ searchBasic: true, items: [{ number: f.tickets.bOrg.number }] });
    expect((await searchCounters(system)).fallbacks).toBe(1);
    setSearchForTests(createPostgresReader());
    expect(await listTickets(a, { q })).toMatchObject({ searchLimited: false, items: [] });
    expect(await listTickets(b, { q })).toMatchObject({ items: [{ number: f.tickets.bOrg.number }] });

    const run = fakeIo(env);
    expect(await runCli(['search:reindex', '--collection', 'tickets'], run.io), run.errors.join('\n')).toBe(0);
    const status = fakeIo(env);
    expect(await runCli(['search:status'], status.io)).toBe(0);
    expect(status.lines).toContain('tickets: hub_tickets_v2, документов 5.');
    expect(status.lines).toContain('Очередь записи: ждут 0, самая старая 0 с, после пяти сбоев 0.');
    expect(await reconcileCollection(system, live.writer, 'tickets')).toMatchObject({ expected: 5, indexed: 5, drift: 0 });
    setSearchForTests(live.reader);
    expect(await listTickets(a, { q })).toMatchObject({ searchLimited: false, items: [] });
    const found = await listTickets(b, { q });
    expect(found.searchBasic).toBeUndefined();
    expect(found.items.map((row) => row.number)).toEqual([f.tickets.bOrg.number]);
    expect(await searchCounters(system)).toEqual({ fallbacks: 1, isolationDrops: 0 });
  });

  test('без адреса: неверный вызов, ничего не создаётся', async () => {
    const run = fakeIo({ TYPESENSE_URL: undefined, TYPESENSE_API_KEY: typesenseMasterKey });
    expect(await runCli(['search:keys'], run.io)).toBe(2);
    expect(run.errors.join('\n')).toContain('TYPESENSE_URL');
  });
});
