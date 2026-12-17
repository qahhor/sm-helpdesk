import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { DEFAULT_ROLE_LEVELS, SPACE_CODES } from '@/modules/hdk/pref';
import { migrate } from '../../scripts/db/migrate.mjs';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, dropMigratedObjects, pools } from './helpers/db';

// Веха K2, задача 3 (ТЗ 18.5, строки 4229-4236; решение владельца 0220, пункт 2, вариант Б; решение 0211). Миграция
// 0163 переводит записи ролей трёх пространств по умолчанию с уровней K0 на таблицу 18.5: запись меняется, только если
// в ней значение K0 (изменённое администратором остаётся), по каждой изменённой строка журнала kb.level_changed от
// системы и одна kb.role_levels_migrated с числами. Миграция 0162 даёт пространствам признак "открыто AI-сотруднику"
// так, что выдача агента не меняется. Код проверяет уровень в пространстве, а не роль: тот же ответ, что база.

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const roleLevels = async () =>
  (await pools.root.query(`select s.code, m.role, m.level from hdk_space_members m join hdk_spaces s using (space_id) where m.role is not null order by s.code, m.role`)).rows.map(
    (r) => `${r.code}.${r.role}=${r.level}`,
  );
const policies = (table: string) =>
  pools.root
    .query(
      `select polname, polcmd, polroles::regrole[]::text, pg_get_expr(polqual, polrelid) as q, pg_get_expr(polwithcheck, polrelid) as c from pg_policy where polrelid = $1::regclass order by polname`,
      [table],
    )
    .then((r) => r.rows);
const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
const AGENT = { type: 'agent', tokenId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002', tools: [], ticketId: null } as const;
const agentSpaces = async () => ((await asActor(pools.app, AGENT, (c) => c.query(`select app.agent_kb_spaces() as ids`))).rows[0].ids as string[]).sort();

test('role records after migration match the chosen variant', async () => {
  const expected = SPACE_CODES.flatMap((code) => Object.entries(DEFAULT_ROLE_LEVELS[code]).map(([role, level]) => `${code}.${role}=${level}`)).sort();
  expect(await roleLevels()).toEqual(expected);
  // Вариант Б на деле: вторая линия рецензирует в Справке, product пишет и рецензирует в Справке и "Для клиентов",
  // первая линия остаётся автором во "Внутреннем".
  expect(DEFAULT_ROLE_LEVELS.help.agent_l2).toBe(3);
  expect([DEFAULT_ROLE_LEVELS.help.product, DEFAULT_ROLE_LEVELS.clients.product, DEFAULT_ROLE_LEVELS.internal.product]).toEqual([3, 3, 1]);
  expect(DEFAULT_ROLE_LEVELS.internal.agent_l1).toBe(2);
});

// Свой предел: под нагрузкой полного прогона 19 с при пределе набора 30 с (план AU2, И3-4).
test('role records changed by admin before migration are kept', async () => {
  await dropMigratedObjects();
  await upTo('0163');
  // Администратор до миграции: agent_l2 в Справке 2, product "Для клиентов" 0; личная запись и своё пространство.
  const help = await spaceId('help');
  const clients = await spaceId('clients');
  await pools.root.query(`update hdk_space_members set level = 2 where space_id = $1 and role = 'agent_l2'`, [help]);
  await pools.root.query(`update hdk_space_members set level = 0 where space_id = $1 and role = 'product'`, [clients]);
  const product = await staffWithRole('product');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1)`, [help, product.userId]);
  const partners = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('partners', 'clients') returning space_id`)).rows[0].space_id as string;
  await pools.root.query(`insert into hdk_space_members (space_id, role, level) values ($1, 'product', 1), ($1, 'agent_l2', 4)`, [partners]);

  await migrate();

  expect(await roleLevels()).toEqual(
    [
      'clients.admin=5',
      'clients.agent_l1=2',
      'clients.agent_l2=4',
      'clients.care=4',
      'clients.product=0',
      // Роль продаж (миграция 0328, решение 0348): уровень 1 во всех пространствах по умолчанию.
      'clients.sales=1',
      'help.admin=5',
      'help.agent_l1=2',
      'help.agent_l2=2',
      'help.care=4',
      'help.product=3',
      'help.sales=1',
      'internal.admin=5',
      'internal.agent_l1=2',
      'internal.agent_l2=4',
      'internal.care=4',
      'internal.product=1',
      'internal.sales=1',
      'partners.agent_l2=4',
      'partners.product=1',
    ].sort(),
  );
  expect((await pools.root.query(`select level from hdk_space_members where user_id = $1`, [product.userId])).rows).toEqual([{ level: 1 }]);
}, 120_000);

// Свой предел: под нагрузкой полного прогона 23 с при пределе набора 30 с (план AU2, И3-4).
test('each changed record has an audit row', async () => {
  await dropMigratedObjects();
  await upTo('0163');
  const auditPolicies = await policies('hdc_audit_log');
  const membersPolicies = await policies('hdk_space_members');
  await pools.root.query(`update hdk_space_members set level = 2 where role = 'agent_l2' and space_id = (select space_id from hdk_spaces where code = 'help')`);

  await migrate();

  const all = (await pools.root.query(`select actor_type, actor_id, object_type, object_id, diff from hdc_audit_log where action = 'kb.level_changed' order by diff ->> 'code', diff ->> 'role'`)).rows;
  // Миграция 0328 (роль продаж, решение 0348) пишет по строке на пространство по умолчанию.
  expect(all.filter((r) => r.diff.migration === '0328').map((r) => [r.diff.code, r.diff.role, r.diff.from, r.diff.to])).toEqual([
    ['clients', 'sales', null, 1],
    ['help', 'sales', null, 1],
    ['internal', 'sales', null, 1],
  ]);
  const rows = all.filter((r) => r.diff.migration === '0163');
  expect(rows).toEqual([
    { actor_type: 'system', actor_id: null, object_type: 'kb_space', object_id: await spaceId('clients'), diff: { code: 'clients', role: 'product', from: 1, to: 3, migration: '0163' } },
    { actor_type: 'system', actor_id: null, object_type: 'kb_space', object_id: await spaceId('help'), diff: { code: 'help', role: 'product', from: 1, to: 3, migration: '0163' } },
  ]);
  const summary = (await pools.root.query(`select actor_type, actor_id, object_type, diff from hdc_audit_log where action = 'kb.role_levels_migrated'`)).rows;
  expect(summary).toEqual([{ actor_type: 'system', actor_id: null, object_type: 'kb_space', diff: { variant: 'B', changed: 2, kept: 1 } }]);
  // Временная политика записи журнала снята в той же транзакции: политики журнала и уровней прежние, FORCE на месте.
  expect(await policies('hdc_audit_log')).toEqual(auditPolicies);
  expect(await policies('hdk_space_members')).toEqual(membersPolicies);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
  expect((await pools.root.query(`select relforcerowsecurity from pg_class where relname in ('hdc_audit_log', 'hdk_space_members', 'hdk_spaces')`)).rows.every((r) => r.relforcerowsecurity)).toBe(true);
}, 120_000);

// Свой предел: под нагрузкой полного прогона 26 с при пределе набора 30 с (план AU2, И3-4).
test('agent output of the default spaces is the same before and after migrations 0162 and 0163', async () => {
  await dropMigratedObjects();
  await upTo('0162');
  // Своё пространство, закрытое второй линии, и открытое ей уровнем 1: правило 0199 до миграции.
  const closed = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('secret', 'clients') returning space_id`)).rows[0].space_id as string;
  const open = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('partners', 'internal') returning space_id`)).rows[0].space_id as string;
  await pools.root.query(`insert into hdk_space_members (space_id, role, level) values ($1, 'agent_l2', 0), ($2, 'agent_l2', 1)`, [closed, open]);
  const before = await agentSpaces();
  expect(before).toEqual([await spaceId('help'), await spaceId('clients'), await spaceId('internal'), open].sort());

  await migrate();

  expect(await agentSpaces()).toEqual(before);
  expect((await pools.root.query(`select code, ai_visible from hdk_spaces order by code`)).rows).toEqual([
    { code: 'clients', ai_visible: true },
    { code: 'help', ai_visible: true },
    { code: 'internal', ai_visible: true },
    { code: 'partners', ai_visible: true },
    { code: 'secret', ai_visible: false },
  ]);
}, 120_000);

test('code checks follow the level: product with a personal level 2 writes a draft', async () => {
  const doc = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'plevels001' }, content: [{ type: 'text', text: 'Текст' }] }] };
  const draft = (audience: 'internal' | 'clients') => ({ locale: 'ru', title: 'Черновик', audience, doc });
  const product = await staffWithRole('product');
  // Во "Внутреннем" product читатель: код отказывает так же, как база.
  await expect(createDraftArticle(staffCtx(product), draft('internal'))).rejects.toMatchObject({ code: 'forbidden' });
  // Личный уровень автора: код пускает (на этапе 1 его остановила бы роль).
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [await spaceId('internal'), product.userId]);
  expect((await createDraftArticle(staffCtx(product), draft('internal'))).number).toBeGreaterThan(0);
  // "Для клиентов" product рецензент по 18.5: пишет и там.
  expect((await createDraftArticle(staffCtx(await staffWithRole('product')), draft('clients'))).number).toBeGreaterThan(0);
  // Первая линия с личным уровнем читателя: отказ кода, а не базы.
  const l1 = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1)`, [await spaceId('clients'), l1.userId]);
  await expect(createDraftArticle(staffCtx(l1), draft('clients'))).rejects.toMatchObject({ code: 'forbidden' });
});
