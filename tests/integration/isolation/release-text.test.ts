import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { member } from '../helpers/kb-flow';
import { staffCtx } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { seedTwoOrgs } from './fixture';

// План HDK3, Г2 (миграция 0621, решение 0670): прямые запросы под ролью приложения. У опубликованного релиза product и
// admin меняют только столбцы с текстом. Клиенты обеих организаций, посетитель, система и остальные сотрудники не меняют
// ничего.

async function fixture() {
  const f = await seedTwoOrgs();
  const { rows: [release] } = await pools.root.query(`insert into hdk_releases (version, released_at, status, audience) values ('8.21', current_date, 'published', 'public') returning release_id`);
  const id = release.release_id as string;
  await pools.root.query(`insert into hdk_release_translations values ($1, 'ru', 'Заголовок', 'Вступление')`, [id]);
  const { rows: [item] } = await pools.root.query(`insert into hdk_release_items (release_id, kind, position) values ($1, 'new', 0) returning item_id`, [id]);
  await pools.root.query(`insert into hdk_release_item_translations values ($1, 'ru', 'Пункт')`, [item.item_id]);
  return { f, id, item: item.item_id as string };
}
const snapshot = async (id: string) => (await pools.root.query(
  `select r, t, i, x from hdk_releases r join hdk_release_translations t using (release_id) join hdk_release_items i using (release_id)
     join hdk_release_item_translations x using (item_id) where r.release_id = $1`, [id])).rows;
/** Сколько строк изменилось; отказ прав (42501) это тоже ноль. */
const tried = (actor: Actor, sql: string, params: unknown[]) =>
  asActor(pools.app, actor, (db) => db.query(sql, params)).then((result) => result.rowCount, (error) => {
    expect(error.code, `${sql}: ${error.message}`).toBe('42501');
    return 0;
  });

const TEXT: [string, 'id' | 'item'][] = [
  [`update hdk_release_translations set title = 'Чужое', intro = 'Чужое' where release_id = $1`, 'id'],
  [`update hdk_release_item_translations set text = 'Чужое' where item_id = $1`, 'item'],
];
const REST: [string, 'id' | 'item'][] = [
  [`update hdk_releases set version = '8.99' where release_id = $1`, 'id'],
  [`update hdk_releases set audience = 'internal' where release_id = $1`, 'id'],
  [`update hdk_releases set released_at = current_date - 1 where release_id = $1`, 'id'],
  [`update hdk_releases set status = 'draft' where release_id = $1`, 'id'],
  [`update hdk_releases set revision = revision + 1 where release_id = $1`, 'id'],
  [`update hdk_release_translations set locale = 'en' where release_id = $1`, 'id'],
  [`update hdk_release_translations set release_id = release_id where release_id = $1`, 'id'],
  [`update hdk_release_item_translations set locale = 'en' where item_id = $1`, 'item'],
  [`update hdk_release_items set kind = 'fixed' where item_id = $1`, 'item'],
  [`update hdk_release_items set position = 5 where item_id = $1`, 'item'],
  [`insert into hdk_release_translations values ($1, 'uz', 'Yangi', '')`, 'id'],
  [`insert into hdk_release_item_translations values ($1, 'uz', 'Yangi')`, 'item'],
  [`insert into hdk_release_items (release_id, kind, position) values ($1, 'new', 1)`, 'id'],
  [`delete from hdk_release_translations where release_id = $1`, 'id'],
  [`delete from hdk_release_item_translations where item_id = $1`, 'item'],
  [`delete from hdk_release_items where item_id = $1`, 'item'],
];

test('клиенты обеих организаций, посетитель, система и другие сотрудники не меняют у релиза ничего', async () => {
  const w = await fixture();
  const before = await snapshot(w.id);
  const actors: Actor[] = [w.f.aUser.actor, w.f.aAdmin.actor, w.f.bAdmin.actor, { type: 'public' }, { type: 'system', job: 'test' }, w.f.l1.actor, w.f.care.actor, staffCtx(await member('agent_l2')).actor];
  for (const actor of actors)
    for (const [sql, key] of [...TEXT, ...REST]) expect(await tried(actor, sql, [w[key]]), `${JSON.stringify(actor)} ${sql}`).toBe(0);
  expect(await snapshot(w.id)).toEqual(before);
});

test('product и admin меняют только текст; версия, дата, аудитория, статус, состав и языки закрыты', async () => {
  const w = await fixture();
  const before = await snapshot(w.id);
  for (const actor of [w.f.adminStaff.actor, staffCtx(await member('product')).actor]) {
    for (const [sql, key] of REST) expect(await tried(actor, sql, [w[key]]), sql).toBe(0);
    expect(await snapshot(w.id)).toEqual(before);
    for (const [sql, key] of TEXT) expect(await tried(actor, sql, [w[key]]), sql).toBe(1);
    await pools.root.query(`update hdk_release_translations set title = 'Заголовок', intro = 'Вступление' where release_id = $1`, [w.id]);
    await pools.root.query(`update hdk_release_item_translations set text = 'Пункт' where item_id = $1`, [w.item]);
  }
});

test('право приложения только на столбцы с текстом; очередь сброса кеша напрямую не пополнить', async () => {
  const w = await fixture();
  // tables.ts видит только права на всю таблицу, поэтому точный набор столбцов закреплён здесь.
  const { rows } = await pools.owner.query(`select table_name, string_agg(column_name, ',' order by column_name) as columns from information_schema.column_privileges
    where grantee = 'hub_app' and table_schema = 'public' and privilege_type = 'UPDATE'
      and table_name in ('hdk_release_translations', 'hdk_release_items', 'hdk_release_item_translations') group by table_name order by table_name`);
  expect(rows).toEqual([{ table_name: 'hdk_release_item_translations', columns: 'text' }, { table_name: 'hdk_release_translations', columns: 'intro,title' }]);
  await expect(asActor(pools.app, w.f.adminStaff.actor, (db) => db.query(`select app.hdk_release_purge_add('8.21')`))).rejects.toMatchObject({ code: '42501' });
});
