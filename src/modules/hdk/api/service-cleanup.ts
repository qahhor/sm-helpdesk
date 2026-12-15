import 'server-only';
import { sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { HdkError } from '../error';
import { KB_SERVICE_KEEP } from '../pref';

// Ночная очистка служебных данных знаний (разбор модуля hdk, план MR2, пункт Е; решение 0330). Только система: права
// удаления выданы миграцией 0308 системному актору, у импорта удаление ограничено политикой RESTRICTIVE. Текстов статей
// и данных читателей здесь нет, кроме оценок: учтённая в счётчиках оценка через 13 месяцев не нужна.

export type KbServiceCleanup = { qualityReports: number; linkSweeps: number; linkChecks: number; importFiles: number; importRuns: number; feedback: number; exports: number };

const DAY_MS = 86_400_000;

export async function cleanupKbService(system: SystemActor, now: Date = new Date()): Promise<KbServiceCleanup> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const months = new Date(now);
  months.setUTCMonth(months.getUTCMonth() - KB_SERVICE_KEEP.months);
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
  const cutoff = months.toISOString();
  return withActor(system, async (tx) => {
    const count = async (query: ReturnType<typeof sql>) => (await tx.execute(query)).rowCount ?? 0;
    // Отчёт качества старше срока удаляется, если у статьи есть отчёт новее: последний отчёт статьи остаётся всегда.
    // Замечания отчёта удаляются каскадом.
    const qualityReports = await count(sql`delete from hdk_quality_reports r where r.created_on < ${cutoff}::timestamptz
      and exists (select 1 from hdk_quality_reports n where n.article_id = r.article_id and n.created_on > r.created_on)`);
    const linkSweeps = await count(sql`delete from hdk_link_sweeps where swept_on < ${before(KB_SERVICE_KEEP.linkSweepDays)}::timestamptz`);
    // Находки проверки ссылок версии, которую больше не читают и не правят (заменена, отклонена, удалена), через тот же
    // срок, что отметки обхода (HDK1 М9, решение 0513). Находки действующих версий остаются.
    const linkChecks = await count(sql`delete from hdk_link_checks c where c.checked_on < ${before(KB_SERVICE_KEEP.linkSweepDays)}::timestamptz
      and not exists (select 1 from hdk_article_versions v where v.version_id = c.version_id
        and v.state in ('draft', 'in_review', 'approved', 'scheduled', 'published'))`);
    // Файл импорта (до 25 МБ в базе) нужен только для повтора прерванного запуска; через 30 дней стирается, строка остаётся.
    const importFiles = await count(sql`update hdk_import_runs set upload = null where upload is not null and status <> 'running'
      and created_on < ${before(KB_SERVICE_KEEP.importFileDays)}::timestamptz`);
    const runs = sql`select run_id from hdk_import_runs where status <> 'running' and created_on < ${cutoff}::timestamptz`;
    await tx.execute(sql`delete from hdk_import_items where run_id in (${runs})`);
    const importRuns = await count(sql`delete from hdk_import_runs where run_id in (${runs})`);
    // Неучтённая оценка остаётся до учёта в счётчиках статьи (задача kb.feedback_apply).
    const feedback = await count(sql`delete from hdk_feedback where applied_on is not null and created_on < ${cutoff}::timestamptz`);
    const exports = await count(sql`delete from hdk_exports where status = 'expired' and expires_at < ${before(KB_SERVICE_KEEP.expiredExportDays)}::timestamptz`);
    return { qualityReports, linkSweeps, linkChecks, importFiles, importRuns, feedback, exports };
  });
}
