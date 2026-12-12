import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { orgChannels } from '@/modules/hdh/api/history';
import { canSeePilot, isPilotOrg } from '@/modules/hdt/api';
import { getOrganization, orgBillingView, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { InfoList } from '@/ui/components/InfoList';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionCard } from '@/ui/components/SectionCard';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { OrgBilling } from './OrgBilling';
import { OrgChannels } from './OrgChannels';
import { OrgPeople } from './OrgPeople';
import { OrgSettings } from './OrgSettings';
import { OrgSmartupTasks } from './OrgSmartupTasks';
import { OrgTickets } from './OrgTickets';
import { orgTabHref, orgTabItems, orgTabOf, orgTabsFor } from './tabs';

export const generateMetadata = localizedTitle('agent.orgs.title');

const ERRORS = new Set(['stale_session', 'forbidden', 'not_found', 'invalid_input', 'already_member', 'rate_limited', 'phone_taken', 'phone_invalid']);
const DONE = new Set(['roleChanged', 'disabled', 'enabled', 'invited', 'revoked', 'settingsSaved', 'aiEnabled', 'aiDisabled', 'chatEnabled', 'chatDisabled', 'pilotOn', 'pilotOff', 'contractSaved', 'contractCleared', 'anonymized', 'phoneSaved', 'phoneCleared', 'smartupSaved']);
/** Итог действий с доменами почты: свои тексты в orgs.domains. */
const DOMAIN_ERRORS = new Set(['invalid_input', 'domain_taken', 'forbidden']);
const DOMAIN_DONE = { domainAdded: 'added', domainRemoved: 'removed' } as const;
/** Итог действий с лицензией из биллинга Smartup (план INT1-2): свои тексты в orgs.billing. */
const BILLING_ERRORS = new Set(['billing_taken', 'billing_unavailable', 'rate_limited', 'not_found', 'forbidden', 'invalid_input']);
const BILLING_DONE = { billingLinked: 'linked', billingRefreshed: 'refreshed', billingUnlinked: 'unlinked' } as const;
/** Сотрудники, которые заводят обращение за клиента (страница /agent/tickets/new). */
const TICKET_WRITERS = new Set(['agent_l1', 'agent_l2', 'care', 'admin', 'sales']);

// Карточка организации в рабочем месте (FR-ID-13, FR-ADM-02; образец "Карточка" ТЗ 8.11; аудит 08.12.2026, Н-16;
// решение 0306): шаблон RecordPage, вкладки "Обращения" (по умолчанию), "Люди", "Каналы" (лента "Все каналы" вехи C7,
// CH-07, CH-52), "Настройки" (с лицензией из биллинга Smartup, план INT1-2); справа сведения (сервер, категория, AI и
// согласие, чат, договор, окончание лицензии). В шапке "Обращение за
// клиента". Участники видны всем сотрудникам-людям, управляют ролями, участниками и приглашениями care и admin.
// Данные читаются только для открытой вкладки. Неверный или неизвестный адрес: 404.
export default async function OrganizationPage({ params, searchParams }: PageProps<'/[locale]/agent/organizations/[orgId]'>) {
  const staff = await requireStaffActor();
  const { orgId } = await params;
  const org = await getOrganization(staff, orgId);
  if (!org) notFound();
  const role = staff.actor.staffRole;
  const canManage = role === 'care' || role === 'admin';
  const isAdmin = role === 'admin';
  const query = await searchParams;
  const tabs = orgTabsFor(org.kind);
  const tab = orgTabOf(firstParam(query.tab), tabs);
  const t = await getTranslations('agent');
  const d = await getDates();
  const locale = await getLocale();
  // Отметка пилота (план M9, решение 11): видят care и администратор, меняет администратор.
  const pilot = canSeePilot(staff) ? await isPilotOrg(staff, org.orgId) : null;
  // Вкладка "Каналы": сервис отдаёт null служебной организации, у неё вкладки нет.
  const channels = tab === 'channels' ? await orgChannels(staff, org.orgId) : null;
  // Лицензия из биллинга Smartup (план INT1-2): снимок из базы портала, без запроса в Smartup; у служебной организации нет.
  const billing = org.kind === 'client' && tab !== 'people' ? await orgBillingView(staff, org.orgId) : null;
  const error = firstParam(query.error);
  const billingNotice = query.billing !== undefined;
  const done = firstParam(query.done);
  // Свежий вход возвращает на ту же вкладку.
  const here = `/${locale}${orgTabHref(org.orgId, tab)}`;
  const date = (day: string) => d.date(new Date(`${day}T00:00:00Z`), 'UTC');

  return (
    <RecordPage
      title={org.name}
      breadcrumbs={[{ label: t('nav.groups.clients') }, { label: t('orgs.title'), href: '/agent/organizations' }, { label: org.name }]}
      breadcrumbsLabel={t('breadcrumbs')}
      labels={
        <>
          <StatusLabel tone={org.state === 'active' ? 'green' : 'gray'}>{t(`orgs.states.${org.state}`)}</StatusLabel>
          {org.category && <span>{`${t('orgs.category')} ${org.category}`}</span>}
          {pilot && <StatusLabel tone="blue">{t('orgs.pilot.title')}</StatusLabel>}
        </>
      }
      action={
        org.kind === 'client' && TICKET_WRITERS.has(role) ? (
          <Link href={`/agent/tickets/new?org=${org.orgId}`} className={buttonVariants({ variant: 'primary' })}>
            {t('newTicket.open')}
          </Link>
        ) : undefined
      }
      tabs={
        <Tabs
          label={t('clientCard.tabs.label')}
          current={tab}
          items={orgTabItems(org.orgId, tabs, {
            tickets: t('clientCard.tabs.tickets'),
            people: t('clientCard.tabs.people'),
            channels: t('clientCard.tabs.channels'),
            smartup: t('clientCard.tabs.smartup'),
            settings: t('clientCard.tabs.settings'),
          })}
        />
      }
      notices={
        <>
          {error && DOMAIN_ERRORS.has(error) && query.domain !== undefined && <Alert tone="danger">{t(`orgs.domains.errors.${error}`)}</Alert>}
          {error && BILLING_ERRORS.has(error) && billingNotice && <Alert tone="danger">{t(`orgs.billing.errors.${error}`)}</Alert>}
          {done && done in BILLING_DONE && <Alert tone="success">{t(`orgs.billing.done.${BILLING_DONE[done as keyof typeof BILLING_DONE]}`)}</Alert>}
          {done && done in DOMAIN_DONE && <Alert tone="success">{t(`orgs.domains.done.${DOMAIN_DONE[done as keyof typeof DOMAIN_DONE]}`)}</Alert>}
          {error && ERRORS.has(error) && query.domain === undefined && !billingNotice && (
            <Alert tone="danger">
              {t(`orgs.errors.${error}`)}
              {error === 'stale_session' && (
                <>
                  {' '}
                  <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`} className="font-semibold underline">
                    {t('orgs.reauth')}
                  </a>
                </>
              )}
            </Alert>
          )}
          {done && DONE.has(done) && <Alert tone="success">{t(`orgs.done.${done}`)}</Alert>}
        </>
      }
      asideLabel={t('orgs.info')}
      // Таблице участников (семь колонок с полем телефона) нужна вся ширина: на вкладке "Люди" сведений справа нет.
      aside={
        tab === 'people' ? undefined : (
          <SectionCard title={t('orgs.info')}>
            <InfoList
              items={[
                { label: t('orgs.inn'), value: org.inn ?? t('orgs.none') },
                { label: t('orgs.server'), value: org.serverName },
                { label: t('orgs.category'), value: org.category ?? t('orgs.none') },
                { label: t('orgs.state'), value: t(`orgs.states.${org.state}`) },
                { label: t('orgs.ai'), value: t(org.isAiEnabled ? 'orgs.aiOn' : 'orgs.aiOff') },
                { label: t('orgs.chat.title'), value: org.kind === 'client' ? <span data-testid="org-chat">{t(org.isChatEnabled ? 'orgs.chat.on' : 'orgs.chat.off')}</span> : null },
                { label: t('orgs.contract.label'), value: canManage && org.contractEndsOn ? date(org.contractEndsOn) : null },
                { label: t('orgs.billing.licenceEnd'), value: billing?.link?.licenceEndOn ? <span data-testid="org-licence-end">{date(billing.link.licenceEndOn)}</span> : null },
              ]}
            />
            <p className="text-sm text-secondary-foreground" data-testid="org-ai-consent">
              {org.aiConsentOn && org.aiConsentRef ? t('orgs.aiConsent', { date: date(org.aiConsentOn), ref: org.aiConsentRef }) : t('orgs.aiConsentNone')}
            </p>
            {isAdmin && (
              <Link href={`/agent/settings/audit?org=${org.orgId}`} className="self-start text-sm font-medium text-link underline-offset-2 hover:underline">
                {t('orgs.auditLink')}
              </Link>
            )}
          </SectionCard>
        )
      }
    >
      {tab === 'tickets' && <OrgTickets staff={staff} orgId={org.orgId} orgName={org.name} />}
      {tab === 'people' && (
        <OrgPeople
          staff={staff}
          orgId={org.orgId}
          memberQuery={firstParam(query.mq)?.trim().slice(0, 100) ?? ''}
          memberAfter={firstParam(query.after) ?? null}
          canManage={canManage}
          isAdmin={isAdmin}
        />
      )}
      {tab === 'channels' && channels && <OrgChannels orgId={org.orgId} orgName={org.name} view={channels} />}
      {tab === 'smartup' && <OrgSmartupTasks staff={staff} orgId={org.orgId} />}
      {tab === 'settings' && <OrgSettings staff={staff} org={org} canManage={canManage} isAdmin={isAdmin} pilot={pilot} />}
      {tab === 'settings' && billing && <OrgBilling staff={staff} orgId={org.orgId} view={billing} query={firstParam(query.bq)?.trim().slice(0, 100) ?? ''} />}
    </RecordPage>
  );
}
