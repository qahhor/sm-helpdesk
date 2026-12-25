import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { expect, test } from 'vitest';
import type { AppDb } from '@/db/client';
import { type Actor, createWithActor } from '@/db/with-actor';

// Актор public (веха K0, задача 1; ТЗ 18.10): посетитель без входа. У него нет пользователя, организации, роли и
// адреса, база получает только вид актора. Запрос не уходит в базу: поддельное подключение собирает первый запрос.

const dialect = new PgDialect();

function fakeDb() {
  const queries: { sql: string; params: unknown[] }[] = [];
  const tx = { execute: async (query: SQL) => void queries.push(dialect.sqlToQuery(query)) };
  const db = { transaction: async <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx) } as unknown as AppDb;
  return { db, queries };
}

function values(queries: { sql: string; params: unknown[] }[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const query of queries)
    for (const match of query.sql.matchAll(/set_config\('([a-z_.]+)', \$(\d+), true\)/g)) result[match[1]!] = String(query.params[Number(match[2]) - 1]);
  return result;
}

const visitor: Actor = { type: 'public' };

test('актор public ставит только вид актора, остальные переменные пусты', async () => {
  const { db, queries } = fakeDb();
  await createWithActor(db)(visitor, async () => null);
  expect(values(queries)).toEqual({
    'app.actor_type': 'public',
    'app.user_id': '',
    'app.org_id': '',
    'app.org_role': '',
    'app.staff_role': '',
    'app.client_ip': '',
    'app.agent_token_id': '',
    'app.agent_ticket_id': '',
    'app.system_org_id': '',
  });
});

test('лишние поля у актора public в базу не попадают', async () => {
  const { db, queries } = fakeDb();
  const forged = { type: 'public', userId: '019a0000-0000-7000-8000-00000000b001', orgId: '019a1111-1111-7111-8111-111111111111', ip: '10.0.0.1' } as unknown as Actor;
  await createWithActor(db)(forged, async () => null);
  expect(values(queries)).toMatchObject({ 'app.actor_type': 'public', 'app.user_id': '', 'app.org_id': '', 'app.system_org_id': '', 'app.client_ip': '' });
});

test('подключение hub_auth (withIdentity) актора public не принимает и транзакцию не открывает', async () => {
  const { db, queries } = fakeDb();
  await expect(createWithActor(db, 'auth')(visitor, async () => null)).rejects.toThrow(/public/);
  expect(queries).toEqual([]);
});
