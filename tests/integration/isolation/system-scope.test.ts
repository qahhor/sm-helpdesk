import type { Pool } from 'pg';
import { expect, test } from 'vitest';
import { type Actor, type SystemActor, withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { sql } from 'drizzle-orm';
import { seedAgentToken } from '../helpers/agent';
import { asActor, pools, system } from '../helpers/db';
import { type Fixture, seedTwoOrgs } from './fixture';

// Область системного актора (план HDC2, 2.2; решение 0671): система, которой код передал организацию, видит и меняет
// строки только этой организации. Без области всё как раньше: фоновым задачам нужны строки всех организаций.

const SCOPED: Record<string, ('app' | 'auth')[]> = {
  hdt_tickets: ['app'],
  hdt_ticket_messages: ['app'],
  hdt_message_originals: ['app'],
  hdt_ticket_events: ['app'],
  hdt_ticket_watchers: ['app'],
  hdt_attachments: ['app'],
  hdt_nps_responses: ['app'],
  hda_ticket_summaries: ['app'],
  hda_message_translations: ['app'],
  hdh_calls: ['app'],
  hdh_threads: ['app'],
  hdn_notifications: ['app'],
  hdu_memberships: ['app', 'auth'],
  hdu_invitations: ['app', 'auth'],
  hdu_organizations: ['app', 'auth'],
};
const CASES = Object.entries(SCOPED).flatMap(([table, roles]) => roles.map((role) => ({ table, role, pool: pools[role] as Pool })));

const scoped = (orgId: string): SystemActor => ({ ...system, orgId });

/** Строки обеих организаций в каждой таблице. Общая подготовка наполняет не все: недостающее добавляется здесь. */
async function seed(): Promise<Fixture> {
  const f = await seedTwoOrgs();
  const account = (await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash) values ('test', 'Область', encode(sha256('scope'::bytea), 'hex')) returning account_id`)).rows[0].account_id;
  for (const [org, user, t] of [
    [f.orgA.orgId, f.aUser.userId, f.tickets.aOrg],
    [f.orgB.orgId, f.bUser.userId, f.tickets.bOrg],
  ] as const) {
    const message = (await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Javob', false) returning message_id`, [org, t.ticketId, f.l1.userId])).rows[0].message_id;
    await pools.root.query(`insert into hdt_message_originals (message_id, org_id, ticket_id, body, translated_to, reviewed_by) values ($1, $2, $3, 'Ответ', 'uz', $4)`, [message, org, t.ticketId, f.l1.userId]);
    await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state) values ($1, $2, 'skipped')`, [org, user]);
    await pools.root.query(`insert into hda_ticket_summaries (org_id, ticket_id, message_count, locale, requested_by) values ($1, $2, 1, 'ru', $3)`, [org, t.ticketId, f.l1.userId]);
    await pools.root.query(`insert into hda_message_translations (org_id, ticket_id, message_id, locale, requested_by) values ($1, $2, $3, 'ru', $4)`, [org, t.ticketId, message, f.l1.userId]);
    await pools.root.query(`insert into hdh_calls (account_id, external_call_id, direction, org_id, started_on) values ($1, $2, 'in', $3, now())`, [account, `call-${org}`, org]);
    await pools.root.query(`insert into hdh_threads (account_id, kind, external_id, org_id) values ($1, 'group', $2, $3)`, [account, `thread-${org}`, org]);
  }
  // Неопознанный звонок и диалог без организации.
  await pools.root.query(`insert into hdh_calls (account_id, external_call_id, direction, started_on) values ($1, 'call-none', 'in', now())`, [account]);
  await pools.root.query(`insert into hdh_threads (account_id, kind, external_id) values ($1, 'group', 'thread-none')`, [account]);
  return f;
}

const orgsOf = (pool: Pool, actor: Actor, table: string): Promise<(string | null)[]> =>
  asActor(pool, actor, async (c) => (await c.query(`select distinct org_id from ${table} order by org_id nulls last`)).rows.map((r) => r.org_id));

test('система с областью читает строки только своей организации, без области видит обе', async () => {
  const f = await seed();
  const [a, b] = [f.orgA.orgId, f.orgB.orgId];
  for (const { table, role, pool } of CASES) {
    const all = await orgsOf(pool, system, table);
    expect(all, `${table} под hub_${role} без области`).toEqual(expect.arrayContaining([a, b]));
    expect(await orgsOf(pool, scoped(a), table), `${table} под hub_${role}, область А`).toEqual([a]);
    expect(await orgsOf(pool, scoped(b), table), `${table} под hub_${role}, область Б`).toEqual([b]);
  }
  // Строка без организации системе с областью не видна, без области видна, как раньше.
  expect(await orgsOf(pools.app, system, 'hdh_calls')).toContain(null);
  expect(await orgsOf(pools.app, system, 'hdh_threads')).toContain(null);
});

test('система с областью не меняет строк другой организации', async () => {
  const f = await seed();
  const checked: string[] = [];
  for (const { table, role, pool } of CASES) {
    const allowed = (await pools.root.query(`select has_column_privilege($1, $2, 'modified_on', 'UPDATE') as ok`, [`hub_${role}`, table])).rows[0].ok as boolean;
    if (!allowed) continue;
    const touched = (actor: Actor) => asActor(pool, actor, async (c) => (await c.query(`update ${table} set modified_on = now() where org_id = $1`, [f.orgB.orgId])).rowCount);
    const before = await touched(system);
    expect(await touched(scoped(f.orgA.orgId)), `${table} под hub_${role}`).toBe(0);
    if (before) checked.push(`${role}:${table}`);
  }
  // Проверка не пустая: без области система эти строки меняет.
  expect(checked).toEqual(expect.arrayContaining(['app:hdt_tickets', 'auth:hdu_memberships', 'auth:hdu_organizations']));
});

test('система с областью не вставляет строку другой организации', async () => {
  const f = await seed();
  const insert = (actor: Actor, org: string, ticketId: string) =>
    asActor(pools.app, actor, (c) => c.query(`insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, payload, is_internal) values ($1, $2, 'queue', 'system', '{}', true)`, [org, ticketId]));
  await insert(scoped(f.orgA.orgId), f.orgA.orgId, f.tickets.aOrg.ticketId);
  await insert(system, f.orgB.orgId, f.tickets.bOrg.ticketId);
  await expect(insert(scoped(f.orgA.orgId), f.orgB.orgId, f.tickets.bOrg.ticketId)).rejects.toThrow(/row-level security/);
});

test('у каждой таблицы одна ограничивающая политика на чтение и запись', async () => {
  const found = await pools.owner.query(
    `select tablename, permissive, cmd, roles::text[] as roles, qual = with_check as same from pg_policies where policyname = tablename || '_system_scope' order by 1`,
  );
  expect(found.rows).toEqual(
    Object.entries(SCOPED)
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([tablename, roles]) => ({ tablename, permissive: 'RESTRICTIVE', cmd: 'ALL', roles: roles.map((r) => `hub_${r}`), same: true })),
  );
});

test('клиенту, сотруднику и AI-сотруднику переменная области ничего не меняет', async () => {
  const f = await seed();
  const agent = await seedAgentToken();
  for (const actor of [f.aUser.actor, f.aAdmin.actor, f.l1.actor, f.care.actor, f.adminStaff.actor, agent.actor] as Actor[])
    for (const { table, role, pool } of CASES) {
      const count = (scope: string) =>
        asActor(pool, actor, async (c) => {
          await c.query(`select set_config('app.system_org_id', $1, true)`, [scope]);
          return (await c.query(`select count(*)::int as n from ${table}`)).rows[0].n as number;
        }).catch((error: unknown) => {
          expect(String(error)).toMatch(/permission denied/);
          return 'нет права';
        });
      expect(await count(f.orgB.orgId), `${table} под hub_${role}, ${actor.type}`).toBe(await count(''));
    }
});

test('withActor и withIdentity передают область базе, в следующую транзакцию она не переходит', async () => {
  const f = await seed();
  const count = sql`select count(distinct org_id)::int as n from hdu_organizations`;
  for (const run of [withActor, withIdentity]) {
    expect((await run(scoped(f.orgA.orgId), (tx) => tx.execute<{ n: number }>(count))).rows[0]!.n).toBe(1);
    expect((await run(system, (tx) => tx.execute<{ n: number }>(count))).rows[0]!.n).toBeGreaterThan(1);
  }
  const client = await pools.app.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.actor_type', 'system', true), set_config('app.system_org_id', $1, true)`, [f.orgA.orgId]);
    await client.query('commit');
    expect((await client.query(`select nullif(current_setting('app.system_org_id', true), '') as v`)).rows[0].v).toBeNull();
  } finally {
    client.release();
  }
});
