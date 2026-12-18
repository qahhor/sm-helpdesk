import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { isLocale } from "@/i18n/locales";
import { isOwnNavigation } from "@/modules/hdc/api";
import {
  CHANNELS_REPORT,
  exportChannelReport,
  isHdhError,
} from "@/modules/hdh/api/usage-view";
import {
  buildCsv,
  CSV_MAX_ROWS,
  exportFileName,
  exportNps,
  exportStaffKpi,
  isHdtError,
  NPS_REPORT,
  openMetricsExport,
  queueCsvStream,
  STAFF_KPI_REPORT,
} from "@/modules/hdt/api";
import { currentStaff } from "@/modules/hdu/api";

// Выгрузка показателей в CSV (FR-MET-04; план M8, задача 9, решение 16). Только сотрудник из проверенной сессии;
// права (Customer Care, продукт, администратор, руководители линий), предел частоты и запись в журнал аудита
// делает модуль hdt. Ответ не кешируется и отдаётся файлом. Отчёт "Каналы" (веха C7, CH-19) считает модуль каналов
// с теми же правами, пределом и записью в журнале; колонки расходов есть только в файле администратора.
export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  forbidden: 403,
  invalid_input: 400,
  rate_limited: 429,
};

const plain = (status: number, extra: Record<string, string> = {}) =>
  new Response(null, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });

export async function GET(
  request: NextRequest,
  { params }: RouteContext<"/[locale]/agent/metrics/export">,
): Promise<Response> {
  const { locale } = await params;
  if (!isLocale(locale)) return plain(404);
  // Выгрузка пишет журнал и тратит попытки: предзагрузка ссылки и переход с чужого сайта её не запускают.
  if (!isOwnNavigation(request.headers)) return plain(403);
  const staff = await currentStaff();
  if (!staff) return plain(401);
  const query = request.nextUrl.searchParams;
  try {
    const period = {
      period: query.get("period") ?? undefined,
      from: query.get("from") ?? undefined,
      to: query.get("to") ?? undefined,
    };
    const report = query.get("report");
    // Ответы NPS (план SQ1, решение 0421): те же права, предел и журнал, что у отчёта низких оценок. Отчёт "Сотрудники"
    // (план INT1, решение 0431) считает свой модуль показателей с тем же пределом и журналом.
    const t = await getTranslations({ locale, namespace: "agent.metrics" });
    // Сводка пилота: код показателя первой колонки словами интерфейса (план M9, решение 13). Отчёты показателей идут
    // потоком пачками (HDT2, М23): выгрузка обращений периода до 50 тысяч строк не собирается
    // в памяти целиком. Права, предел и журнал проверяются до первой строки.
    if (
      report !== CHANNELS_REPORT &&
      report !== NPS_REPORT &&
      report !== STAFF_KPI_REPORT
    ) {
      const opened = await openMetricsExport(staff, {
        report: report ?? undefined,
        ...period,
        locale,
        org: query.get("org") ?? undefined,
      });
      const pilot = opened.report === "pilot";
      // Соблюдение SLA по категориям (план ST1, Б5): строки всех клиентов и без категории словами интерфейса.
      const categories = opened.report === "sla_categories";
      async function* translated() {
        for await (const batch of opened.batches())
          yield pilot
            ? batch.map(([key, ...rest]) => [
                t(`pilot.metrics.${String(key)}`),
                ...rest,
              ])
            : categories
              ? batch.map(([key, ...rest]) => [
                  key === "total" || key === "none" ? t(`slaCategories.${key}`) : key,
                  ...rest,
                ])
              : batch;
      }
      const stream = queueCsvStream(
        opened.columns.map((column) => t(`csv.columns.${column}`)),
        translated(),
        {
          notice: opened.truncated
            ? t("export.truncated", { count: CSV_MAX_ROWS })
            : undefined,
        },
      );
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${exportFileName(opened.report, opened.period)}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const out =
      report === CHANNELS_REPORT
        ? await exportChannelReport(staff, period)
        : report === NPS_REPORT
          ? await exportNps(staff, period)
          : await exportStaffKpi(staff, { ...period, line: query.get("line"), noProblems: query.get("noProblems") });
    const roles = await getTranslations({
      locale,
      namespace: "agent.settings.staff.roles",
    });
    // Отчёт "Каналы": название канала; NPS: группа словами; "Сотрудники": роль словами.
    const rows =
      out.report === CHANNELS_REPORT
        ? out.rows.map(([key, ...rest]) => [
            t(`channelReport.names.${String(key)}`),
            ...rest,
          ])
        : out.report === NPS_REPORT
          ? out.rows.map((row) =>
              row.map((value, index) =>
                index === 5 ? t(`nps.groupCodes.${String(value)}`) : value,
              ),
            )
          : out.rows.map(([name, role, ...rest]) => [
              name,
              role && roles.has(String(role)) ? roles(String(role)) : "",
              ...rest,
            ]);
    const csv = buildCsv(
      out.columns.map((column) => t(`csv.columns.${column}`)),
      rows,
      {
        notice: out.truncated
          ? t("export.truncated", { count: CSV_MAX_ROWS })
          : undefined,
      },
    );
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFileName(out.report, out.period)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (isHdhError(error)) return plain(STATUS[error.code] ?? 400);
    if (!isHdtError(error)) throw error;
    return plain(
      STATUS[error.code] ?? 400,
      error.code === "rate_limited" && error.retryAfterSec
        ? { "Retry-After": String(error.retryAfterSec) }
        : {},
    );
  }
}
