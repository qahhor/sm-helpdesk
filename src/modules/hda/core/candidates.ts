import 'server-only';
import { eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { HdaError } from '../error';
import type { CandidateRejectReason } from '../pref';
import { candidateSources, solutionCandidates } from '../schema';

// Модуль hda, слой core: запросы очереди кандидатов (HDA2, К6; решение 0568). Слой api проверяет права и ввод,
// пишет журнал аудита и зовёт эти функции в своей транзакции.

/** Кандидат и обращения-источники для карточки; нет или не виден: null. */
export async function candidateWithSourcesTx(tx: Tx, id: string) {
  const [row] = await tx.select().from(solutionCandidates).where(eq(solutionCandidates.candidateId, id)).limit(1);
  if (!row) return null;
  const sources = await tx.select({ ticketId: candidateSources.ticketId }).from(candidateSources).where(eq(candidateSources.candidateId, id));
  return { row, ticketIds: sources.map((s) => s.ticketId) };
}

/** Кандидат, ждущий решения, с блокировкой строки и его источники. Нет: not_found; решён: invalid_input. */
export async function openCandidateTx(tx: Tx, id: string) {
  const [row] = await tx.select().from(solutionCandidates).where(eq(solutionCandidates.candidateId, id)).limit(1).for('update');
  if (!row) throw new HdaError('not_found');
  if (row.status !== 'new' && row.status !== 'rejected') throw new HdaError('invalid_input');
  const sources = await tx.select({ ticketId: candidateSources.ticketId, orgId: candidateSources.orgId }).from(candidateSources).where(eq(candidateSources.candidateId, id));
  return { row, sources };
}

export type CandidateDecision =
  | { status: 'accepted' | 'merged'; articleId: string }
  | { status: 'rejected'; rejectReason: CandidateRejectReason; rejectComment: string | null; rejectedAtSourceCount: number };

/** Итог кандидата с тем, кто и когда решил. Строка уже заблокирована openCandidateTx. */
export async function decideCandidateTx(tx: Tx, id: string, decision: CandidateDecision, by: { userId: string; now?: Date }): Promise<void> {
  await tx
    .update(solutionCandidates)
    .set({ ...decision, decidedBy: by.userId, decidedOn: by.now ?? new Date() })
    .where(eq(solutionCandidates.candidateId, id));
}
