import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { isLocale } from "@/i18n/locales";
import { isOwnNavigation } from "@/modules/hdc/api";
import { CSV_MAX_ROWS, isHdtError, openQueueExport, queueCsvStream } from "@/modules/hdt/api";
import { currentStaff } from "@/modules/hdu/api";

// Выгрузка очереди в CSV (MR12, решение 0509). Только сотрудник из проверенной сессии; права (как у выгрузки
// показателей), условия очереди, скрытые столбцы, предел частоты и запись в журнал аудита делает модуль hdt.
// Ответ не кешируется и отдаётся файлом. Файл идёт потоком (план HDT1, М2): строки читаются пачками по ключу,
// пока сотрудник забирает файл, и в памяти не собираются целиком.
export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = { forbidden: 403, invalid_input: 400, rate_limited: 429 };

const plain = (status: number, extra: Record<string, string> = {}) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });

export async function GET(request: NextRequest, { params }: RouteContext<"/[locale]/agent/queues/export">): Promise<Response> {
  const { locale } = await params;
  if (!isLocale(locale)) return plain(404);
  // Выгрузка пишет журнал и тратит попытки: предзагрузка ссылки и переход с чужого сайта её не запускают.
  if (!isOwnNavigation(request.headers)) return plain(403);
  const staff = await currentStaff();
  if (!staff) return plain(401);
  try {
    const out = await openQueueExport(staff, Object.fromEntries(request.nextUrl.searchParams));
    const t = await getTranslations({ locale, namespace: "agent.queues" });
    const body = queueCsvStream(
      out.columns.map((column) => t(`csvColumns.${column}`)),
      out.batches(),
      { notice: out.truncated ? t("exportTruncated", { count: CSV_MAX_ROWS }) : undefined },
    );
    const day = new Date().toISOString().slice(0, 10);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="smartup-hub-queue-${out.queue}-${day}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return plain(STATUS[error.code] ?? 400, error.code === "rate_limited" && error.retryAfterSec ? { "Retry-After": String(error.retryAfterSec) } : {});
  }
}
