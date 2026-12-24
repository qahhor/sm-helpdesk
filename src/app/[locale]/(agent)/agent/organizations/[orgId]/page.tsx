import { localizedTitle } from "@/i18n/page-metadata";
import { Building2, Server, TicketPlus, Users } from "lucide-react";
import { Suspense } from "react";
import { ContactPanel } from "../../contacts/ContactPanel";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getDates } from "@/i18n/dates";
import { canSeeCare } from "@/modules/hdt/api/client-care";
import { Link } from "@/i18n/navigation";
import { firstParam } from "@/lib/search-params";
import { LabSummary } from "../../contacts/ContactLab";
import { orgTimeline } from "@/modules/hdh/api/timeline";
import {
  canSeePilot,
  CLIENT_HEALTH_DAYS,
  isPilotOrg,
  ORG_SLA_DAYS,
  orgHealth,
  orgNps,
  orgSlaSummary,
  type SlaShare,
} from "@/modules/hdt/api";
import {
  getOrganization,
  orgBillingView,
  requireStaffActor,
} from "@/modules/hdu/api";
import { Alert } from "@/ui/components/alert";
import { FocusNotice } from "@/ui/components/FocusNotice";
import { buttonVariants } from "@/ui/components/button";
import { InfoList } from "@/ui/components/InfoList";
import { RecordPage } from "@/ui/components/RecordPage";
import { SectionCard } from "@/ui/components/SectionCard";
import { StatusLabel } from "@/ui/components/StatusLabel";
import { Tabs } from "@/ui/components/Tabs";
import { OrgBilling } from "./OrgBilling";
import { OrgChannels } from "./OrgChannels";
import { OrgPeople } from "./OrgPeople";
import { OrgSettings } from "./OrgSettings";
import { OrgSmartupTasks } from "./OrgSmartupTasks";
import { OrgTickets } from "./OrgTickets";
import { orgListReturn, orgPath, ticketWriters, withOrgList } from "../desk";
import { orgTabHref, orgTabItems, orgTabOf, orgTabsFor } from "./tabs";

export const generateMetadata = localizedTitle("agent.orgs.title");

const ERRORS = new Set([
  "stale_session",
  "forbidden",
  "not_found",
  "invalid_input",
  "already_member",
  "member_disabled",
  "email_taken",
  "staff_account",
  "rate_limited",
  "phone_taken",
  "phone_invalid",
]);
const DONE = new Set([
  "roleChanged",
  "disabled",
  "enabled",
  "invited",
  "revoked",
  "settingsSaved",
  "aiEnabled",
  "aiDisabled",
  "chatEnabled",
  "chatDisabled",
  "surveyOn",
  "surveyOff",
  "pilotOn",
  "pilotOff",
  "contractSaved",
  "contractCleared",
  "anonymized",
  "phoneSaved",
  "phoneCleared",
  "smartupSaved",
]);
/** Итог действий с доменами почты: свои тексты в orgs.domains. */
const DOMAIN_ERRORS = new Set(["invalid_input", "domain_taken", "forbidden"]);
const DOMAIN_DONE = { domainAdded: "added", domainRemoved: "removed" } as const;
/** Итог действий с лицензией из биллинга Smartup (план INT1-2): свои тексты в orgs.billing. */
const BILLING_ERRORS = new Set([
  "billing_taken",
  "billing_unavailable",
  "rate_limited",
  "not_found",
  "forbidden",
  "invalid_input",
]);
const BILLING_DONE = {
  billingLinked: "linked",
  billingRefreshed: "refreshed",
  billingUnlinked: "unlinked",
} as const;

// Карточка организации в рабочем месте (FR-ID-13, FR-ADM-02; образец "Карточка" ТЗ 8.11; аудит 08.12.2026, Н-16;
// решение 0306): шаблон RecordPage, вкладки "Обращения" (по умолчанию), "Люди", "Каналы" (лента "Все каналы" вехи C7,
// CH-07, CH-52), "Настройки" (с лицензией из биллинга Smartup, план INT1-2); справа сведения (сервер, категория, AI и
// согласие, чат, договор, окончание лицензии). В шапке "Обращение за
// клиента". Участники видны всем сотрудникам-людям, управляют ролями, участниками и приглашениями care и admin.
// Данные читаются только для открытой вкладки. Неверный или неизвестный адрес: 404.
export default async function OrganizationPage({
  params,
  searchParams,
}: PageProps<"/[locale]/agent/organizations/[orgId]">) {
  const staff = await requireStaffActor();
  const { orgId } = await params;
  const org = await getOrganization(staff, orgId);
  if (!org) notFound();
  const role = staff.actor.staffRole;
  const canManage = role === "care" || role === "admin";
  const isAdmin = role === "admin";
  const query = await searchParams;
  const listHref = orgListReturn(firstParam(query.list));
  const list = listHref.slice(orgPath.length + 1);
  const tabs = orgTabsFor(org.kind);
  const tab = orgTabOf(firstParam(query.tab), tabs);
  const t = await getTranslations("agent");
  const d = await getDates();
  const locale = await getLocale();
  // Отметка пилота (план M9, решение 11): видят care и администратор, меняет администратор.
  const pilot = canSeePilot(staff) ? await isPilotOrg(staff, org.orgId) : null;
  const careTab = pilot && org.kind === "client" && org.state === "active" && await canSeeCare(staff)
    ? [{key:"clientCare",href:`/agent/client-care?orgId=${org.orgId}`,label:t("clientCare.title")}]
    : [];
  // Вкладка "Каналы": сервис отдаёт null служебной организации, у неё вкладки нет.
  const filters = Object.fromEntries(
    ["before", "kind", "person", "owner", "channel", "outcome", "from", "to", "memberQuery"].flatMap((key) => {
      const value = firstParam(query[key]);
      return value ? [[key, value]] : [];
    }),
  );
  const channels =
    tab === "channels" ? await orgTimeline(staff, org.orgId, filters, d.timeZone) : null;
  // Лицензия из биллинга Smartup (план INT1-2): снимок из базы портала, без запроса в Smartup; у служебной организации нет.
  const billing =
    org.kind === "client" && tab !== "people"
      ? await orgBillingView(staff, org.orgId)
      : null;
  // NPS организации за последние 90 дней (план SQ1, решение 0421): только у клиента и только в сведениях справа.
  const nps =
    org.kind === "client" && tab !== "people"
      ? await orgNps(staff, org.orgId)
      : null;
  // Сроки и оценки организации за 90 дней (план SQ1, решение 0424): тем, кому открыт срез по организациям.
  const sla =
    org.kind === "client" && tab !== "people"
      ? await orgSlaSummary(staff, org.orgId)
      : null;
  // Клиент за 90 дней (план ST1, было 180) и признаки "нужно внимание" (план SQ1, решение 0426): тем же, кому открыт срез по организациям.
  const health =
    org.kind === "client" && tab !== "people"
      ? await orgHealth(staff, org.orgId)
      : null;
  const slaText = (value: SlaShare) =>
    value.percent === null
      ? t("orgs.sla.none")
      : t("orgs.sla.share", {
          percent: value.percent,
          breached: value.breached,
        });
  const error = firstParam(query.error);
  const billingNotice = query.billing !== undefined;
  const done = firstParam(query.done);
  // Свежий вход возвращает на ту же вкладку.
  const here = `/${locale}${withOrgList(orgTabHref(org.orgId, tab), listHref)}`;
  const date = (day: string) => d.date(new Date(`${day}T00:00:00Z`), "UTC");

  return (
    <RecordPage
      title={<span className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex size-control shrink-0 items-center justify-center rounded-control bg-selected text-selected-foreground">
          <Building2 className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 wrap-anywhere">{org.name}</span>
      </span>}
      breadcrumbs={[
        { label: t("nav.groups.clients") },
        { label: t("orgs.title"), href: listHref },
        { label: org.name },
      ]}
      breadcrumbsLabel={t("breadcrumbs")}
      labels={
        <>
          <StatusLabel tone={org.state === "active" ? "green" : "gray"}>
            {t(`orgs.states.${org.state}`)}
          </StatusLabel>
          {org.companyId && <span className="text-sm tabular-nums wrap-anywhere">{t("orgs.desk.id", { value: org.companyId })}</span>}
          {org.inn && <span className="text-sm tabular-nums">{t("orgs.inn")} {org.inn}</span>}
          <span className="inline-flex min-w-0 items-center gap-1.5 text-sm wrap-anywhere text-secondary-foreground">
            <Server className="size-4 shrink-0" aria-hidden />{org.serverName}
          </span>
          <span className="inline-flex items-center gap-1.5 text-sm text-secondary-foreground">
            <Users className="size-4" aria-hidden />{t("orgs.record.activePeople", { count: org.memberCount })}
          </span>
          {org.category && (
            <StatusLabel tone="blue">{t("orgs.desk.category", { value: org.category })}</StatusLabel>
          )}
          {pilot && (
            <StatusLabel tone="blue">{t("orgs.pilot.title")}</StatusLabel>
          )}
        </>
      }
      action={
        org.kind === "client" && org.state === "active" && org.memberCount > 0 && ticketWriters.has(role) ? (
          <Link
            href={`/agent/tickets/new?org=${org.orgId}`}
            className={buttonVariants({ variant: "primary" })}
          >
            <TicketPlus aria-hidden className="size-4" />{t("newTicket.open")}
          </Link>
        ) : undefined
      }
      tabs={
        <div className="[&>nav]:flex-wrap [&>nav>a]:max-tablet:px-2 [&>nav>a]:max-tablet:text-xs">
        <Tabs
          label={t("clientCard.tabs.label")}
          current={tab}
          items={[...orgTabItems(org.orgId, tabs, {
            tickets: t("clientCard.tabs.tickets"),
            people: t("clientCard.tabs.people"),
            channels: t("clientCard.tabs.channels"),
            smartup: t("clientCard.tabs.smartup"),
            settings: t("clientCard.tabs.settings"),
          }).map(item => ({ ...item, href: withOrgList(item.href, listHref) })), ...careTab]}
        />
        </div>
      }
      notices={
        // Итог действия получает фокус (HDT2, И18): программа экранного доступа читает его после перехода.
        (done || error) && (
        <FocusNotice className="flex flex-col gap-2 empty:hidden">
          {tab === "channels" && done === "personChecked" && <Alert tone="success">{t("ccCard.saved")}</Alert>}
          {tab === "channels" && error === "already_bound" && <Alert tone="danger">{t("ccCard.conflict")}</Alert>}
          {error && DOMAIN_ERRORS.has(error) && query.domain !== undefined && (
            <Alert tone="danger">{t(`orgs.domains.errors.${error}`)}</Alert>
          )}
          {error && BILLING_ERRORS.has(error) && billingNotice && (
            <Alert tone="danger">{t(`orgs.billing.errors.${error}`)}</Alert>
          )}
          {done && done in BILLING_DONE && (
            <Alert tone="success">
              {t(
                `orgs.billing.done.${BILLING_DONE[done as keyof typeof BILLING_DONE]}`,
              )}
            </Alert>
          )}
          {done && done in DOMAIN_DONE && (
            <Alert tone="success">
              {t(
                `orgs.domains.done.${DOMAIN_DONE[done as keyof typeof DOMAIN_DONE]}`,
              )}
            </Alert>
          )}
          {error &&
            ERRORS.has(error) &&
            query.domain === undefined &&
            !billingNotice && (
              <Alert tone="danger">
                {t(`orgs.errors.${error}`)}
                {error === "stale_session" && (
                  <>
                    {" "}
                    <a
                      href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`}
                      className="font-semibold underline"
                    >
                      {t("orgs.reauth")}
                    </a>
                  </>
                )}
              </Alert>
            )}
          {done && DONE.has(done) && (
            <Alert tone="success">{t(`orgs.done.${done}`)}</Alert>
          )}
        </FocusNotice>
        )
      }
      asideLabel={t("orgs.info")}
      // Вкладке участников с полями телефона и управлением доступом отводится вся ширина.
      aside={
        tab === "people" ? undefined : (
          <>
          {org.kind === "client" && (
          <SectionCard className="gap-3" title={t("orgs.record.service")}>
            {health && (
              <div
                className="flex flex-col gap-2 border-b border-border pb-3 text-sm"
                data-testid="org-health"
              >
                <span className="font-semibold">
                  {t("orgs.health.title", { days: CLIENT_HEALTH_DAYS })}
                </span>
                <dl className="grid grid-cols-2 gap-2">
                  {([
                    [t("orgs.record.tickets"), health.created],
                    [t("orgs.record.urgent"), health.urgent],
                    [t("orgs.record.low"), health.low],
                    [t("orgs.record.reopened"), health.reopened],
                  ] as const).map(([label, count]) => (
                    <div key={label} className="flex min-w-0 flex-col justify-between gap-1 rounded-control bg-card-soft px-3 py-2">
                      <dt className="text-xs wrap-anywhere text-secondary-foreground">{label}</dt>
                      <dd className="text-base font-semibold tabular-nums">{count}</dd>
                    </div>
                  ))}
                </dl>
                {health.flags.length === 0 ? (
                  <span className="text-label-green-fg">
                    {t("orgs.health.ok")}
                  </span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {health.flags.map((flag) => (
                      <span key={flag} data-flag={flag}>
                        <StatusLabel tone="danger" className="whitespace-normal wrap-anywhere">
                          {t(`metrics.clients.flag.${flag}`)}
                        </StatusLabel>
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )}
            <InfoList layout="stacked" className="gap-2 [&_dd]:font-medium [&_dd]:tabular-nums [&_dt]:text-xs"
              items={[
                {
                  label: t("orgs.nps"),
                  value:
                    org.kind === "client" ? (
                      <span data-testid="org-nps">
                        {nps && nps.index !== null
                          ? t("orgs.npsValue", {
                              index: nps.index,
                              count: nps.count,
                            })
                          : t("orgs.npsNone")}
                      </span>
                    ) : null,
                },
                {
                  label: t("orgs.sla.firstResponse", { days: ORG_SLA_DAYS }),
                  value: sla ? (
                    <span data-testid="org-sla-first">
                      {slaText(sla.firstResponse)}
                    </span>
                  ) : null,
                },
                {
                  label: t("orgs.sla.resolution", { days: ORG_SLA_DAYS }),
                  value: sla ? (
                    <span data-testid="org-sla-resolution">
                      {slaText(sla.resolution)}
                    </span>
                  ) : null,
                },
                {
                  label: t("orgs.sla.csat", { days: ORG_SLA_DAYS }),
                  value: sla ? (
                    <span data-testid="org-csat">
                      {sla.csatAverage === null
                        ? t("orgs.sla.none")
                        : t("orgs.sla.csatValue", {
                            average: Math.round(sla.csatAverage * 10) / 10,
                            count: sla.csatCount,
                          })}
                    </span>
                  ) : null,
                },
              ]}
            />
            {sla && (
              // Выгрузка обращений организации за 90 дней с отметками нарушений: обычный переход, файл отдаёт обработчик.
              <a
                href={`/${locale}/agent/metrics/export?report=requests&period=${ORG_SLA_DAYS}&org=${org.orgId}`}
                className="self-start text-sm font-medium text-link underline-offset-2 hover:underline"
                data-testid="org-sla-export"
              >
                {t("orgs.sla.export")}
              </a>
            )}
          </SectionCard>
          )}
          <SectionCard className="min-w-0 gap-3" title={t("orgs.record.details")}>
            <InfoList className="grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 wrap-anywhere [&_dd>span]:max-w-full [&_dd_span]:whitespace-normal" items={[
                {
                  label: t("orgs.ai"),
                  value: <StatusLabel tone={org.isAiEnabled ? "green" : "gray"}>{t(org.isAiEnabled ? "orgs.aiOn" : "orgs.aiOff")}</StatusLabel>,
                },
                {
                  label: t("orgs.chat.title"),
                  value:
                    org.kind === "client" ? (
                      <span data-testid="org-chat"><StatusLabel tone={org.isChatEnabled ? "green" : "gray"}>
                        {t(
                          org.isChatEnabled ? "orgs.chat.on" : "orgs.chat.off",
                        )}
                      </StatusLabel></span>
                    ) : null,
                },
                {
                  label: t("orgs.contract.label"),
                  value:
                    canManage && org.contractEndsOn
                      ? date(org.contractEndsOn)
                      : null,
                },
                {
                  label: t("orgs.billing.licenceEnd"),
                  value: billing?.link?.licenceEndOn ? (
                    <span data-testid="org-licence-end">
                      {date(billing.link.licenceEndOn)}
                    </span>
                  ) : null,
                },
            ]} />
            <p
              className="text-xs wrap-anywhere text-secondary-foreground"
              data-testid="org-ai-consent"
            >
              {org.aiConsentOn && org.aiConsentRef
                ? t("orgs.aiConsent", {
                    date: date(org.aiConsentOn),
                    ref: org.aiConsentRef,
                  })
                : t("orgs.aiConsentNone")}
            </p>
            {billing && (
              <p className="border-t border-border pt-3 text-xs wrap-anywhere text-secondary-foreground" data-testid="org-snapshot" aria-live="polite" aria-atomic="true">
                {!billing.enabled && <span>{t("orgs.billing.disabled")} </span>}
                {billing.link?.syncError
                  ? <span className="text-danger-foreground">{t("orgs.billing.syncError")} </span>
                  : null}
                {billing.link?.syncedOn
                  ? t(billing.link.syncError ? "ccCard.attempted" : "ccCard.updated", { date: d.dateTime(billing.link.syncedOn) })
                  : billing.enabled && t("ccCard.noSnapshot")}
              </p>
            )}
            {isAdmin && (
              <Link
                href={`/agent/settings/audit?org=${org.orgId}`}
                className="self-start text-sm font-medium text-link underline-offset-2 hover:underline"
              >
                {t("orgs.auditLink")}
              </Link>
            )}
          </SectionCard>
          </>
        )
      }
    >
      {org.kind === "client" && org.state === "active" && (tab === "tickets" || tab === "channels") && (
        <ContactPanel staff={staff} orgId={org.orgId} personId={tab === 'channels' ? filters.person : undefined} />
      )}
      {tab === "tickets" && (
        <OrgTickets staff={staff} orgId={org.orgId} />
      )}
      {tab === "people" && (
        <OrgPeople
          channels={tabs.includes("channels")}
          listHref={listHref}
          staff={staff}
          orgId={org.orgId}
          memberQuery={firstParam(query.mq)?.trim().slice(0, 100) ?? ""}
          memberAfter={firstParam(query.after) ?? null}
          canManage={canManage}
          isAdmin={isAdmin}
        />
      )}
      {tab === "channels" && channels && <LabSummary ctx={staff} orgId={org.orgId} personId={filters.person} />}
      {tab === "channels" && channels && (
        <OrgChannels list={list} orgId={org.orgId} view={channels} checking={firstParam(query.checking)} />
      )}
      {tab === "channels" && !channels && (
        <Alert tone="danger">
          {t("ccTimeline.invalid")}{" "}
          <Link className="underline" href={withOrgList(orgTabHref(org.orgId, "channels"), listHref)}>{t("ccw.reset")}</Link>
        </Alert>
      )}
      {tab === "smartup" && (
        <Suspense fallback={<p role="status">{t("ccCard.loading")}</p>}>
          <OrgSmartupTasks staff={staff} orgId={org.orgId} />
        </Suspense>
      )}
      {tab === "settings" && (
        <OrgSettings
          list={list}
          staff={staff}
          org={org}
          canManage={canManage}
          isAdmin={isAdmin}
          pilot={pilot}
        />
      )}
      {tab === "settings" && billing && (
        <OrgBilling
          list={list}
          staff={staff}
          orgId={org.orgId}
          view={billing}
          query={firstParam(query.bq)?.trim().slice(0, 100) ?? ""}
        />
      )}
    </RecordPage>
  );
}
