import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import {
  canSeeBreakdown,
  canSeePilot,
  canSeeStaffKpi,
  type MetricsView,
  METRICS_PRESETS,
} from "@/modules/hdt/api";
import type { StaffContext } from "@/modules/hdc/api";
import { firstParam } from "@/lib/search-params";
import { getDates } from "@/i18n/dates";
import { Alert } from "@/ui/components/alert";

import { Input } from "@/ui/components/input";
import { Label } from "@/ui/components/label";
import { PageHeader } from "@/ui/components/PageHeader";
import { SectionNav } from "@/ui/components/SectionNav";
import { Select } from "@/ui/components/select";
import {
  type MetricsSectionKey,
  metricsNavFor,
  periodCarry,
} from "../sections";
import type { MetricsQuery } from "./load";
import { SubmitButton } from "@/ui/components/SubmitButton";

// Оболочка подраздела "Показателей" (план U1, решение 9; решение 0305): путь "Аналитика / Показатели / подраздел",
// левая колонка подразделов SectionNav и содержимое справа. Колонка не ждёт расчёта чисел: она стоит вне Suspense
// страницы и берёт период прямо из адреса.

export async function MetricsShell({
  staff,
  current,
  query,
  title,
  children,
}: {
  staff: StaffContext;
  current: MetricsSectionKey;
  query: MetricsQuery;
  title?: string;
  children: ReactNode;
}) {
  const t = await getTranslations("agent");
  const name = t(`metrics.nav.${current}`);
  const groups = metricsNavFor(
    periodCarry(query),
    canSeePilot(staff),
    canSeeBreakdown(staff),
    canSeeStaffKpi(staff),
  ).map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      label: t(`metrics.nav.${item.key}`),
    })),
  }));
  const overview = current === "overview";
  return (
    <>
      <PageHeader
        title={title ?? (overview ? t("metrics.title") : name)}
        breadcrumbs={[
          { label: t("nav.groups.analytics") },
          ...(overview
            ? [{ label: t("metrics.title") }]
            : [
                { label: t("metrics.title"), href: "/agent/metrics" },
                { label: name },
              ]),
        ]}
        breadcrumbsLabel={t("breadcrumbs")}
      />
      <SectionNav
        groups={groups}
        current={current}
        label={t("metrics.nav.label")}
        menuLabel={t("metrics.nav.menu", { name })}
        chips
      >
        {children}
      </SectionNav>
    </>
  );
}

/**
 * Период подраздела: итог действия, форма GET (работает без скриптов) и строка "что показано". Флажок "без известных
 * проблем" есть у подразделов, которые считают обращения (problems).
 */
export async function PeriodBlock({
  view,
  invalid,
  query,
  problems = true,
}: {
  view: MetricsView;
  invalid: boolean;
  query: MetricsQuery;
  problems?: boolean;
}) {
  const t = await getTranslations("agent");
  const d = await getDates();
  const { period } = view;
  const error = firstParam(query.error);
  return (
    <>
      {invalid && <Alert tone="danger">{t("metrics.period.invalid")}</Alert>}
      {firstParam(query.done) === "reviewed" && (
        <Alert tone="success">{t("metrics.done.reviewed")}</Alert>
      )}
      {error && ["forbidden", "invalid_input", "not_found"].includes(error) && (
        <Alert tone="danger">{t(`metrics.errors.${error}`)}</Alert>
      )}
      <form
        method="get"
        className="flex flex-wrap items-end gap-3"
        data-period-form
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="metrics-period">{t("metrics.period.label")}</Label>
          <Select
            id="metrics-period"
            name="period"
            defaultValue={period.preset}
            aria-describedby="metrics-period-hint"
          >
            {METRICS_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(`metrics.period.days${preset}`)}
              </option>
            ))}
            <option value="custom">{t("metrics.period.custom")}</option>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="metrics-from">{t("metrics.period.from")}</Label>
          <Input
            id="metrics-from"
            name="from"
            type="date"
            defaultValue={period.fromDay}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="metrics-to">{t("metrics.period.to")}</Label>
          <Input
            id="metrics-to"
            name="to"
            type="date"
            defaultValue={period.toDay}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="metrics-line">{t("metrics.line.label")}</Label>
          <Select id="metrics-line" name="line" defaultValue={view.line}>
            <option value="support">{t("metrics.line.support")}</option>
            <option value="sales">{t("metrics.line.sales")}</option>
          </Select>
        </div>
        {problems && (
          <label className="inline-flex min-h-control items-center gap-2">
            <input
              type="checkbox"
              name="noProblems"
              value="on"
              defaultChecked={view.withoutProblems}
              className="size-5 accent-primary"
            />
            {t("metrics.noProblems")}
          </label>
        )}
        <SubmitButton>{t("metrics.period.show")}</SubmitButton>
        <p
          id="metrics-period-hint"
          className="basis-full text-sm text-muted-foreground"
        >
          {t("metrics.period.hint")}
        </p>
      </form>
      <p
        className="text-sm text-secondary-foreground"
        data-period={`${period.fromDay}..${period.toDay}`}
      >
        {t("metrics.period.line", {
          period: d.range(period.from, new Date(period.to.getTime() - 1), {
            timeZone: view.timeZone,
          }),
          days: period.days,
          zone: view.timeZone,
        })}{" "}
        {t("metrics.definition")}
      </p>
    </>
  );
}
