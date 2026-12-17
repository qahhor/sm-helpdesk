import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import type { StaffActor, SystemActor } from '@/db/with-actor';
import { migrate } from '../../scripts/db/migrate.mjs';
import { seedAgentToken } from './helpers/agent';
import { staffWithRole } from './helpers/auth';
import { asActor, dropMigratedObjects, pools } from './helpers/db';

// Волна 9, задача 3 (FR-MET-11; план W9, решение 9): миграция 0135 добавляет hdp_problems.is_agent_draft и
// draft_outcome и заполняет прошлые строки на базе, где черновики AI-сотрудника уже были (как в базе браузерных тестов
// и в production). Данные до 0135 пишутся теми же путями, что код до волны: черновик под актором agent, принятие и
// отклонение под актором сотрудника с записью журнала аудита. Повторное выполнение файла ничего не меняет.

const MIGRATION = '0135_hdp_problem_draft_outcome.sql';
const SYSTEM: SystemActor = { type: 'system', job: 'integration-test' };

type Row = { internal_title: string; is_agent_draft: boolean; draft_outcome: string | null; status: string; modified_on: Date };
const rows = async (): Promise<Row[]> =>
  (await pools.root.query(`select internal_title, is_agent_draft, draft_outcome, status, modified_on from hdp_problems order by internal_title`)).rows;

// Свой предел: тест откатывает схему базы воркера, обрыв по пределу набора 30 с под нагрузкой оставлял её старой и ронял следующие файлы (план AU2, И3-4).
test('migration backfills is_agent_draft from agent_bot authors and outcome consistent with audit records, idempotently', async () => {
  await dropMigratedObjects();
  const before = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < '0135')) cpSync(join('drizzle', name), join(before, name));
  await migrate({ dir: before });

  // Данные до 0135: так их писал код до волны 9.
  const token = await seedAgentToken({ tools: ['draft_known_problem'] });
  const l2 = (await staffWithRole('agent_l2')).actor;
  const staff = (await staffWithRole('care')).actor;
  const agentDraft = async (title: string): Promise<string> => {
    const problemId = randomUUID();
    await asActor(pools.app, token.actor, (c) => c.query(`insert into hdp_problems (problem_id, internal_title, status) values ($1, $2, 'draft')`, [problemId, title]));
    return problemId;
  };
  const decide = (actor: StaffActor, problemId: string, status: 'investigating' | 'closed') =>
    asActor(pools.app, actor, async (c) => {
      await c.query(`update hdp_problems set status = $2 where problem_id = $1`, [problemId, status]);
      await c.query(`insert into hdc_audit_log (action, object_type, object_id, diff) values ($1, 'problem', $2, '{}')`, [
        status === 'closed' ? 'problem.draft_rejected' : 'problem.draft_accepted',
        problemId,
      ]);
    });

  await agentDraft('a-waiting');
  await decide(l2, await agentDraft('b-accepted'), 'investigating');
  await decide(l2, await agentDraft('c-rejected'), 'closed');
  // Принятый, а потом закрытый обычным порядком: итог остаётся "принят".
  const later = await agentDraft('d-accepted-then-closed');
  await decide(l2, later, 'investigating');
  await asActor(pools.app, l2, (c) => c.query(`update hdp_problems set status = 'closed' where problem_id = $1`, [later]));
  // Черновик всплеска (система) и проблема сотрудника: не черновики AI-сотрудника.
  const spike = randomUUID();
  await asActor(pools.app, SYSTEM, (c) => c.query(`insert into hdp_problems (problem_id, internal_title, status) values ($1, 'e-spike', 'draft')`, [spike]));
  await decide(l2, spike, 'investigating');
  await asActor(pools.app, staff, (c) => c.query(`insert into hdp_problems (internal_title) values ('f-staff')`));
  const stampsBefore = new Map((await pools.root.query(`select internal_title, modified_on from hdp_problems`)).rows.map((r) => [r.internal_title, r.modified_on.getTime()]));

  await migrate();
  const after = await rows();
  expect(after.map(({ internal_title, is_agent_draft, draft_outcome, status }) => ({ internal_title, is_agent_draft, draft_outcome, status }))).toEqual([
    { internal_title: 'a-waiting', is_agent_draft: true, draft_outcome: null, status: 'draft' },
    { internal_title: 'b-accepted', is_agent_draft: true, draft_outcome: 'accepted', status: 'investigating' },
    { internal_title: 'c-rejected', is_agent_draft: true, draft_outcome: 'rejected', status: 'closed' },
    { internal_title: 'd-accepted-then-closed', is_agent_draft: true, draft_outcome: 'accepted', status: 'closed' },
    { internal_title: 'e-spike', is_agent_draft: false, draft_outcome: null, status: 'investigating' },
    { internal_title: 'f-staff', is_agent_draft: false, draft_outcome: null, status: 'investigating' },
  ]);
  // Итог черновиков AI-сотрудника сходится с журналом аудита: принятые и отклонённые те же.
  const audit = await pools.root.query(
    `select p.internal_title, a.action from hdc_audit_log a join hdp_problems p on p.problem_id::text = a.object_id
      where a.action in ('problem.draft_accepted', 'problem.draft_rejected') and p.is_agent_draft order by p.internal_title`,
  );
  expect(audit.rows.map((r) => [r.internal_title, r.action === 'problem.draft_accepted' ? 'accepted' : 'rejected'])).toEqual(
    after.filter((r) => r.is_agent_draft && r.draft_outcome !== null).map((r) => [r.internal_title, r.draft_outcome]),
  );
  // Заполнение идёт перезаписью таблицы: отметки изменения строк не тронуты, принуждение RLS не снималось.
  expect(new Map(after.map((r) => [r.internal_title, r.modified_on.getTime()]))).toEqual(stampsBefore);
  const force = await pools.owner.query(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.hdp_problems'::regclass`);
  expect(force.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  // Временная функция заполнения не осталась в базе.
  expect((await pools.root.query(`select count(*)::int as n from pg_proc where proname like 'hdp_problems_backfill%'`)).rows[0].n).toBe(0);

  // Повтор файла: те же значения; итог, уже записанный кодом, не теряется.
  await pools.root.query(`update hdp_problems set draft_outcome = 'accepted' where problem_id = $1`, [spike]);
  const expected = (await rows()).map(({ internal_title, is_agent_draft, draft_outcome }) => ({ internal_title, is_agent_draft, draft_outcome }));
  const sql = readFileSync(join('drizzle', MIGRATION), 'utf8');
  const client = await pools.owner.connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('commit');
  } finally {
    client.release();
  }
  expect((await rows()).map(({ internal_title, is_agent_draft, draft_outcome }) => ({ internal_title, is_agent_draft, draft_outcome }))).toEqual(expected);

  // Ограничение: отклонённый только закрытый, у черновика итога нет.
  await expect(pools.root.query(`update hdp_problems set draft_outcome = 'rejected' where internal_title = 'b-accepted'`)).rejects.toThrow(/hdp_problems_c9/);
  await expect(pools.root.query(`update hdp_problems set draft_outcome = 'accepted' where internal_title = 'a-waiting'`)).rejects.toThrow(/hdp_problems_c9/);
}, 120_000);
