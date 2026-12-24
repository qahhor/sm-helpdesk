import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { functionValue, readSettings } from '@/modules/hdc/api';
import { listOrgFunctions } from '@/modules/hdu/api/orgs';
import { requireStaffActor, staffSecondFactorPolicy } from '@/modules/hdu/api';
import { FUNCTIONS } from '@/settings-registry';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionCard } from '@/ui/components/SectionCard';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { settingsNav } from '../sections';
import { FunctionCard } from './FunctionCard';
import { functionRows, FUNCTIONS_PATH, SERVER_TONE, serverStates, VIEWS } from './view';

export const generateMetadata = localizedTitle('agent.settings.functions.title');

const ERRORS = new Set(['stale_session', 'forbidden', 'invalid_input']);

// "Функции" (план HDC2, 1.2; решение 0658): что включено в портале, чем это грозит и где меняется. Второй вид показывает
// выключатели по организациям: организация может только сузить включённое для портала.
export default async function FunctionsPage({ searchParams }: PageProps<'/[locale]/agent/settings/functions'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const locale = await getLocale();
  const t = await getTranslations('agent');
  const f = await getTranslations('agent.settings.functions');
  const view = firstParam(query.view) === 'orgs' ? 'orgs' : 'portal';
  const [nav, values, factor, orgs] = await Promise.all([
    settingsNav('functions'),
    readSettings(FUNCTIONS.map((def) => def.code)),
    staffSecondFactorPolicy(),
    view === 'orgs' ? listOrgFunctions(staff, { page: firstParam(query.page) }) : null,
  ]);
  const error = firstParam(query.error);
  const done = FUNCTIONS.some((def) => def.key === firstParam(query.done));
  const forced = new Set(factor.enforced ? ['staffSecondFactor'] : []);
  const on = (key: string) => {
    const def = FUNCTIONS.find((item) => item.key === key);
    return def !== undefined && functionValue(def, values.get(def.code)) === true;
  };
  // Организация только сужает включённое для портала: выключенное для портала у организации не действует.
  const cell = (allowed: boolean, portalOn: boolean) =>
    allowed && !portalOn ? <StatusLabel tone="orange" className="whitespace-normal">{f('orgs.portalOff')}</StatusLabel> : <StatusLabel tone={allowed ? 'green' : 'gray'}>{f(allowed ? 'on' : 'off')}</StatusLabel>;
  const aiOn = ['aiFirstLine', 'aiTriage', 'aiCandidates'].some(on);

  return (
    <>
      <PageHeader
        title={f('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: f('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {error && ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header" dropParams={['error']}>
            <Alert tone="danger">
              {f(`errors.${error}`)}
              {error === 'stale_session' && (
                <> <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${FUNCTIONS_PATH}`)}`} className="font-semibold underline">{f('reauth')}</a></>
              )}
            </Alert>
          </FocusNotice>
        )}
        {done && <FocusNotice className="scroll-mt-header" dropParams={['done']}><Alert tone="success">{f('done')}</Alert></FocusNotice>}
        <p className="text-sm text-secondary-foreground">{f('intro')}</p>
        <Tabs label={f('tabsLabel')} current={view} items={VIEWS.map((key) => ({ key, label: f(`tabs.${key}`), href: key === 'portal' ? FUNCTIONS_PATH : `${FUNCTIONS_PATH}?view=${key}` }))} />
        {view === 'portal' && (
          <>
            {functionRows(values, forced).map(({ group, rows }) => (
              <SectionCard key={group} title={f(`groups.${group}`)}>
                <ul className="flex flex-col divide-y divide-border">
                  {rows.map((row) => <FunctionCard key={row.def.key} row={row} />)}
                </ul>
              </SectionCard>
            ))}
            <p className="text-sm text-secondary-foreground">{f('sensitiveHint')}</p>
            <SectionCard title={f('server.title')} description={f('server.intro')}>
              <dl data-server-states="" className="grid gap-x-6 gap-y-2 text-sm tablet:grid-cols-2">
                {serverStates().map(({ key, state }) => (
                  <div key={key} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2">
                    <dt>{f(`server.${key}`)}</dt>
                    <dd><StatusLabel tone={SERVER_TONE[state]}>{f(`server.${state}`)}</StatusLabel></dd>
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2">
                  <dt>{f('server.model')}</dt>
                  <dd className="text-secondary-foreground">{f('server.modelNote')}</dd>
                </div>
              </dl>
            </SectionCard>
          </>
        )}
        {orgs && (
          <>
            <p className="text-sm text-secondary-foreground">{f('orgs.hint')}</p>
            {orgs.items.length === 0 ? <EmptyState text={f('orgs.empty')} /> : (
              <TableFrame label={f('orgs.tableLabel')}>
                <Table>
                  <THead>
                    <Tr><Th scope="col">{f('orgs.name')}</Th><Th scope="col">{f('orgs.ai')}</Th><Th scope="col">{f('orgs.chat')}</Th><Th scope="col">{f('orgs.survey')}</Th></Tr>
                  </THead>
                  <tbody>
                    {orgs.items.map((org) => (
                      <Tr key={org.orgId} data-org={org.orgId}>
                        <Td><Link href={`/agent/organizations/${org.orgId}?tab=settings`} prefetch={false} className="font-medium text-link underline-offset-2 hover:underline">{org.name}</Link></Td>
                        <Td>{cell(org.ai, aiOn)}</Td>
                        <Td>{cell(org.chat, true)}</Td>
                        <Td>{cell(org.survey, on('npsSurvey'))}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableFrame>
            )}
            {(orgs.page > 1 || orgs.hasMore) && (
              <nav aria-label={f('orgs.tableLabel')} className="flex gap-2">
                {orgs.page > 1 && <Link href={`${FUNCTIONS_PATH}?view=orgs&page=${orgs.page - 1}`} className={buttonVariants({ variant: 'secondary', size: 'small' })}>{f('orgs.prev')}</Link>}
                {orgs.hasMore && <Link href={`${FUNCTIONS_PATH}?view=orgs&page=${orgs.page + 1}`} className={buttonVariants({ variant: 'secondary', size: 'small' })}>{f('orgs.next')}</Link>}
              </nav>
            )}
          </>
        )}
      </SettingsLayout>
    </>
  );
}
