import { createHash } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { AI_SERVICE_KEEP, cleanupAiService } from '@/modules/hda/api/service-cleanup';
import { agentL1, asActor, pools } from './helpers/db';

// Сроки хранения служебных данных AI (разбор модуля hda, план MR3, задача В; решение 0360, владелец 12.12.2026).
// Ночная очистка (шаг ai_service задачи maintenance.cleanup) удаляет: сводки AI-сотрудника и всплески сигнатур старше
// 13 месяцев, решённые кандидаты в решения и их источники через 13 месяцев после решения, закрытые запросы анализа по
// коду через 13 месяцев после закрытия, сканирования кода старше 90 дней, на которые не ссылается каталог.

const SYSTEM: SystemActor = { type: 'system', job: 'maintenance.cleanup' };
const DAY_MS = 86_400_000;
const now = new Date();
const monthsAgo = (months: number, days = 0) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return new Date(d.getTime() - days * DAY_MS);
};
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);

/** Строки под суперпользователем без триггеров и проверки ссылок: время записи иначе ставит база. */
async function raw(query: string, params: unknown[] = []): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(query, params);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const names = async (query: string) => (await pools.root.query(query)).rows.map((r) => r.name as string).sort();

beforeEach(async () => {
  await raw(`delete from hda_candidate_sources; delete from hda_solution_candidates; delete from hda_agent_reports;
    delete from hda_agent_events; delete from hda_signature_spikes; delete from hda_code_analysis_requests;
    delete from hda_code_error_entries; delete from hda_code_module_notes; delete from hda_code_scans`);
});

test('сроки: 13 месяцев и 90 дней', () => {
  expect(AI_SERVICE_KEEP).toEqual({ months: 13, codeScanDays: 90 });
});

test('сводки AI-сотрудника старше 13 месяцев удаляются, свежие остаются', async () => {
  const report = (title: string, at: Date) =>
    raw(`insert into hda_agent_reports (kind, title, body, token_id, created_on) values ('morning', $1, 'Текст', gen_random_uuid(), $2)`, [title, at]);
  await report('old', monthsAgo(13, 1));
  await report('young', monthsAgo(13, -1));
  expect((await cleanupAiService(SYSTEM, now)).agentReports).toBe(1);
  expect(await names(`select title as name from hda_agent_reports`)).toEqual(['young']);
});

test('всплески старше 13 месяцев удаляются, всплеск с событием в очереди остаётся', async () => {
  const spike = (signature: string, at: Date) =>
    raw(`insert into hda_signature_spikes (signature, org_count, ticket_count, window_minutes, detected_on, created_on) values ($1, 3, 5, 60, $2, $2)`, [
      md5(signature),
      at,
    ]);
  await spike('old', monthsAgo(13, 1));
  await spike('old-with-event', monthsAgo(13, 1));
  await spike('young', monthsAgo(12));
  await raw(`insert into hda_agent_events (spike_id, kind, body) select spike_id, 'signature_spike', '{}'::jsonb from hda_signature_spikes where signature = $1`, [md5('old-with-event')]);
  expect((await cleanupAiService(SYSTEM, now)).signatureSpikes).toBe(1);
  expect(await names(`select signature as name from hda_signature_spikes`)).toEqual([md5('old-with-event'), md5('young')].sort());
});

test('кандидаты: решённые через 13 месяцев удаляются с источниками, новые и недавно решённые остаются', async () => {
  const candidate = (title: string, status: string, decidedOn: Date | null, createdOn: Date) =>
    raw(
      `insert into hda_solution_candidates (locale, title, status, decided_by, decided_on, created_on, article_id, reject_reason, rejected_at_source_count)
       values ('ru', $1, $2, case when $3::timestamptz is null then null else gen_random_uuid() end, $3, $4,
               case when $2 = 'accepted' then gen_random_uuid() end, case when $2 = 'rejected' then 'other' end, case when $2 = 'rejected' then 0 end)`,
      [title, status, decidedOn, createdOn],
    );
  await candidate('accepted-old', 'accepted', monthsAgo(13, 1), monthsAgo(14));
  await candidate('rejected-old', 'rejected', monthsAgo(13, 1), monthsAgo(14));
  await candidate('accepted-young', 'accepted', monthsAgo(12), monthsAgo(14));
  await candidate('new-old', 'new', null, monthsAgo(20));
  await raw(
    `insert into hda_candidate_sources (org_id, candidate_id, ticket_id) select gen_random_uuid(), candidate_id, gen_random_uuid() from hda_solution_candidates`,
  );
  const done = await cleanupAiService(SYSTEM, now);
  expect(done.candidates).toBe(2);
  expect(await names(`select title as name from hda_solution_candidates`)).toEqual(['accepted-young', 'new-old']);
  expect((await pools.root.query(`select count(*)::int as n from hda_candidate_sources`)).rows[0].n).toBe(2);
});

test('запросы анализа по коду: закрытые через 13 месяцев удаляются, ожидающие остаются', async () => {
  const request = (status: string, finished: Date | null, due: Date) =>
    raw(
      `insert into hda_code_analysis_requests (org_id, ticket_id, source, requested_by, status, due_on, finished_on, created_on)
       values (gen_random_uuid(), gen_random_uuid(), 'staff', gen_random_uuid(), $1, $2, $3, $2)`,
      [status, due, finished],
    );
  await request('done', monthsAgo(13, 1), monthsAgo(13, 2));
  await request('timeout', monthsAgo(13, 1), monthsAgo(13, 1));
  await request('done', monthsAgo(12), monthsAgo(12, 1));
  await request('pending', null, monthsAgo(20));
  expect((await cleanupAiService(SYSTEM, now)).codeAnalysisRequests).toBe(2);
  expect(await names(`select status as name from hda_code_analysis_requests`)).toEqual(['done', 'pending']);
});

test('сканирования кода старше 90 дней удаляются, если на них не ссылаются записи каталога и заметки модулей', async () => {
  const scan = (key: string, at: Date) =>
    raw(
      `insert into hda_code_scans (token_id, scan_key, repository, commit_ref, received_on, created_on)
       values (gen_random_uuid(), $1, 'smartup-core', 'abcdef1', $2, $2)`,
      [key, at],
    );
  await scan('old-free', daysAgo(91));
  await scan('old-entry', daysAgo(91));
  await scan('old-note', daysAgo(91));
  await scan('young', daysAgo(89));
  await raw(
    `insert into hda_code_error_entries (scan_id, key, repository, conditions, user_cause, kind, confidence, scan_digest)
     select scan_id, 'trade.order_missing', 'smartup-core', 'Условие', 'Причина', 'data', 0.8, repeat('a', 64) from hda_code_scans where scan_key = 'old-entry'`,
  );
  await raw(
    `insert into hda_code_module_notes (scan_id, module_code, repository, name, scan_digest)
     select scan_id, 'trade', 'smartup-core', '{"ru":"Торговля"}'::jsonb, repeat('a', 64) from hda_code_scans where scan_key = 'old-note'`,
  );
  expect((await cleanupAiService(SYSTEM, now)).codeScans).toBe(1);
  expect(await names(`select scan_key as name from hda_code_scans`)).toEqual(['old-entry', 'old-note', 'young']);
});

test('права: сотрудник ничего не удаляет, система не удаляет свежее прямым запросом', async () => {
  await raw(`insert into hda_agent_reports (kind, title, body, token_id) values ('morning', 'fresh', 'Текст', gen_random_uuid())`);
  await raw(`insert into hda_code_scans (token_id, scan_key, repository, commit_ref) values (gen_random_uuid(), 'fresh', 'smartup-core', 'abcdef1')`);
  for (const table of ['hda_agent_reports', 'hda_signature_spikes', 'hda_solution_candidates', 'hda_candidate_sources', 'hda_code_analysis_requests', 'hda_code_scans'])
    expect((await asActor(pools.app, agentL1, (c) => c.query(`delete from ${table}`))).rowCount).toBe(0);
  for (const table of ['hda_agent_reports', 'hda_code_scans']) expect((await asActor(pools.app, SYSTEM, (c) => c.query(`delete from ${table}`))).rowCount).toBe(0);
  expect(await names(`select title as name from hda_agent_reports`)).toEqual(['fresh']);
});

test('отклоняет вызов не от системы', async () => {
  await expect(cleanupAiService(agentL1 as unknown as SystemActor)).rejects.toThrow();
});
