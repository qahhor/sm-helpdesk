import type { QualityReportView } from '@/modules/hdk/api/quality';

/**
 * Отчёт "Замечаний AI" для панели без дат (данные действия и свойства клиентского компонента только простые). pendingSec:
 * сколько секунд ждёт проверка, у итога 0; по нему панель говорит "идёт дольше обычного" и даёт запустить проверку
 * снова (решение 0244, U-I9). Общий для страницы и действия опроса.
 */
export type QualityPanelReport = Omit<QualityReportView, 'createdOn' | 'finishedOn'> & { pendingSec?: number };

export function plainQualityReport(view: QualityReportView | null, now: number = Date.now()): QualityPanelReport | null {
  if (!view) return null;
  const pendingSec = view.state === 'pending' ? Math.max(0, Math.floor((now - view.createdOn.getTime()) / 1000)) : 0;
  return { reportId: view.reportId, versionId: view.versionId, state: view.state, droppedCount: view.droppedCount, findings: view.findings, openCount: view.openCount, canResolve: view.canResolve, pendingSec };
}
