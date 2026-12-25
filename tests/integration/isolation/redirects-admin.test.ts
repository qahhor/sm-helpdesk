import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { staffCtx } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { member } from '../helpers/kb-flow';
import { seedAgentToken } from '../helpers/agent';
import { seedTwoOrgs } from './fixture';

// План HDK3, Ж2 (миграция 0623, решение 0676): прямые запросы под ролью приложения. Прежние адреса справки читает, добавляет и
// удаляет только администратор портала; цель строки и счётчик он не меняет. Остальным таблица закрыта, как раньше.

const tried = (actor: Actor, sql: string) =>
  asActor(pools.app, actor, (db) => db.query(sql)).then((result) => result.rowCount, (error) => error.code as string);
const READ = `select 1 from hdk_redirects`;
const ADD = `insert into hdk_redirects (from_path, to_path) values ('/kb/novyi', '/kb')`;
const DROP = `delete from hdk_redirects where from_path = '/kb/old'`;

test('клиенты обеих организаций, посетитель, AI-сотрудник и другие сотрудники не видят и не меняют ни строки', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`insert into hdk_redirects (from_path, to_path) values ('/kb/old', '/kb')`);
  const actors: Actor[] = [f.aUser.actor, f.aAdmin.actor, f.bAdmin.actor, { type: 'public' }, (await seedAgentToken()).actor, f.l1.actor, f.care.actor];
  for (const role of ['agent_l2', 'product', 'sales'] as const) actors.push(staffCtx(await member(role)).actor);
  // Управляющий всеми базами (уровень 5) без роли администратора тоже не видит.
  actors.push(staffCtx(await member('care', 5)).actor);
  for (const actor of actors) {
    const label = JSON.stringify(actor);
    expect(await tried(actor, READ), label).toBe(0);
    expect(await tried(actor, ADD), label).toBe('42501');
    expect(await tried(actor, DROP), label).toBe(0);
  }
  expect((await pools.root.query(READ)).rowCount).toBe(1);
});

test('администратор читает, добавляет и удаляет, но не подменяет адреса портала, цель и счётчик', async () => {
  await seedTwoOrgs();
  await pools.root.query(`insert into hdk_redirects (from_path, to_path) values ('/kb/old', '/kb')`);
  const admin = staffCtx(await member('admin')).actor;
  expect(await tried(admin, READ)).toBe(1);
  expect(await tried(admin, ADD)).toBe(1);
  expect(await tried(admin, DROP)).toBe(1);
  for (const [sql, code] of [
    [`insert into hdk_redirects (from_path, to_path) values ('/kb/a/7-zakaz', '/kb')`, '42501'],
    [`insert into hdk_redirects (from_path, to_path) values ('/kb/s/7', '/kb')`, '42501'],
    [`insert into hdk_redirects (from_path, to_path, hits) values ('/kb/x', '/kb', 5)`, '42501'],
    [`insert into hdk_redirects (from_path, to_path) values ('/kb/x', '//evil.example')`, '23514'],
    [`insert into hdk_redirects (from_path, to_path) values ('/kb/x', '/agent')`, '23514'],
    [`update hdk_redirects set to_path = '/kb/s/1'`, '42501'],
  ] as const) expect(await tried(admin, sql), sql).toBe(code);
  // Политики изменения у администратора нет: счётчик остаётся системе.
  expect(await tried(admin, `update hdk_redirects set hits = 9`)).toBe(0);
});
