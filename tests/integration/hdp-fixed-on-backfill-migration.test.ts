import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import type { SystemActor } from '@/db/with-actor';
import { migrate } from '../../scripts/db/migrate.mjs';
import { seedAgentToken } from './helpers/agent';
import { staffWithRole } from './helpers/auth';
import { asActor, dropMigratedObjects, pools } from './helpers/db';

// Находка B2 проверки волны 9, решение 0188: оператор 0108 под hub_owner не обновил ни одной строки (FORCE RLS, у
// владельца на hdp_problems только чтение), и у проблем, закрытых прямо из активного статуса до 0108, fixed_on пуст.
// Миграция 0141 ставит им момент закрытия временной политикой владельца в своей транзакции. Отклонённые черновики
// (после 0113 closed без fixed_on законно) и остальные строки не трогаются, отметки изменения тоже.

const MIGRATION = '0141_hdp_problems_fixed_on_backfill.sql';
const SYSTEM: SystemActor = { type: 'system', job: 'integration-test' };

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const snapshot = async () =>
  (await pools.root.query(`select internal_title, to_jsonb(p) as row from hdp_problems p order by internal_title`)).rows as { internal_title: string; row: Record<string, unknown> }[];
const policies = async () =>
  (await pools.root.query(`select polname, polcmd, polroles::regrole[]::text, pg_get_expr(polqual, polrelid) as q, pg_get_expr(polwithcheck, polrelid) as c
     from pg_policy where polrelid = 'public.hdp_problems'::regclass order by polname`)).rows;

// Свой предел: под нагрузкой полного прогона 30 с при пределе набора 30 с (план AU2, И3-4).
test('0141 backfills fixed_on of problems closed before 0108 only, keeps policies, FORCE RLS and stamps, idempotently', async () => {
  await dropMigratedObjects();
  await upTo('0108');

  // До 0108: закрытие прямо из "Исправляем" оставляло fixed_on пустым; закрытие через "Исправлено" его ставило.
  const care = (await staffWithRole('care')).actor;
  const l2 = (await staffWithRole('agent_l2')).actor;
  const insert = (title: string, status: string) =>
    asActor(pools.app, care, (c) => c.query(`insert into hdp_problems (internal_title, status) values ($1, $2) returning problem_id`, [title, status])).then((r) => r.rows[0].problem_id as string);
  const move = (id: string, ...statuses: string[]) =>
    statuses.reduce((p, status) => p.then(() => asActor(pools.app, care, (c) => c.query(`update hdp_problems set status = $2 where problem_id = $1`, [id, status])).then(() => undefined)), Promise.resolve());
  await move(await insert('a-old-closed-from-fixing', 'fixing'), 'closed');
  await move(await insert('b-old-closed-from-investigating', 'investigating'), 'closed');
  await move(await insert('c-old-fixed-then-closed', 'investigating'), 'fixed', 'closed');
  await insert('d-old-active', 'fixing');

  // После 0113 и до 0141: отклонённые черновики (AI-сотрудника и всплеска) закрыты без момента исправления законно.
  await upTo('0135');
  const token = await seedAgentToken({ tools: ['draft_known_problem'] });
  const agentDraft = randomUUID();
  await asActor(pools.app, token.actor, (c) => c.query(`insert into hdp_problems (problem_id, internal_title, status) values ($1, 'e-agent-rejected', 'draft')`, [agentDraft]));
  await asActor(pools.app, l2, (c) => c.query(`update hdp_problems set status = 'closed' where problem_id = $1`, [agentDraft]));
  const spike = randomUUID();
  await asActor(pools.app, SYSTEM, (c) => c.query(`insert into hdp_problems (problem_id, internal_title, status) values ($1, 'f-spike-rejected', 'draft')`, [spike]));
  await asActor(pools.app, l2, (c) => c.query(`update hdp_problems set status = 'closed' where problem_id = $1`, [spike]));
  await move(await insert('g-new-closed-from-fixing', 'fixing'), 'closed');

  await upTo('0141');
  const before = await snapshot();
  const policiesBefore = await policies();
  expect(before.filter((r) => r.row.status === 'closed' && r.row.fixed_on === null).map((r) => r.internal_title)).toEqual([
    'a-old-closed-from-fixing',
    'b-old-closed-from-investigating',
    'e-agent-rejected',
    'f-spike-rejected',
  ]);

  await migrate();
  const after = await snapshot();
  // Старым закрытым из активного статуса: момент закрытия. Остальные колонки и все прочие строки без изменений.
  const backfilled = new Set(['a-old-closed-from-fixing', 'b-old-closed-from-investigating']);
  expect(after.map((r) => r.internal_title)).toEqual(before.map((r) => r.internal_title));
  // migrate() доводит базу до последней миграции: колонки, добавленные позже 0141 (например, сбой сервиса 0372,
  // решение 0423), в сравнение не входят.
  for (const [index, row] of after.entries()) {
    const old = before[index].row;
    const same = Object.fromEntries(Object.keys(old).map((key) => [key, row.row[key]]));
    expect(same, row.internal_title).toEqual(backfilled.has(row.internal_title) ? { ...old, fixed_on: old.closed_on } : old);
  }
  expect(after.filter((r) => r.row.status === 'closed' && r.row.fixed_on === null).map((r) => [r.internal_title, r.row.draft_outcome])).toEqual([
    ['e-agent-rejected', 'rejected'],
    ['f-spike-rejected', null],
  ]);

  // Временной политики нет, набор политик прежний, принуждение RLS на месте, триггер отметок включён.
  expect(await policies()).toEqual(policiesBefore);
  const force = await pools.owner.query(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.hdp_problems'::regclass`);
  expect(force.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  const triggers = await pools.root.query(`select tgname, tgenabled from pg_trigger where tgrelid = 'public.hdp_problems'::regclass and not tgisinternal order by tgname`);
  expect(triggers.rows.every((t) => t.tgenabled === 'O')).toBe(true);

  // Повтор файла ничего не меняет.
  const sql = readFileSync(join('drizzle', MIGRATION), 'utf8');
  const client = await pools.owner.connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('commit');
  } finally {
    client.release();
  }
  expect(await snapshot()).toEqual(after);
  expect(await policies()).toEqual(policiesBefore);
}, 120_000);
