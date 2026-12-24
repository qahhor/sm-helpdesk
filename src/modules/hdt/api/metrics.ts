import 'server-only';

// Модуль hdt, слой api: показатели поддержки (FR-MET-01, 03, 04, 07, 10, FR-LINE-08; план M8, задача 9,
// решения 14-16). Сотрудник из проверенной сессии, вход по схеме, права проверяются здесь, а не скрытием кнопок.
// Определения показателей записаны в core/metrics.ts и в подсказках страницы. Кеша нет: каждый показ считает заново.
// Реализация разбита по темам в папке metrics/ (план HDT1, К9); этот файл только точка входа, импорты извне не
// меняются. Внутренние части (разбор периода, доли, срезы) отсюда не реэкспортируются.

export {
  CHANNEL_REPORT_ROWS,
  type ChannelReportKey,
  type CsvValue,
  decimal,
} from '../metrics-util';
export type { GroupTicketSql } from '../core/metrics-channels';
export {
  buildCsv,
  CSV_MAX_ROWS,
  type Line,
  LINES,
  METRICS_MAX_DAYS,
  METRICS_PRESETS,
  type Period,
  splitMinutes,
  TICKET_CHANNELS,
  type TicketChannel,
} from '../metrics-util';
export {
  METRICS_ROW_CAP,
  BREAKDOWN_PAGE,
  LOW_RATINGS_LIMIT,
  CSAT_REVIEW_MAX,
  METRICS_REPORTS,
  type MetricsReport,
  canSeeBreakdown,
  canReviewCsat,
  metricsLineOf,
  type MetricsOverview,
} from './metrics/shared';
export {
  type ChannelRow,
  type LineRow,
  type LowRating,
  type MetricsView,
  getMetrics,
  saveCsatReview,
} from './metrics/overview';
export {
  type BreakdownItem,
  type Breakdown,
  getMetricsBreakdown,
  type SlaShare,
  type SlaBreakdownItem,
  type SlaBreakdown,
  getSlaBreakdown,
  getPickupBreakdown,
  type PickupBreakdown,
  ORG_SLA_DAYS,
  type OrgSlaSummary,
  orgSlaSummary,
} from './metrics/breakdown';
export {
  type MetricsExport,
  EXPORT_COLUMNS,
  exportMetrics,
  exportFileName,
  type MetricsExportStream,
  openMetricsExport,
} from './metrics/export';
export {
  type ChannelStatRow,
  type ChannelTicketStats,
  metricsPeriod,
  channelTicketStats,
} from './metrics/channels';
export {
  type AssistantMetrics,
  assistantMetricsForAgent,
  getAssistantMetrics,
} from './metrics/assistant';
export {
  canSeePilot,
  isPilotOrg,
  resolutionTarget,
  saveResolutionTarget,
  setPilotOrg,
  type PilotRow,
  type Rule83,
  type PilotSummary,
  pilotSummary,
} from './metrics/pilot';
export { CLIENT_CATEGORIES, type SlaByCategory, slaByCategory, type SlaCategoryRow } from './metrics/category';
