import { expect, test } from 'vitest';
import type { Actor, PublicActor } from '@/db/with-actor';
import { asActor, pools } from '../helpers/db';
import { seedEverything } from './seed-everything';

// Веха CA, поток А (ТЗ 19.20, строки C-I5 и C-I6; решение 0311): метки строк изоляции этапа 3 отдельными тестами рядом с
// реестром (существующие тесты изоляции не меняются). Проверка запросами напрямую в базу с переменными актора: так ошибка
// политики видна, даже если сервис её маскирует. Таблицы заполнены, поэтому "пусто" значит "закрыто политикой".

const PUBLIC: PublicActor = { type: 'public' };

/** Строки, которые актор видит; отказ в праве на таблицу тоже значит "ничего не видно". */
const visible = (actor: Actor, sql: string, params: unknown[] = []) =>
  asActor(pools.app, actor, (c) => c.query(sql, params)).then(
    (r) => r.rows as Record<string, unknown>[],
    (error: unknown) => {
      expect(String(error)).toMatch(/permission denied/);
      return [];
    },
  );

test('C-I5: клиент своей и чужой организации, посетитель и AI-сотрудник не видят строк каналов, звонков, записей и расшифровок', async () => {
  const f = await seedEverything();
  const ids = async (sql: string) => (await pools.root.query(sql)).rows.map((r) => Object.values(r)[0] as string);
  const tables: Record<string, { key: string; ids: string[] }> = {
    hdh_threads: { key: 'thread_id', ids: await ids('select thread_id from hdh_threads') },
    hdh_inbound: { key: 'inbound_id', ids: await ids('select inbound_id from hdh_inbound') },
    hdh_calls: { key: 'call_id', ids: await ids('select call_id from hdh_calls') },
    hdh_call_transcripts: { key: 'call_id', ids: await ids('select call_id from hdh_call_transcripts') },
    hdh_call_recordings: { key: 'call_id', ids: await ids('select call_id from hdh_call_recordings') },
  };
  // Набор заполнен: у клиента A есть диалог, событие и звонок с записью и расшифровкой по его обращению.
  for (const [table, { ids: found }] of Object.entries(tables)) expect(found.length, table).toBeGreaterThan(0);
  const actors: [string, Actor][] = [
    ['клиент своей организации', f.aUser.actor],
    ['администратор клиента своей организации', f.aAdmin.actor],
    ['клиент чужой организации', f.bUser.actor],
    ['посетитель', PUBLIC],
    ['AI-сотрудник с действующим токеном', f.agent],
  ];
  for (const [who, actor] of actors)
    for (const [table, { key, ids: found }] of Object.entries(tables)) {
      expect(await visible(actor, `select * from ${table}`), `${who}: ${table}`).toEqual([]);
      // По прямому идентификатору тоже ничего.
      expect(await visible(actor, `select * from ${table} where ${key} = any($1::uuid[])`, [found]), `${who}: ${table} по идентификатору`).toEqual([]);
    }
  // Контроль: сотрудник поддержки строки видит.
  expect((await visible(f.care.actor, 'select call_id from hdh_calls')).length).toBeGreaterThan(0);
});

test('C-I6: клиент видит только свои привязки каналов, чужие не видны и по прямому запросу', async () => {
  const f = await seedEverything();
  const externalIds = async (actor: Actor, sql = 'select external_id from hdu_contact_identities', params: unknown[] = []) =>
    (await visible(actor, sql, params)).map((r) => r.external_id as string).sort();
  expect(await externalIds(f.aUser.actor)).toEqual(['777001']);
  expect(await externalIds(f.bUser.actor)).toEqual(['777002']);
  // Администратор клиента не видит привязок своих участников.
  expect(await externalIds(f.aAdmin.actor)).toEqual([]);
  // Чужая привязка по пользователю и по внешнему номеру.
  expect(await externalIds(f.aUser.actor, 'select external_id from hdu_contact_identities where user_id = $1', [f.bUser.userId])).toEqual([]);
  expect(await externalIds(f.aUser.actor, `select external_id from hdu_contact_identities where external_id = '777002'`)).toEqual([]);
  expect(await externalIds(f.aAdmin.actor, 'select external_id from hdu_contact_identities where user_id = $1', [f.aUser.userId])).toEqual([]);
  // Посетитель и AI-сотрудник не видят ни одной.
  expect(await externalIds(PUBLIC)).toEqual([]);
  expect(await externalIds(f.agent)).toEqual([]);
  // Контроль: в таблице обе привязки.
  expect((await pools.root.query(`select count(*)::int as n from hdu_contact_identities where external_id in ('777001', '777002')`)).rows[0].n).toBe(2);
});
