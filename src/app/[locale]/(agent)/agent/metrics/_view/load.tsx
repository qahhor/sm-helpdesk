import 'server-only';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { getMetrics, isHdtError, type MetricsView, splitMinutes } from '@/modules/hdt/api';
import { shareText } from './parts';
import type { StaffContext } from '@/modules/hdc/api';

// Период и числа "Показателей" для подразделов (решение 0305): разбор периода из адреса так же, как на прежней одной
// странице (FR-MET-01; план M8, задача 9). Негодный период даёт предупреждение и последние 30 дней. Числа считаются при
// каждом показе, кеша нет.

export type MetricsQuery = Record<string, string | string[] | undefined>;

export async function loadMetricsView(staff: StaffContext, query: MetricsQuery) {
  const input = { period: firstParam(query.period), from: firstParam(query.from), to: firstParam(query.to), noProblems: firstParam(query.noProblems), line: firstParam(query.line) };
  let view: MetricsView;
  let invalid = false;
  try {
    view = await getMetrics(staff, input);
  } catch (error) {
    if (!isHdtError(error) || error.code !== 'invalid_input') throw error;
    invalid = true;
    view = await getMetrics(staff, {});
  }
  const { period, overview } = view;
  // Срез продаж (EXT1-5) переходит в ссылки подразделов вместе с периодом.
  const lineQuery = view.line === 'sales' ? '&line=sales' : '';
  const periodQuery = (period.preset === 'custom' ? `period=custom&from=${period.fromDay}&to=${period.toDay}` : `period=${period.preset}`) + lineQuery;
  // Пусто, когда в периоде нет ни созданных, ни завершённых обращений: завершённые считаются и без созданных.
  const empty = overview.created === 0 && overview.finished === 0;
  return { view, invalid, input: invalid ? {} : input, periodQuery, empty };
}

/** Подписи и форматы чисел на языке страницы. */
export async function metricsText() {
  const t = await getTranslations('agent');
  const format = await getFormatter();
  const d = await getDates();
  const locale = await getLocale();
  const none = t('metrics.none');
  const number = (value: number | null, digits = 1) => (value === null ? none : format.number(value, { maximumFractionDigits: digits }));
  const share = (value: number | null) => shareText((n, options) => format.number(n, options), value, none);
  const duration = (minutes: number | null) => {
    if (minutes === null) return none;
    const parts = splitMinutes(minutes);
    return parts.hours > 0 ? t('metrics.duration', parts) : t('metrics.durationMinutes', { minutes: parts.minutes });
  };
  /** Число без значения или ноль минут показывается обычным текстом (Stat quiet). */
  const quietMinutes = (minutes: number | null) => minutes === null || Math.round(minutes) === 0;
  const bar = (value: number | null, label: string) => <progress value={value ?? 0} max={100} aria-label={label} className="h-2 w-24 shrink-0 accent-primary" />;
  return { t, format, d, locale, none, number, share, duration, quietMinutes, bar };
}
