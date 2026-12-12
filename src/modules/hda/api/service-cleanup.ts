import 'server-only';
import { sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { HdaError } from '../error';

// Ночная очистка служебных данных AI (разбор модуля hda, план MR3, задача В; решение 0360). Только система: права
// удаления выданы миграцией 0340 системному актору, срок стоит и в политиках. Предложения разбора удаляет шаг ai_runs
// вместе с вызовом (задача А). Заметки модулей и записи каталога ошибок не удаляются: это справочник, его обновляет
// сканирование; сканирование, на которое они ссылаются, остаётся.

export const AI_SERVICE_KEEP = { months: 13, codeScanDays: 90 } as const;

export type AiServiceCleanup = { agentReports: number; signatureSpikes: number; candidates: number; codeAnalysisRequests: number; codeScans: number };

const DAY_MS = 86_400_000;

export async function cleanupAiService(system: SystemActor, now: Date = new Date()): Promise<AiServiceCleanup> {
  if (system?.type !== 'system') throw new HdaError('forbidden');
  const months = new Date(now);
  months.setUTCMonth(months.getUTCMonth() - AI_SERVICE_KEEP.months);
  const cutoff = months.toISOString();
  const scanCutoff = new Date(now.getTime() - AI_SERVICE_KEEP.codeScanDays * DAY_MS).toISOString();
  return withActor(system, async (tx) => {
    const count = async (query: ReturnType<typeof sql>) => (await tx.execute(query)).rowCount ?? 0;
    const agentReports = await count(sql`delete from hda_agent_reports where created_on < ${cutoff}::timestamptz`);
    // Всплеск, на который ещё ссылается событие очереди агента (оно живёт 30 суток), остаётся до следующей ночи.
    const signatureSpikes = await count(sql`delete from hda_signature_spikes s where s.detected_on < ${cutoff}::timestamptz
      and not exists (select 1 from hda_agent_events e where e.spike_id = s.spike_id)`);
    const decided = sql`select candidate_id from hda_solution_candidates where status <> 'new' and decided_on < ${cutoff}::timestamptz`;
    await tx.execute(sql`delete from hda_candidate_sources where candidate_id in (${decided})`);
    const candidates = await count(sql`delete from hda_solution_candidates where candidate_id in (${decided})`);
    const codeAnalysisRequests = await count(sql`delete from hda_code_analysis_requests
      where status <> 'pending' and finished_on < ${cutoff}::timestamptz`);
    const codeScans = await count(sql`delete from hda_code_scans where received_on < ${scanCutoff}::timestamptz and not app.hda_code_scan_in_use(scan_id)`);
    return { agentReports, signatureSpikes, candidates, codeAnalysisRequests, codeScans };
  });
}
