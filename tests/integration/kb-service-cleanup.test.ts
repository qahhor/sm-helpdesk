import { expect, test } from 'vitest';
import { cleanupKbService } from '@/modules/hdk/api/service-cleanup';
import { asActor, pools } from './helpers/db';
import { draft, member } from './helpers/kb-flow';
import { staffCtx } from './helpers/auth';

// Ночная очистка служебных данных знаний (разбор модуля hdk, план MR2, пункт Е; решение 0330, сроки утверждены
// владельцем): отчёты качества старше 13 месяцев, кроме последнего отчёта статьи; отметки обхода ссылок старше 90 дней;
// файлы импорта через 30 дней; запуски и строки импорта старше 13 месяцев; учтённые оценки старше 13 месяцев; строки
// истёкших выгрузок через 30 дней. Удаляет только система; управляющий пространством удалить запуск импорта не может.

const SYSTEM = { type: 'system', job: 'maintenance.cleanup' } as const;
const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const OLDER = daysAgo(460);
const OLD = daysAgo(430);
const MONTH_AGO = daysAgo(40);
const RECENT = daysAgo(10);
const uid = () => crypto.randomUUID();
const hex = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Строки служебных таблиц напрямую: внешние ключи и триггеры отметок выключены, нужны только даты и состояния. */
async function raw(sql: string, params: unknown[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(sql, params);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}
const count = (sql: string, params: unknown[] = []) => pools.root.query(sql, params).then((r) => r.rows[0].n as number);

test('служебные данные знаний очищаются по срокам, свежее и последнее остаётся', async () => {
  const article = uid();
  const space = (await pools.root.query(`select space_id from hdk_spaces where code = 'help'`)).rows[0].space_id as string;
  // Качество: два старых отчёта статьи и один свежий другой статьи. Остаётся последний старый (он последний у статьи).
  const [q1, q2, q3] = [uid(), uid(), uid()];
  for (const [id, art, on] of [[q1, article, OLDER], [q2, article, OLD], [q3, uid(), RECENT]] as const)
    await raw(`insert into hdk_quality_reports (report_id, article_id, version_id, locale, state, finished_on, created_on) values ($1, $2, $3, 'ru', 'failed', $4, $4)`, [id, art, uid(), on]);
  // Обход ссылок: 100 и 10 дней назад.
  const [s1, s2] = [uid(), uid()];
  await raw(`insert into hdk_link_sweeps (version_id, swept_on) values ($1, now() - interval '100 days'), ($2, now() - interval '10 days')`, [s1, s2]);
  // Импорт: старый (строки и файл), месячной давности (только файл стирается), свежий.
  const [r1, r2, r3] = [uid(), uid(), uid()];
  for (const [id, on] of [[r1, OLD], [r2, MONTH_AGO], [r3, RECENT]] as const)
    await raw(`insert into hdk_import_runs (run_id, space_id, source, locale, started_by, status, filename, upload, created_on) values ($1, $2, 'markdown', 'ru', 'x', 'completed', 'a.md', '\\x23'::bytea, $3)`, [id, space, on]);
  await raw(`insert into hdk_import_items (run_id, source_ref, status) values ($1, 'a.md', 'skipped')`, [r1]);
  // Оценки: старая учтённая, старая неучтённая, свежая учтённая.
  const [f1, f2, f3] = [uid(), uid(), uid()];
  for (const [id, on, applied] of [[f1, OLD, true], [f2, OLD, false], [f3, RECENT, true]] as const)
    await raw(
      `insert into hdk_feedback (feedback_id, article_id, version_id, article_number, locale, visitor_hash, helpful, applied_on, created_on) values ($1, $2, $3, 1, 'ru', $4, true, $5, $6)`,
      [id, article, uid(), hex(), applied ? on : null, on],
    );
  // Выгрузки: истекла 40 и 5 дней назад.
  const [e1, e2] = [uid(), uid()];
  for (const [id, days] of [[e1, 40], [e2, 5]] as const)
    await raw(
      `insert into hdk_exports (export_id, target, target_number, locale, format, requested_by, actor_kind, status, expires_at) values ($1, 'article', 1, 'ru', 'pdf', 'x', 'staff', 'expired', now() - make_interval(days => $2))`,
      [id, days],
    );

  // Управляющий пространством запуск импорта удалить не может: удаляет только система.
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const deleted = await asActor(pools.app, manager.actor, (c) => c.query(`delete from hdk_import_runs where run_id = $1`, [r3]));
  expect(deleted.rowCount).toBe(0);

  const result = await cleanupKbService(SYSTEM, NOW);
  // Файл стирается и у старого запуска (он затем удаляется), и у месячного.
  expect(result).toMatchObject({ qualityReports: 1, linkSweeps: 1, importFiles: 2, importRuns: 1, feedback: 1, exports: 1 });
  expect(await count(`select count(*)::int as n from hdk_quality_reports where report_id = any($1::uuid[])`, [[q1, q2, q3]])).toBe(2);
  expect(await count(`select count(*)::int as n from hdk_quality_reports where report_id = $1`, [q1])).toBe(0);
  expect(await count(`select count(*)::int as n from hdk_link_sweeps where version_id = any($1::uuid[])`, [[s1, s2]])).toBe(1);
  expect((await pools.root.query(`select run_id, upload is null as cleared from hdk_import_runs where run_id = any($1::uuid[]) order by created_on`, [[r1, r2, r3]])).rows).toEqual([
    { run_id: r2, cleared: true },
    { run_id: r3, cleared: false },
  ]);
  expect(await count(`select count(*)::int as n from hdk_import_items where run_id = $1`, [r1])).toBe(0);
  expect(await count(`select count(*)::int as n from hdk_feedback where feedback_id = any($1::uuid[])`, [[f1, f2, f3]])).toBe(2);
  expect(await count(`select count(*)::int as n from hdk_exports where export_id = any($1::uuid[])`, [[e1, e2]])).toBe(1);
  // Повтор ничего не меняет.
  expect(await cleanupKbService(SYSTEM, NOW)).toMatchObject({ qualityReports: 0, linkSweeps: 0, importFiles: 0, importRuns: 0, feedback: 0, exports: 0 });
});

test('очистку запускает только система', async () => {
  await expect(cleanupKbService({ type: 'public' } as never)).rejects.toMatchObject({ code: 'forbidden' });
});

// HDK1 М9 (решение 0513): находки проверки ссылок версий, которые больше не читаются и не правятся (заменённые,
// отклонённые, удалённые), удаляются через 90 дней, как отметки обхода. Находки действующей версии остаются.
test('HDK1 М9: старые находки проверки ссылок прежних версий удаляются, действующей версии остаются', async () => {
  // Действующая версия: черновик статьи (его находки показывает кнопка проверки ссылок).
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('hdk1m9' || substr(md5(random()::text), 1, 6), '{"ru": "М9"}') returning module_id`)).rows[0].module_id as string;
  const d = await draft(await member('agent_l2', 3, ['clients']), moduleId);
  const live = { version_id: d.versionId, article_id: d.articleId };
  const [gone, fresh] = [uid(), uid()];
  const block = 'hdk1m9blk' + Math.random().toString(36).slice(2, 8);
  const insert = (version: string, days: number, url: string) =>
    raw(`insert into hdk_link_checks (article_id, locale, version_id, block_id, url, kind, state, checked_on) values ($1, 'ru', $2, $3, $4, 'external', 'ok', now() - make_interval(days => $5))`, [live.article_id, version, block, url, days]);
  await insert(gone, 100, 'https://old.example/');
  await insert(fresh, 10, 'https://fresh.example/');
  await insert(live.version_id, 100, 'https://live.example/hdk1m9');
  const result = await cleanupKbService(SYSTEM, NOW);
  expect(result.linkChecks).toBeGreaterThanOrEqual(1);
  expect(await count(`select count(*)::int as n from hdk_link_checks where block_id = $1`, [block])).toBe(2);
  expect(await count(`select count(*)::int as n from hdk_link_checks where block_id = $1 and version_id = $2`, [block, gone])).toBe(0);
  await pools.root.query(`delete from hdk_link_checks where block_id = $1`, [block]);
});
