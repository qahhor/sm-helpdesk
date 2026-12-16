import 'server-only';
import { desc } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { type StaffContext } from '@/modules/hdc/api';
import { solutionsFromCodeEntriesTx } from '@/modules/hdk/api/from-code';
import { signatureShareTx } from '@/modules/hdt/api/solution-source';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { CODE_READER_ROLES } from '../pref';
import { codeErrorEntries, codeScans } from '../schema';
import { requireReader, parse } from './code-access';

// Модуль hda, слой api: история сканирований и показатель пользы знаний из кода (веха M8c, задача 4; ТЗ FR-CODE-14,
// 15, FR-ADM-15). Только числа. Отдельный файл с HDA1 (часть К, К7).

export type CodeScanItem = { scanId: string; scanKey: string; repository: string; commit: string; status: 'accepted' | 'rejected'; added: number; changed: number; removed: number; errors: number; modules: number; reasons: { rule: string; path: string }[]; receivedOn: Date };

/** История сканирований (FR-CODE-14, FR-ADM-15): последние 100. */
export async function listCodeScans(ctx: StaffContext): Promise<CodeScanItem[]> {
  requireReader(ctx);
  const rows = await withActor(ctx.actor, (tx) => tx.select().from(codeScans).orderBy(desc(codeScans.receivedOn)).limit(100));
  return rows.map((row) => ({
    scanId: row.scanId,
    scanKey: row.scanKey,
    repository: row.repository,
    commit: row.commitRef,
    status: row.status,
    added: row.addedCount,
    changed: row.changedCount,
    removed: row.removedCount,
    errors: row.errorCount,
    modules: row.moduleCount,
    reasons: row.rejectReasons,
    receivedOn: row.receivedOn,
  }));
}

export type CodeKnowledgeMetrics = { days: number; withSignature: number; fromTemplate: number; solutionsFromEntries: number };

/**
 * Показатель пользы (FR-CODE-15) за последние дни: обращения клиентов с сигнатурой ошибки, из них с сигнатурой записи
 * каталога, и решения, созданные из записей. Только числа.
 */
export async function codeKnowledgeMetrics(ctx: StaffContext, input: unknown): Promise<CodeKnowledgeMetrics> {
  requireReader(ctx);
  const { days } = parse(z.strictObject({ days: z.number().int().min(1).max(365) }), input);
  const since = new Date(Date.now() - days * 86_400_000);
  return withActor(ctx.actor, async (tx) => {
    const signatures = (await tx.select({ signature: codeErrorEntries.signature }).from(codeErrorEntries)).map((row) => row.signature);
    const share = await signatureShareTx(tx, { since, signatures, excludeOrgId: SERVICE_ORG_ID });
    return { days, withSignature: share.withSignature, fromTemplate: share.matched, solutionsFromEntries: await solutionsFromCodeEntriesTx(tx, since) };
  });
}

/** Видит ли сотрудник числа знаний из кода (FR-CODE-15): те же роли, что раздел "Знания из кода". */
export function canSeeCodeKnowledgeMetrics(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && (CODE_READER_ROLES as readonly string[]).includes(ctx.actor.staffRole);
}

/** Период страницы показателей (366 суток) с запасом на сдвиг часового пояса. */
const RANGE_MAX_MS = 367 * 86_400_000;
const rangeInput = z.strictObject({ from: z.date(), to: z.date() }).refine((r) => r.from < r.to && r.to.getTime() - r.from.getTime() <= RANGE_MAX_MS);

/**
 * Те же числа пользы знаний из кода (FR-CODE-15) за период страницы показателей (волна 9, задача 3; FR-MET-11; план W9,
 * решение 10): блок "AI-сотрудник". Права раздела "Знания из кода" (agent_l2, care, admin) не меняются.
 */
export async function codeKnowledgeMetricsRange(ctx: StaffContext, input: unknown): Promise<Omit<CodeKnowledgeMetrics, 'days'>> {
  requireReader(ctx);
  const { from, to } = parse(rangeInput, input);
  return withActor(ctx.actor, async (tx) => {
    const signatures = (await tx.select({ signature: codeErrorEntries.signature }).from(codeErrorEntries)).map((row) => row.signature);
    const share = await signatureShareTx(tx, { since: from, until: to, signatures, excludeOrgId: SERVICE_ORG_ID });
    return { withSignature: share.withSignature, fromTemplate: share.matched, solutionsFromEntries: await solutionsFromCodeEntriesTx(tx, from, to) };
  });
}
