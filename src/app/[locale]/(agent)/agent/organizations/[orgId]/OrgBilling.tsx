import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isHduError, type OrgBillingView, searchBillingInstances, type StaffContext } from '@/modules/hdu/api';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SectionCard } from '@/ui/components/SectionCard';
import { InfoList } from '@/ui/components/InfoList';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { linkBillingAction, refreshBillingAction, unlinkBillingAction } from './actions';

// Лицензия из биллинга Smartup на вкладке "Настройки" карточки организации (план INT1, шаг INT1-2; решения 0430, 0433).
// Снимок видят все сотрудники-люди; искать установку по названию или ИНН, привязывать, обновлять и снимать привязку
// могут Customer Care и администратор. Поиск идёт только по запросу (параметр bq), каждый запрос расходует предел.
// Денег нет: ни цен, ни долга. Категорию и дату договора портала снимок не меняет: показывается рядом для сверки.

type SearchResult = { items: Awaited<ReturnType<typeof searchBillingInstances>>; error: string | null };

async function runSearch(staff: StaffContext, query: string): Promise<SearchResult> {
  try {
    return { items: await searchBillingInstances(staff, { query }), error: null };
  } catch (error) {
    if (!isHduError(error)) throw error;
    return { items: [], error: error.code === 'rate_limited' || error.code === 'invalid_input' ? error.code : 'billing_unavailable' };
  }
}

export async function OrgBilling({ staff, orgId, view, query, list }: { list: string; staff: StaffContext; orgId: string; view: OrgBillingView; query: string }) {
  const t = await getTranslations('agent.orgs.billing');
  const card = await getTranslations('agent.ccCard');
  const d = await getDates();
  const day = (value: string) => d.date(new Date(`${value}T00:00:00Z`), 'UTC');
  const keep = list && <input type="hidden" name="list" value={list} />;
  const hidden = <><input type="hidden" name="orgId" value={orgId} />{keep}</>;
  const link = view.link;

  if (!view.enabled && !link) {
    return (
      <div id="org-billing" className="min-w-0 scroll-mt-16 wrap-anywhere" data-testid="org-billing">
        <SectionCard title={t('title')}>
          <p className="text-sm text-secondary-foreground">{t('disabled')}</p>
        </SectionCard>
      </div>
    );
  }

  if (link) {
    return (
      <div id="org-billing" className="min-w-0 scroll-mt-16 wrap-anywhere" data-testid="org-billing">
        <SectionCard title={t('title')} description={t('hint')}>
          <InfoList
            items={[
              { label: t('instance'), value: link.instanceName ?? String(link.instanceId) },
              { label: t('state'), value: link.stateName },
              { label: t('licenceEnd'), value: link.licenceEndOn ? <span data-testid="org-billing-end">{day(link.licenceEndOn)}</span> : null },
              { label: t('version'), value: link.versionName },
              { label: t('server'), value: link.serverOnline === null ? null : t(link.serverOnline ? 'online' : 'offline') },
              { label: t('category'), value: link.categoryName },
              { label: t('tin'), value: link.tin },
              { label: t('salesManager'), value: link.salesManager },
              { label: t('onboardingManager'), value: link.onboardingManager },
              { label: t('responsibleManager'), value: link.responsibleManager },
              { label: link.syncError ? card('syncAttempt') : t('synced'), value: link.syncedOn ? d.dateTime(link.syncedOn) : t('never') },
            ]}
          />
          {link.syncError && (
            <p className="text-sm text-danger-foreground" role="status">
              {t('syncError')}
            </p>
          )}
          <h3 className="text-sm font-semibold">{t('licences')}</h3>
          {link.licences.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('licencesEmpty')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm" aria-label={t('licences')} data-testid="org-billing-licences">
              {link.licences.map((licence, index) => (
                <li key={`${licence.name}-${index}`} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{licence.name}</span>
                  {licence.kind && <span className="text-muted-foreground">{licence.kind}</span>}
                  {licence.quantity !== null && licence.quantity !== undefined && <span>{t('quantity', { n: licence.quantity })}</span>}
                  {licence.state && <StatusLabel tone={licence.state === 'A' ? 'green' : 'gray'}>{t(licence.state === 'A' ? 'licenceActive' : 'licenceInactive')}</StatusLabel>}
                </li>
              ))}
            </ul>
          )}
          {view.canManage && (
            <div className="flex flex-wrap gap-2">
              {view.enabled && (
                <form action={refreshBillingAction}>
                  {hidden}
                  <SubmitButton variant="secondary">{t('refresh')}</SubmitButton>
                </form>
              )}
              <form action={unlinkBillingAction}>
                {hidden}
                {/* Подтверждение с названием установки (HDT2, И22). */}
                <ConfirmSubmit
                  variant="ghost"
                  label={t('unlink')}
                  question={t('unlinkQuestion', { name: link.instanceName ?? String(link.instanceId) })}
                  confirm={t('unlink')}
                  cancel={t('cancel')}
                />
              </form>
            </div>
          )}
        </SectionCard>
      </div>
    );
  }

  const search = view.canManage && query.length >= 2 ? await runSearch(staff, query) : null;
  return (
    <div id="org-billing" className="min-w-0 scroll-mt-16 wrap-anywhere" data-testid="org-billing">
      <SectionCard title={t('title')} description={t('hint')}>
        <p className="text-sm text-secondary-foreground">{t('notLinked')}</p>
        {view.canManage && (
          <>
            <form method="get" className="flex flex-wrap items-end gap-2" role="search">
              <input type="hidden" name="tab" value="settings" />{keep}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Label htmlFor="org-billing-query">{t('searchLabel')}</Label>
                <Input id="org-billing-query" name="bq" defaultValue={query || view.orgInn || ''} minLength={2} maxLength={100} autoComplete="off" aria-describedby="org-billing-query-hint" />
                <p id="org-billing-query-hint" className="text-sm text-secondary-foreground">
                  {view.orgInn ? t('searchHintInn', { inn: view.orgInn }) : t('searchHint')}
                </p>
              </div>
              <SubmitButton variant="secondary">{t('find')}</SubmitButton>
            </form>
            {search?.error && (
              <p className="text-sm text-danger-foreground" role="status">
                {t(`errors.${search.error}`)}
              </p>
            )}
            {search && !search.error && search.items.length === 0 && <p className="text-sm text-muted-foreground">{t('notFound')}</p>}
            {search && search.items.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label={t('results')} data-testid="org-billing-results">
                {search.items.map((item) => (
                  <li key={item.instanceId} className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="font-semibold">{item.name}</span>
                    {item.tin && <span className="text-muted-foreground">{t('tinOf', { tin: item.tin })}</span>}
                    {item.stateName && <span>{item.stateName}</span>}
                    {item.licenceEndOn && <span>{t('endOf', { date: day(item.licenceEndOn) })}</span>}
                    {item.linkedOrgId ? (
                      <span className="text-muted-foreground">{t('taken')}</span>
                    ) : (
                      <form action={linkBillingAction}>
                        {hidden}
                        <input type="hidden" name="instanceId" value={item.instanceId} />
                        <SubmitButton size="small">{t('link')}</SubmitButton>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </SectionCard>
    </div>
  );
}
