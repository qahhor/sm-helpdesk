'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { qualityReport, type QualityReportView, type QualityRequestResult, requestQuality, resolveFinding } from '@/modules/hdk/api/quality';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия панели "Замечания AI" (веха K5, поток В, задача 10; решения 11-14 плана K5). Сессию проверяет
// requireStaffActor, права, данные и журнал аудита модуль hdk (api/quality.ts); итог кодом, тексты подставляет панель.
// Отчёт панель опрашивает сама, без обновления страницы: обновление пересоздало бы редактор после автосохранения.

export type QualityActionResult<T> = { ok: true; result: T } | { ok: false; code: string };

async function attempt<T>(run: () => Promise<T>): Promise<QualityActionResult<T>> {
  try {
    return { ok: true, result: await run() };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

/** Отчёт без дат: панели они не нужны, а данные действия только простые. */
export type QualityPanelReport = Omit<QualityReportView, 'createdOn' | 'finishedOn'>;
const plain = (view: QualityReportView | null): QualityPanelReport | null => {
  if (!view) return null;
  return { reportId: view.reportId, versionId: view.versionId, state: view.state, droppedCount: view.droppedCount, findings: view.findings, openCount: view.openCount, canResolve: view.canResolve };
};

export async function requestQualityAction(input: unknown): Promise<QualityActionResult<QualityRequestResult>> {
  const staff = await requireStaffActor();
  return attempt(() => requestQuality(staff, input));
}

export async function qualityReportAction(input: unknown): Promise<QualityActionResult<QualityPanelReport | null>> {
  const staff = await requireStaffActor();
  return attempt(async () => plain(await qualityReport(staff, input)));
}

export async function resolveFindingAction(input: unknown): Promise<QualityActionResult<{ status: 'applied'; text: string } | { status: 'rejected' }>> {
  const staff = await requireStaffActor();
  return attempt(() => resolveFinding(staff, input));
}
