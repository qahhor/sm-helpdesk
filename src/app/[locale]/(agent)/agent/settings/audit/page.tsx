import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { AUDIT_EXPORT_MAX_ROWS, AUDIT_OBJECT_TYPES, auditActionGroups, isHdcError } from '@/modules/hdc/api';
import { ideaNumbersForStaff } from '@/modules/hdi/api/idea-numbers';
import { articleNumbersForStaff } from '@/modules/hdk/api/article-numbers';
import { problemNumbersForStaff } from '@/modules/hdp/api/problem-numbers';
import { ticketNumbersForStaff } from '@/modules/hdt/api/ticket-numbers';
import { auditFilterNames, listAuditNamed, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../sections';
import { firstParam } from '@/lib/search-params';
import { diffLines } from './diff';
import { auditInput, auditPeriodError, objectHistoryFrom, readAuditFilters } from './query';
import { auditObjectRefs, refKey } from './refs';
import { Select } from '@/ui/components/select';
import { EmptyState } from '@/ui/components/EmptyState';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, TableFrame, Td, THead, Th, Tr } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.settings.audit.title');

const OBJECT_TYPES = AUDIT_OBJECT_TYPES;
const EXPORT_ERRORS = ['stale_session', 'rate_limited', 'invalid_input'] as const;

// Журнал аудита (FR-ADM-07): только admin, от новых к старым, по 50 строк. Кнопок изменения и удаления нет:
// прав на них нет ни у одной роли приложения. Отбор по автору и организации ставится ссылкой из строки.
export default async function AuditPage({ searchParams }: PageProps<'/[locale]/agent/settings/audit'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('agent');
  const ta = await getTranslations('agent.settings.audit');
  // Поля и коды значений словами интерфейса; неизвестное как есть (проверка main, Q14).
  const word = (raw: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(raw) && ta.has(`words.${raw}`) ? ta(`words.${raw}`) : raw);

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
  const groups = auditActionGroups();
  /** Адрес журнала с текущими фильтрами и изменениями. */
  const hrefWith = (changes: Record<string, string | undefined>, path = '/agent/settings/audit') => {
    const params = new URLSearchParams();
    const current = { ...filters, reads: filters.reads ? 'show' : '' };
    for (const [key, value] of Object.entries({ ...current, ...changes })) if (value) params.set(key, value);
    return `${path}?${params}`;
  };
  /** Ячейка объекта: ссылка ведёт ко всем записям объекта; с номером строка читается как "Обращение SUP-1234" (UX7, А4). */
  const objectCell = (row: { objectType: string; objectId: string | null }) => {
    const typeLabel = (OBJECT_TYPES as readonly string[]).includes(row.objectType) ? ta(`objectTypes.${row.objectType}`) : row.objectType;
    if (!row.objectId) return typeLabel;
    // История объекта за весь срок хранения, а не за неделю по умолчанию (план HDC1, шаг 4; И2).
    const history = hrefWith({ object: row.objectId, type: undefined, group: undefined, action: undefined, reads: 'show', from: objectHistoryFrom(), to: undefined });
    const ref = refs.get(refKey(row.objectType, row.objectId));
    if (ref)
      return (
        <Link href={history} className="text-link underline-offset-2 hover:underline" title={ta('objectHistory')}>
          {ta('objectWithNumber', { type: typeLabel, number: ref })}
        </Link>
      );
    return (
      <>
        {typeLabel}
        <Link href={history} className="block text-xs text-link underline-offset-2 hover:underline" title={ta('objectHistory')}>
          {row.objectId}
        </Link>
      </>
    );
  };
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
        <p className="text-secondary-foreground">{ta('intro')}</p>
        <form method="get" className="grid grid-cols-1 items-end gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
          {filters.actor && <input type="hidden" name="actor" value={filters.actor} />}
          {filters.org && <input type="hidden" name="org" value={filters.org} />}
          <div className="flex flex-col gap-1">
            <Label htmlFor="audit-from">{ta('from')}</Label>
            <Input id="audit-from" type="date" name="from" defaultValue={filters.from} aria-invalid={periodError ? true : undefined} aria-describedby={periodError ? 'audit-period-error' : undefined} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="audit-to">{ta('to')}</Label>
            <Input id="audit-to" type="date" name="to" defaultValue={filters.to} aria-invalid={periodError ? true : undefined} aria-describedby={periodError ? 'audit-period-error' : undefined} />
          </div>
          {periodError && (
            <p id="audit-period-error" role="alert" className="text-sm text-destructive tablet:col-span-2 desktop:col-span-4">
              {ta('periodError')}
            </p>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="audit-group">{ta('group')}</Label>
            {/* История раздела: отбор по группе действий, ссылка "История изменений" из раздела настроек (UX7, Н6). */}
            <Select id="audit-group" name="group" defaultValue={filters.group}>
              <option value="">{ta('allGroups')}</option>
              {groups.map((group) => (
                <option key={group.key} value={group.key}>
                  {ta(`actionGroups.${group.key}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="audit-action">{ta('action')}</Label>
            <Select id="audit-action" name="action" defaultValue={filters.action}>
              <option value="">{ta('allActions')}</option>
              {/* Действия по разделам вместо списка из сотен пунктов (аудит 06.12.2026, А2). */}
              {groups.map((group) => (
                <optgroup key={group.key} label={ta(`actionGroups.${group.key}`)}>
                  {group.actions.map((action) => (
                    <option key={action} value={action}>
                      {ta(`actions.${action}`)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="audit-type">{ta('objectType')}</Label>
            <Select id="audit-type" name="type" defaultValue={filters.type}>
              <option value="">{ta('allTypes')}</option>
              {OBJECT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {ta(`objectTypes.${type}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1 tablet:col-span-2">
            <Label htmlFor="audit-object">{ta('object')}</Label>
            <Input id="audit-object" name="object" defaultValue={filters.object} maxLength={200} aria-describedby="audit-object-hint" />
            <p id="audit-object-hint" className="text-sm text-secondary-foreground">
              {ta('objectHint')}
            </p>
          </div>
          <label className="inline-flex min-h-control items-center gap-3 tablet:col-span-2">
            <Checkbox name="reads" value="show" defaultChecked={filters.reads} />
            {ta('showReads')}
          </label>
          <div className="flex flex-wrap gap-2 tablet:col-span-2 desktop:col-span-4">
            <SubmitButton>{ta('show')}</SubmitButton>
            <Link href="/agent/settings/audit" className={buttonVariants({ variant: 'secondary' })}>
              {ta('reset')}
            </Link>
            {/* Выгрузка по тем же отборам (аудит 06.12.2026, А6): обычная ссылка без download, чтобы отказ (свежий вход, предел) вернул на эту страницу с ошибкой, а файл отдал заголовок attachment. */}
            <a href={hrefWith({ cursor: undefined }, `/${locale}/agent/settings/audit/export`)} className={buttonVariants({ variant: 'secondary' })}>
              {ta('export')}
            </a>
          </div>
          <p className="text-sm text-secondary-foreground tablet:col-span-2 desktop:col-span-4">{ta('exportHint', { count: AUDIT_EXPORT_MAX_ROWS })}</p>
        </form>
        {exportError && (
          <Alert tone="danger">
            {ta(`exportErrors.${exportError}`)}
            {exportError === 'stale_session' && (
              <>
                {' '}
                <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/audit`)}`} className="font-semibold underline">
                  {ta('reauth')}
                </a>
              </>
            )}
          </Alert>
        )}

        {(actorFilterName || orgFilterName) && (
          <div className="flex flex-wrap gap-3 text-sm">
            {actorFilterName && (
              <span>
                {ta('filteredBy', { name: actorFilterName })}{' '}
                <Link href={hrefWith({ actor: undefined })} className="font-medium text-link underline-offset-2 hover:underline">
                  {ta('clear')}
                </Link>
              </span>
            )}
            {orgFilterName && (
              <span>
                {ta('filteredBy', { name: orgFilterName })}{' '}
                <Link href={hrefWith({ org: undefined })} className="font-medium text-link underline-offset-2 hover:underline">
                  {ta('clear')}
                </Link>
              </span>
            )}
          </div>
        )}

        {periodError ? null : !page ? (
          <Alert tone="danger">{ta('invalid')}</Alert>
        ) : page.items.length === 0 ? (
          // Пустой результат с действием (план HDC1, шаг 6; И4): сброс отборов и подсказка о скрытых просмотрах.
          <Card>
            <EmptyState
              kind="no-results"
              heading="h2"
              title={ta('emptyTitle')}
              text={filters.reads ? ta('empty') : ta('emptyReadsHidden')}
              reset={{ href: '/agent/settings/audit', label: ta('reset') }}
            />
          </Card>
        ) : (
          <TableFrame label={ta('tableLabel')}>
            <Table>
              <THead>
                <tr>
                  <Th>{ta('columns.time')}</Th>
                  <Th>{ta('columns.actor')}</Th>
                  <Th>{ta('columns.action')}</Th>
                  <Th>{ta('columns.object')}</Th>
                  <Th>{ta('columns.org')}</Th>
                  <Th>{ta('columns.changes')}</Th>
                  <Th>{ta('columns.ip')}</Th>
                </tr>
              </THead>
              <tbody>
                {page.items.map((row) => (
                  <Tr key={row.auditId}>
                    <Td className="whitespace-nowrap align-top">{formatDateTime(row.createdOn, locale)}</Td>
                    <Td className="align-top">
                      {row.actorId ? (
                        <Link href={hrefWith({ actor: row.actorId, cursor: undefined })} className="text-link underline-offset-2 hover:underline">
                          {row.actorName ?? row.actorId}
                        </Link>
                      ) : (
                        ta(`actorTypes.${row.actorType === 'agent' ? 'agent' : 'system'}`)
                      )}
                      {row.actorId && <span className="block text-xs text-secondary-foreground">{ta(`actorTypes.${row.actorType === 'client' ? 'client' : 'staff'}`)}</span>}
                    </Td>
                    <Td className="align-top">
                      {ta(`actions.${row.action}`)}
                      <span className="block text-xs text-secondary-foreground">{row.action}</span>
                    </Td>
                    <Td className="wrap-anywhere align-top">
                      {objectCell(row)}
                    </Td>
                    <Td className="align-top">
                      {row.orgId ? (
                        <Link href={hrefWith({ org: row.orgId, cursor: undefined })} className="text-link underline-offset-2 hover:underline">
                          {row.orgName ?? row.orgId}
                        </Link>
                      ) : (
                        ta('none')
                      )}
                    </Td>
                    <Td className="wrap-anywhere align-top">
                      {diffLines(row.diff, word, ta('none')).map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </Td>
                    <Td className="whitespace-nowrap align-top">{row.ip ?? ta('none')}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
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
      </SettingsLayout>
    </>
  );
}
