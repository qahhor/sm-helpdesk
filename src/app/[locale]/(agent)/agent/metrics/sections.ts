import { firstParam } from "@/lib/search-params";

// Подразделы "Показателей" левой колонкой (план U1, решение 9; аудит 08.12.2026, Н-17; решение 0305): вместо одной
// ленты из 14 разделов и строки якорных ссылок. Каждый подраздел своим адресом: страница считает только свои числа,
// отметка текущего честная (aria-current), закладка и ссылка ведут прямо в подраздел. Период из адреса переносится
// во все ссылки колонки. Пилот видят только те, кому его показывает страница (canSeePilot), остальным он 404.

export const METRICS_SECTIONS = [
  { key: "overview", path: "/agent/metrics" },
  { key: "trend", path: "/agent/metrics/trend" },
  { key: "lines", path: "/agent/metrics/lines" },
  { key: "staff", path: "/agent/metrics/staff" },
  { key: "channels", path: "/agent/metrics/channels" },
  { key: "ai", path: "/agent/metrics/ai" },
  { key: "knowledge", path: "/agent/metrics/knowledge" },
  { key: "nps", path: "/agent/metrics/nps" },
  { key: "quality", path: "/agent/metrics/quality" },
  { key: "clients", path: "/agent/metrics/clients" },
  { key: "pilot", path: "/agent/metrics/pilot" },
] as const;

export type MetricsSectionKey = (typeof METRICS_SECTIONS)[number]["key"];

/**
 * Одна группа подразделов без заголовка: ссылки с периодом, пилот только по праву. "Клиенты" (решение 0426) только
 * тем, кому открыт срез по организациям; "Сотрудники" (план INT1, решение 0431) только по праву на показатели сотрудников.
 */
export function metricsNavFor(
  query: string,
  showPilot: boolean,
  showClients = false,
  showStaff = false,
): { key: string; items: { key: MetricsSectionKey; href: string }[] }[] {
  const suffix = query ? `?${query}` : "";
  return [
    {
      key: "metrics",
      items: METRICS_SECTIONS.filter(
        (section) =>
          (showPilot || section.key !== "pilot") &&
          (showClients || section.key !== "clients") &&
          (showStaff || section.key !== "staff"),
      ).map((section) => ({
        key: section.key,
        href: `${section.path}${suffix}`,
      })),
    },
  ];
}

const CARRY: Record<string, RegExp> = {
  period: /^(?:\d{1,3}|custom)$/,
  from: /^\d{4}-\d{2}-\d{2}$/,
  to: /^\d{4}-\d{2}-\d{2}$/,
  noProblems: /^on$/,
  line: /^(?:sales|support)$/,
};

/**
 * Параметры периода из адреса для ссылок колонки, ещё до расчёта показателей (колонка не ждёт чисел). Только
 * известные параметры с допустимым видом; значение проверяет страница подраздела заново, неверное она заменит
 * последними 30 днями.
 */
export function periodCarry(
  query: Record<string, string | string[] | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, pattern] of Object.entries(CARRY)) {
    const value = firstParam(query[key]);
    if (value && pattern.test(value)) params.set(key, value);
  }
  return params.toString();
}
