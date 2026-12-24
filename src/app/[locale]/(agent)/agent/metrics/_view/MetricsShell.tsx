import { CalendarDays, RotateCcw, SlidersHorizontal } from "lucide-react";
import { PeriodForm } from "./PeriodForm";
import { reviewSelection, periodLink } from "../dashboard";
import { Link } from "@/i18n/navigation";
import { contentAccess } from "@/modules/hdk/api/content-review";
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
  current: MetricsSectionKey | "documents" | "api" | "releases";
  query: MetricsQuery;
  title?: string;
  children: ReactNode;
}) {
  const [t, access] = await Promise.all([getTranslations("agent"), contentAccess(staff)]);
  const reports = (["documents", "api", "releases"] as const).filter((key) => access[key]);
  const name = t(current in access ? `metrics.review.${current}` : `metrics.nav.${current}`);
  const carry = periodCarry(query);
  const groups = metricsNavFor(
    carry,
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
                { label: t("metrics.title"), href: "/agent/metrics" + (carry ? "?" + carry : "") },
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
        {reports.length > 0 && (
          <nav data-review-nav aria-label={t("metrics.review.reports")} className="flex flex-wrap items-center gap-x-3 border-b border-border text-xs tablet:gap-x-4 tablet:text-sm">
            <span className="hidden text-xs font-medium text-muted-foreground tablet:inline">{t("metrics.review.reports")}</span>
            {reports.map((key) => <Link key={key} data-report={key} aria-current={current === key ? "page" : undefined}
              prefetch={false} href={`/agent/metrics/${key}${carry ? "?" + carry : ""}`}
              className={current === key ? "inline-flex min-h-control items-center border-b-2 border-primary font-semibold text-link" : "inline-flex min-h-control items-center text-secondary-foreground hover:underline"}>
              {t(`metrics.review.${key}`)}
            </Link>)}
          </nav>
        )}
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
  compact = false,
  staffPage = false,
  supportOnly = false,
  supportTab = 'rules',
}: {
  view: MetricsView;
  invalid: boolean;
  query: MetricsQuery;
  problems?: boolean;
  compact?: boolean;
  staffPage?: boolean;
  supportOnly?: boolean;
  supportTab?: 'rules' | 'impact' | 'gaps' | 'tez' | 'answers' | 'handoffs';
}) {
  const t = await getTranslations("agent");
  const d = await getDates();
  const { period } = view;
  const error = firstParam(query.error);
  const Form = compact ? PeriodForm : "form";
  const path = staffPage ? "/agent/metrics/staff" : "/agent/metrics";
  const selected:Record<string,string> = compact && !staffPage ? reviewSelection(firstParam(query.metric), firstParam(query.by)) : {};
  const controls = (
    <>
      {invalid && <Alert tone="danger">{t("metrics.period.invalid")}</Alert>}
      {firstParam(query.done) === "reviewed" && (
        <Alert tone="success">{t("metrics.done.reviewed")}</Alert>
      )}
      {error && ["forbidden", "invalid_input", "not_found"].includes(error) && (
        <Alert tone="danger">{t(`metrics.errors.${error}`)}</Alert>
      )}
      <Form
        key={compact ? period.fromDay+period.toDay+period.preset+view.line+view.withoutProblems : undefined}
        method="get"
        className={compact ? "grid min-w-0 items-end gap-3 @md:grid-cols-2 @2xl:grid-cols-4" : "flex flex-wrap items-end gap-3"}
        data-period-form
      >
        {Object.entries(selected).map(([key,value])=><input type="hidden" name={key} value={value} key={key}/>)}
        {supportOnly && <input type="hidden" name="tab" value={supportTab} />}
        {supportOnly && ['tez','answers','handoffs'].includes(supportTab) && ['language','channel','module'].map(key => {
          const value = firstParam(query[key]);
          return value && /^[a-zA-Z0-9_-]{1,36}$/.test(value) ? <input key={key} type="hidden" name={key} value={value}/> : null;
        })}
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
            {!supportOnly && <option value="sales">{t("metrics.line.sales")}</option>}
          </Select>
        </div>
        {problems && (
          <label className={compact ? "inline-flex min-h-control items-center gap-2 @2xl:col-span-3" : "inline-flex min-h-control items-center gap-2"}>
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
          className="col-span-full basis-full text-sm text-muted-foreground"
        >
          {t("metrics.period.hint")}
        </p>
      </Form>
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

  if (!compact && !supportOnly) return controls;
  if (compact) return <section className="@container grid min-w-0 gap-2 rounded-card border border-border bg-card p-3" aria-label={t('metricDesk.applied')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <CalendarDays className="me-1 hidden size-4 text-muted-foreground @sm:block" aria-hidden/>
        {METRICS_PRESETS.map(days=><Link key={days} prefetch={false}
          aria-current={period.preset===days?'true':undefined}
          href={periodLink(path,days,view.line,view.withoutProblems,selected)}
          className="inline-flex min-h-control-small items-center rounded-control px-2 font-medium hover:bg-card-soft aria-[current=true]:bg-selected aria-[current=true]:text-selected-foreground">
          {t(`metrics.period.days${days}`)}
        </Link>)}
      </div>
      <Link href={path} prefetch={false} title={t('metricDesk.reset')} className="inline-flex min-h-control-small min-w-control-small items-center justify-center gap-1 rounded-control text-sm text-link hover:underline">
        <RotateCcw aria-hidden className="size-4"/><span className="sr-only @xs:not-sr-only">{t('metricDesk.reset')}</span>
      </Link>
    </div>
    <details open={invalid || !!error} className="group min-w-0 border-t border-border pt-1">
      <summary className="flex min-h-control-small cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1.5 font-semibold text-link group-open:underline">
          <SlidersHorizontal aria-hidden className="size-4"/>{t('metricDesk.filters')}
        </span>
        <span className="font-medium">{t(`metrics.line.${view.line}`)}</span>
        <span>{d.range(period.from,new Date(+period.to-1),{timeZone:view.timeZone})}</span>
        {view.withoutProblems && <span className="text-label-blue-fg">{t("metrics.noProblems")}</span>}
        <span className="text-xs text-muted-foreground">{view.timeZone}</span>
      </summary>
      <div className="grid min-w-0 gap-3 pt-3">{controls}</div>
    </details>
  </section>;
  return (
    <details open={invalid || !!error} className="rounded-card border border-border bg-card px-3 py-1">
      <summary className="cursor-pointer py-2 text-sm font-medium text-link">
        {t(`metrics.line.${view.line}`)} · {d.range(period.from, new Date(+period.to - 1), { timeZone: view.timeZone })}
        {view.withoutProblems && " · " + t("metrics.noProblems")}
        <span className="ms-3 text-muted-foreground">{view.timeZone}</span>
      </summary>
      <div className="flex flex-col gap-3 py-3">{controls}</div>
    </details>
  );
}
