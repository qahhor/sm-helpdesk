import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { migrate } from '../../scripts/db/migrate.mjs';
import { dropMigratedObjects, pools } from './helpers/db';
import { channelAccount, seedCall } from './helpers/history';
import { seedTwoOrgs } from './isolation/fixture';

// RDY1, P0-01а. Проверяем обновление заполненной БД штатной ролью hub_owner.
// Суперпользователь теста только готовит примеры и независимо сверяет результат.
async function migrateThrough(version: '0589' | '0591' | '0621') {
  const dir = mkdtempSync(join(tmpdir(), 'hub-cc1-media-'));
  try {
    for (const name of readdirSync('drizzle')) {
      if (name.endsWith('.sql') && name.slice(0, 4) <= version) copyFileSync(join('drizzle', name), join(dir, name));
    }
    await migrate({ dir });
    const { rows } = await pools.owner.query('select current_user as role, max(name) as last from migrations.applied');
    expect(rows[0]).toEqual({ role: 'hub_owner', last: expect.stringMatching('^' + version + '_') });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function addContact(orgId: string, ownerId: string, callId: string | null, recording?: 'denied' | 'none' | 'told') {
  await pools.root.query(
    `insert into hdt_contacts (org_id, owner_id, call_id, channel, goal, status, version, script, answers, started_on, ended_on)
     values ($1, $2, $3, 'phone', 'help', 'closed', 1, '{}', $4, now(), now())`,
    [orgId, ownerId, callId, JSON.stringify({ recording })],
  );
}

type Call = { label: string; orgId: string; callId: string };

const migration = '0592_cc1_media_backfill.sql';

async function protection() {
  return (await pools.root.query(`
    select c.relname, c.relowner, c.relacl::text, c.relrowsecurity, c.relforcerowsecurity,
      p.polname, p.polroles, p.polcmd, p.polpermissive, p.polqual::text, p.polwithcheck::text
    from pg_class c left join pg_policy p on p.polrelid = c.oid
    where c.oid in ('public.hdt_contacts'::regclass, 'public.hdh_calls'::regclass)
    order by c.relname, p.polname`)).rows;
}

const SCOPE = 'hdh_calls_system_scope';
const SCOPE_RULE = 'CASE WHEN (( SELECT app.system_scope() AS system_scope) IS NULL) THEN true ELSE (org_id = ( SELECT app.system_scope() AS system_scope)) END';

/** Права и политики после полного обновления: прежние без изменений и ровно одна новая, ограничивающая, из 0622 (решение 0671). */
async function expectProtection(before: Awaited<ReturnType<typeof protection>>) {
  const now = await protection();
  expect(now.filter((row) => row.polname !== SCOPE)).toEqual(before);
  const { rows } = await pools.root.query(
    `select polrelid::regclass::text as rel, polcmd, polpermissive, polroles::regrole[]::text as roles,
       btrim(regexp_replace(pg_get_expr(polqual, polrelid), '\\s+', ' ', 'g')) as q, btrim(regexp_replace(pg_get_expr(polwithcheck, polrelid), '\\s+', ' ', 'g')) as c
     from pg_policy where polname = $1`, [SCOPE]);
  expect(rows).toEqual([{ rel: 'hdh_calls', polcmd: '*', polpermissive: false, roles: '{hub_app}', q: SCOPE_RULE, c: SCOPE_RULE }]);
}

async function state() {
  return {
    protection: await protection(),
    calls: (await pools.root.query('select * from hdh_calls order by call_id')).rows,
    contacts: (await pools.root.query('select * from hdt_contacts order by contact_id')).rows,
    applied: (await pools.root.query('select name from migrations.applied where name=$1', [migration])).rowCount,
  };
}

async function flags(calls: Call[]) {
  const { rows } = await pools.root.query<{ org_id: string; call_id: string; cc1_media_blocked: boolean }>(
    'select org_id, call_id, cc1_media_blocked from hdh_calls',
  );
  expect(rows).toHaveLength(calls.length);
  return Object.fromEntries(calls.map(({ label, orgId, callId }) => {
    const row = rows.find((r) => r.org_id === orgId && r.call_id === callId);
    expect(row, label).toBeDefined();
    return [label, row!.cc1_media_blocked];
  }));
}

test('CC1.36. Обновление с 0589 сохраняет прежние запреты только у связанных звонков обеих организаций', { timeout: 180_000 }, async () => {
  await dropMigratedObjects();
  await migrateThrough('0589');
  const { orgA, orgB, care } = await seedTwoOrgs();
  const accountId = await channelAccount('pbx');
  const calls: Call[] = [];
  for (const [label, orgId, recording] of [
    ['А1', orgA.orgId, 'denied'],
    ['А2', orgA.orgId, 'none'],
    ['А3', orgA.orgId, 'told'],
    ['А4', orgA.orgId, undefined],
    ['Б1', orgB.orgId, 'denied'],
    ['Б2', orgB.orgId, null],
  ] as const) {
    const callId = await seedCall({ accountId, orgId, number: null });
    calls.push({ label, orgId, callId });
    // У А4 контакт без ключа recording, у Б2 нет самого контакта.
    if (recording !== null) await addContact(orgId, care.userId, callId, recording);
  }
  await addContact(orgA.orgId, care.userId, null, 'none');
  await migrateThrough('0591');
  const at0591 = await flags(calls);
  const access = await protection();
  await migrate();
  await expectProtection(access);
  expect(await flags(calls), `После 0591: ${JSON.stringify(at0591)}`).toEqual({
    А1: true, А2: true, А3: false, А4: false, Б1: true, Б2: false,
  });
});

test('CC1.36. Чистая установка и новые запреты после 0591 остаются корректными при обновлении', { timeout: 180_000 }, async () => {
  await dropMigratedObjects();
  await migrateThrough('0591');
  expect(await flags([])).toEqual({});
  const { orgA, care } = await seedTwoOrgs();
  const orgId = orgA.orgId;
  const accountId = await channelAccount('pbx');
  const calls: Call[] = [];
  for (const label of ['denied', 'none'] as const) {
    const callId = await seedCall({ accountId, orgId, number: null });
    calls.push({ label, orgId, callId });
    await addContact(orgId, care.userId, callId, label);
  }
  const expected = { denied: true, none: true };
  expect(await flags(calls)).toEqual(expected);
  await migrate();
  expect(await flags(calls)).toEqual(expected);
  expect((await migrate()).applied).toBe(0);
  expect(await flags(calls)).toEqual(expected);
});

test('RDY1. Конфликт и ошибка журнала откатывают перенос, частичный и повторный перенос сохраняют решения', { timeout: 180_000 }, async () => {
  await dropMigratedObjects();
  await migrateThrough('0589');
  const { orgA, orgB, care } = await seedTwoOrgs();
  const orgId = orgA.orgId;
  const accountId = await channelAccount('pbx');
  const calls: Call[] = [];
  for (const label of ['old', 'already', 'unrelated']) {
    const callId = await seedCall({ accountId, orgId, number: null });
    calls.push({ label, orgId, callId });
    await addContact(label === 'unrelated' ? orgB.orgId : orgId, care.userId, callId, 'denied');
  }
  await migrateThrough('0591');
  await pools.root.query('update hdh_calls set cc1_media_blocked=true where call_id=$1', [calls[1]!.callId]);
  const before = await state();
  expect(before.applied).toBe(0);
  expect(await flags(calls)).toEqual({ old: false, already: true, unrelated: false });
  await pools.root.query('create policy test_restricted on hdt_contacts as restrictive for select to hub_owner using (false)');
  try {
    await expect(migrate()).rejects.toThrow('невозможно подтвердить видимость строк');
  } finally {
    await pools.root.query('drop policy test_restricted on hdt_contacts');
  }
  expect(await state()).toEqual(before);
  const lock = await pools.root.connect();
  try {
    await lock.query('begin');
    await lock.query('lock table hdh_calls in share mode');
    await expect(migrate()).rejects.toMatchObject({ cause: { code: '55P03' } });
  } finally {
    await lock.query('rollback');
    lock.release();
  }
  expect(await state()).toEqual(before);
  // Сбой после UPDATE, непосредственно перед записью результата в журнал.
  await pools.root.query(`alter table migrations.applied add constraint test_no_0592 check (name <> '${migration}')`);
  try {
    await expect(migrate()).rejects.toMatchObject({ cause: { code: '23514', constraint: 'test_no_0592' } });
  } finally {
    await pools.root.query('alter table migrations.applied drop constraint test_no_0592');
  }
  expect(await state()).toEqual(before);
  // До 0622: ограничивающая политика на звонках появляется там, а 0592 с такими политиками работать отказывается.
  await migrateThrough('0621');
  const after = await state();
  expect(after.protection).toEqual(before.protection);
  expect(after.contacts).toEqual(before.contacts);
  expect(after.applied).toBe(1);
  expect(await flags(calls)).toEqual({ old: true, already: true, unrelated: false });
  // Отдельно исполняем сам SQL, а не только повторяем проверку журнала.
  const client = await pools.owner.connect();
  const counts: string[] = [];
  const onNotice = ({ message }: { message?: string }) => {
    if (message?.startsWith('RDY1 0592')) counts.push(message);
  };
  client.on('notice', onNotice);
  try {
    await client.query('begin');
    await client.query('set local client_min_messages=warning');
    await client.query(readFileSync(join('drizzle', migration), 'utf8'));
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.off('notice', onNotice);
    client.release();
  }
  expect(counts).toEqual(['RDY1 0592 expected=2 blocked=2 changed=0 remaining=0']);
  expect(await state()).toEqual(after);
  await migrate();
  await expectProtection(before.protection);
  expect((await state()).contacts).toEqual(before.contacts);
  expect(await flags(calls)).toEqual({ old: true, already: true, unrelated: false });
  expect((await migrate()).applied).toBe(0);
});
