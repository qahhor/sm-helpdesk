import { Download, LockKeyhole, Clock3 } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { AUDIT_EXPORT_MAX_ROWS, isHdcError } from '@/modules/hdc/api';
import { ideaNumbersForStaff } from '@/modules/hdi/api/idea-numbers';
import { articleNumbersForStaff } from '@/modules/hdk/api/article-numbers';
import { problemNumbersForStaff } from '@/modules/hdp/api/problem-numbers';
import { ticketNumbersForStaff } from '@/modules/hdt/api/ticket-numbers';
import { auditFilterNames, listAuditNamed, listStaff, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../sections';
import { firstParam } from '@/lib/search-params';
import { AuditRecords } from './AuditRecords';
import { AuditToolbar } from './AuditToolbar';
import { auditInput, auditPeriodError, linksFor, readAuditFilters } from './query';
import { auditObjectRefs } from './refs';
import { EmptyState } from '@/ui/components/EmptyState';

export const generateMetadata = localizedTitle('agent.settings.audit.title');

const EXPORT_ERRORS = ['stale_session', 'rate_limited', 'invalid_input'] as const;

// Журнал аудита (FR-ADM-07): только admin, от новых к старым, по 50 строк. Кнопок изменения и удаления нет:
// прав на них нет ни у одной роли приложения. Фильтры выдачи и CSV строятся из одного набора параметров.
export default async function AuditPage({ searchParams }: PageProps<'/[locale]/agent/settings/audit'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('agent');
  const ta = await getTranslations('agent.settings.audit');
  const filters = readAuditFilters(query);
  const cursor = firstParam(query.cursor);
  const before = firstParam(query.before);
  const exportError = EXPORT_ERRORS.find((code) => code === firstParam(query.exportError));
  // "С" позже "По": сообщение у полей, журнал не читается (план HDC1, шаг 6; И3).
  const periodError = auditPeriodError(filters);
  let page: Awaited<ReturnType<typeof listAuditNamed>> | null = null;
  if (!periodError)
    try {
      page = await listAuditNamed(staff, { ...(await auditInput(staff.actor, filters)), cursor, before });
    } catch (error) {
      if (!isHdcError(error) || error.code !== 'invalid_input') throw error;
    }
  // Номера обращений, решений, идей и проблем вместо идентификаторов (UX7, А4): один запрос на вид объекта под RLS.
  const refs = page
    ? await auditObjectRefs(page.items, {
        ticket: (ids) => ticketNumbersForStaff(staff, ids),
        article: (ids) => articleNumbersForStaff(staff, ids),
        idea: (ids) => ideaNumbersForStaff(staff, ids),
        problem: (ids) => problemNumbersForStaff(staff, ids),
      })
    : new Map<string, string>();
  const hrefWith = linksFor(filters);
  // Имя автора и организации отбора отдельным запросом: на странице может не быть их строк (план HDC1, шаг 6; И5).
  const filterNames = filters.actor || filters.org ? await auditFilterNames(staff, { actorId: filters.actor || undefined, orgId: filters.org || undefined }) : null;
  const actorFilterName = filters.actor ? (filterNames?.actorName ?? filters.actor) : null;
  const orgFilterName = filters.org ? (filterNames?.orgName ?? filters.org) : null;

  return (
    <>
      <PageHeader
        title={ta('title')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: ta('title') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('audit')}>
        <AuditToolbar filters={filters} staff={await listStaff(staff)} actorName={actorFilterName} orgName={orgFilterName} />
        {exportError && (
          <Alert tone="danger">
            {ta(`exportErrors.${exportError}`)}
            {exportError === 'stale_session' && (
              <>
                {' '}
                <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + hrefWith({}))}`} className="font-semibold underline">
                  {ta('reauth')}
                </a>
              </>
            )}
          </Alert>
        )}

        {page && <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="text-base font-semibold">{ta('ui.summary')}</h2>
            <span className="text-caption text-secondary-foreground">{ta('ui.perPage', { count: page.items.length })}</span>
            <span className="inline-flex items-center gap-1 text-caption text-secondary-foreground">
              <Clock3 className="size-4" aria-hidden />{ta('ui.when')}
            </span>
            <span className="inline-flex items-center gap-1 text-caption text-secondary-foreground">
              <LockKeyhole className="size-4" aria-hidden />{ta('ui.readonly')}
            </span>
          </div>
          {page.items.length > 0 && <a href={hrefWith({}, '/' + locale + '/agent/settings/audit/export')}
            className={buttonVariants({ variant: 'secondary', size: 'small' })} aria-describedby="audit-export-hint">
            <Download aria-hidden className="size-4" />{ta('export')}
          </a>}
        </div>}

        {periodError ? null : !page ? (
          <Alert tone="danger">{ta('invalid')}</Alert>
        ) : page.items.length === 0 ? (
          // Пустой результат с действием (план HDC1, шаг 6; И4): сброс отборов и подсказка о скрытых просмотрах.
          <Card>
            <EmptyState
              kind="no-results"
              heading="h2"
              title={ta('emptyTitle')}
              text={filters.reads || !!filters.action ? ta('empty') : ta('emptyReadsHidden')}
              reset={{ href: '/agent/settings/audit', label: ta('reset') }}
            />
            {!filters.reads && !filters.action && <p className="pb-4 text-center text-sm">
              <Link href={hrefWith({ reads: 'show' })} className="font-medium text-link hover:underline">{ta('ui.include')}</Link>
            </p>}
          </Card>
        ) : (
          <AuditRecords items={page.items} refs={refs} locale={locale} href={hrefWith} />
        )}

        {page && (page.prevCursor || page.nextCursor) && (
          <nav aria-label={ta('title')} className="flex flex-wrap gap-2">
            {page.prevCursor && (
              <>
                <Link href={hrefWith({})} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                  {ta('first')}
                </Link>
                {/* "Назад" курсором в обратную сторону (UX7, А7). */}
                <Link href={hrefWith({ before: page.prevCursor })} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                  {ta('prev')}
                </Link>
              </>
            )}
            {page.nextCursor && (
              <Link href={hrefWith({ cursor: page.nextCursor })} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                {ta('next')}
              </Link>
            )}
          </nav>
        )}
        {!!page?.items.length && <p className="text-caption text-secondary-foreground" id="audit-export-hint">
          {ta('ui.exportHint', { count: AUDIT_EXPORT_MAX_ROWS })}
        </p>}
      </SettingsLayout>
    </>
  );
}
