import { expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { AI_RUNS_RETENTION_MONTHS, cleanupAiRuns } from '@/modules/hda/api/runs';
import { agentL1, asActor, pools } from './helpers/db';

// Срок хранения журнала вызовов AI (план DB1, задача DB1-6; решение 0334, владелец 12.12.2026: 13 месяцев). Ночная
// очистка (шаг ai_runs задачи maintenance.cleanup) удаляет более старые вызовы. Вызов, отмеченный неверным и ещё не
// разобранный, остаётся до разбора. Более свежий вызов не удаляет и ошибочный вызов: его не пускает политика базы.

const SYSTEM: SystemActor = { type: 'system', job: 'maintenance.cleanup' };
const DAY_MS = 86_400_000;

/** Вызов с заданным временем: под суперпользователем без триггеров (время записи ставит база). */
async function runAt(createdOn: Date, model: string, flagged = false, reviewed = false): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      // Отметивший сотрудник: случайный идентификатор, ссылки при session_replication_role = replica не проверяются.
      `insert into hda_runs (purpose, model, outcome, created_on, flagged_by, flagged_on, flag_reason, review_result)
       values ('first_line', $1, 'ok', $2, case when $3 then gen_random_uuid() end, case when $3 then $2::timestamptz end,
               case when $3 then 'wrong_solution' end, case when $4 then 'confirmed' end)`,
      [model, createdOn, flagged, reviewed],
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const remaining = () =>
  pools.root.query(`select model from hda_runs where model like 'ret-%' order by model`).then((r) => r.rows.map((x) => x.model as string));

test('вызовы старше 13 месяцев удаляются, моложе остаются, неразобранная отметка "неверно" ждёт разбора', async () => {
  expect(AI_RUNS_RETENTION_MONTHS).toBe(13);
  const now = new Date();
  const border = new Date(now);
  border.setUTCMonth(border.getUTCMonth() - 13);
  await runAt(new Date(border.getTime() - DAY_MS), 'ret-older-by-day');
  await runAt(new Date(border.getTime() - 400 * DAY_MS), 'ret-two-years');
  await runAt(new Date(border.getTime() + DAY_MS), 'ret-younger-by-day');
  await runAt(new Date(now.getTime() - DAY_MS), 'ret-yesterday');
  await runAt(new Date(border.getTime() - 30 * DAY_MS), 'ret-flagged-pending', true, false);
  await runAt(new Date(border.getTime() - 30 * DAY_MS), 'ret-flagged-reviewed', true, true);

  expect(await cleanupAiRuns(SYSTEM, now)).toBe(3);
  expect(await remaining()).toEqual(['ret-flagged-pending', 'ret-yesterday', 'ret-younger-by-day']);
  // Повтор ничего не удаляет.
  expect(await cleanupAiRuns(SYSTEM, now)).toBe(0);
});

test('ошибочные часы, прямое удаление системой и удаление сотрудником не трогают вызов моложе 13 месяцев', async () => {
  const now = new Date();
  await runAt(new Date(now.getTime() - 200 * DAY_MS), 'ret-half-year');
  await runAt(new Date(now.getTime() - 60_000), 'ret-minute');
  // Часы на 10 лет вперёд: запрос выбрал бы обе строки, политика базы их не пускает.
  expect(await cleanupAiRuns(SYSTEM, new Date(now.getTime() + 3650 * DAY_MS))).toBe(0);
  expect((await asActor(pools.app, SYSTEM, (c) => c.query(`delete from hda_runs where model like 'ret-%'`))).rowCount).toBe(0);
  // У сотрудника права удаления нет совсем.
  await expect(asActor(pools.app, agentL1, (c) => c.query(`delete from hda_runs where model like 'ret-%'`))).resolves.toMatchObject({ rowCount: 0 });
  expect(await remaining()).toEqual(['ret-half-year', 'ret-minute']);
});

/** Предложение разбора к вызову (план MR3, задача А): под суперпользователем без проверки ссылок на обращение. */
async function suggestionFor(model: string, field: string): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into hda_triage_suggestions (org_id, ticket_id, run_id, field, value, created_on)
       select gen_random_uuid(), gen_random_uuid(), run_id, $2, 'Заголовок', created_on from hda_runs where model = $1`,
      [model, field],
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const suggestions = () =>
  pools.root
    .query(`select r.model from hda_triage_suggestions s join hda_runs r using (run_id) where r.model like 'ret-%' order by r.model`)
    .then((r) => r.rows.map((x) => x.model as string));

test('MR3 А: предложения разбора старого вызова удаляются вместе с ним, очистка не падает на внешнем ключе', async () => {
  const now = new Date();
  const border = new Date(now);
  border.setUTCMonth(border.getUTCMonth() - 13);
  await runAt(new Date(border.getTime() - 10 * DAY_MS), 'ret-triage-old');
  await runAt(new Date(border.getTime() + 10 * DAY_MS), 'ret-triage-young');
  await runAt(new Date(border.getTime() - 10 * DAY_MS), 'ret-triage-flagged', true, false);
  await suggestionFor('ret-triage-old', 'title');
  await suggestionFor('ret-triage-old', 'summary');
  await suggestionFor('ret-triage-young', 'title');
  await suggestionFor('ret-triage-flagged', 'title');

  expect(await cleanupAiRuns(SYSTEM, now)).toBe(1);
  expect(await remaining()).toEqual(['ret-triage-flagged', 'ret-triage-young']);
  expect(await suggestions()).toEqual(['ret-triage-flagged', 'ret-triage-young']);
  // Сотрудник предложения не удаляет, система свежие тоже не удаляет.
  expect((await asActor(pools.app, agentL1, (c) => c.query(`delete from hda_triage_suggestions`))).rowCount).toBe(0);
  const young = `delete from hda_triage_suggestions where run_id in (select run_id from hda_runs where model = 'ret-triage-young')`;
  expect((await asActor(pools.app, SYSTEM, (c) => c.query(young))).rowCount).toBe(0);
});

test('отклоняет вызов не от системы', async () => {
  await expect(cleanupAiRuns(agentL1 as unknown as SystemActor)).rejects.toThrow();
});
