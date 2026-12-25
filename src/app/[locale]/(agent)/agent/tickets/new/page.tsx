import { ArrowLeftRight, Building2, ChevronRight, ContactRound, Info, Search, X } from 'lucide-react';
import { buttonVariants } from '@/ui/components/button';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { listActiveModules } from '@/modules/hdr/api';
import { ALLOWED_FILE_EXTENSIONS, HDT_ERROR_CODES, IMPACTS, INTAKE_CHANNELS, listNewTicketAssignees, MAX_FILES_PER_MESSAGE, PRIORITIES, PRIORITY_BY_IMPACT, TICKET_TYPES, VISIBILITIES } from '@/modules/hdt/api';
import { callForNewTicket } from '@/modules/hdh/api/calls';
import { getOrganization, requireStaffActor, searchOrganizations } from '@/modules/hdu/api';
import { ticketAuthors } from './authors';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SectionTitle } from '@/ui/components/typography';
import { PageHeader } from '@/ui/components/PageHeader';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { acceptOf } from '@/ui/ticket-status';
import { StaffTicketForm, type StaffTicketLabels } from './StaffTicketForm';
import { priorityText } from '@/ui/ticket-status';

export const generateMetadata = localizedTitle('agent.newTicket.title');

// Обращение от имени клиента (FR-AG-08): после звонка сотрудник находит организацию, выбирает участника и
// заводит обращение. Клиент увидит, что его создал сотрудник. Роль product обращений не создаёт.
// Организация ищется и по имени или телефону участника (аудит удобства 06.12.2026, Р-8; план UX8, решение 7): после
// звонка известен человек, а не название. Номер участника первой и второй линии приходит маской (план C7, решение 13).

type SearchParams = { page?: string; q?: string; org?: string; error?: string; call?: string; author?: string };

export default async function NewTicketForClientPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const [t, tc, params, locale] = await Promise.all([getTranslations('agent'), getTranslations('client.tickets'), searchParams, getLocale()]);
  // После звонка (веха C6): организация из подсказки по номеру, звонок привяжется к обращению.
  const call = params.call ? await callForNewTicket(staff, params.call) : null;
  const callQuery = call ? `&call=${call.callId}` : '';
  // Поиск организации (q, даже пустой) отменяет подсказку: сотрудник выбирает организацию сам.
  const orgId = params.org ?? (params.q === undefined ? call?.orgId : null) ?? null;
  const org = orgId ? await getOrganization(staff, orgId) : null;
  const hintUser = params.call
    ? call && call.orgId === org?.orgId ? call.userId : undefined
    : org?.kind === 'client' && org.state === 'active' && typeof params.author === 'string' ? params.author : undefined;
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const requestedPage = Number(params.page);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 && requestedPage <= 10000 ? requestedPage : 1;
  // После организации участники, модули и поиск друг от друга не зависят: параллельно (аудит удобства 06.12.2026,
  // П9; решение 0319). Действующие участники для списка "От чьего имени": по 200 (проверка качества, Q20).
  const [found, authors, modules, assignees] = await Promise.all([
    !org && q ? searchOrganizations(staff, { query: q, members: true, page }) : null,
    org ? ticketAuthors(staff, org.orgId, undefined, hintUser) : { members: [], next: null },
    org ? listActiveModules(staff.actor, locale) : [],
    org ? listNewTicketAssignees(staff) : [],
  ]);
  const error = HDT_ERROR_CODES.find((code) => code === params.error);

  const organizationInfo = (item: { inn: string | null; serverName: string }) =>
    [item.inn && t('ticket.inn', { inn: item.inn }), item.serverName && `${t('newTicket.server')} · ${item.serverName}`].filter(Boolean).join(' · ');
  const changeOrg = call ? `/agent/tickets/new?call=${call.callId}&q=` : '/agent/tickets/new';
  const pageLink = (next: number) => `/agent/tickets/new?q=${encodeURIComponent(q)}&page=${next}${callQuery}`;
  const organization = org && (
    <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
      <span className="grid size-control shrink-0 place-items-center rounded-control bg-selected text-selected-foreground">
        <Building2 className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
        <h2 className="font-semibold">{org.name}</h2>
        <p className="text-caption text-muted-foreground">{organizationInfo(org)}</p>
      </div>
      <Link href={changeOrg} className={buttonVariants({ variant: 'ghost', size: 'small', className: 'ms-auto min-h-control text-link' })}>
        <ArrowLeftRight className="size-4" aria-hidden />{t('newTicket.changeOrg')}
      </Link>
    </div>
  );
  return (
    <>
      <PageHeader
        title={t('newTicket.title')}
        action={
          <ol className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {(['stepOrg', 'stepForm'] as const).map((key, index) => (
              <li key={key} aria-current={(org ? key === 'stepForm' : key === 'stepOrg') ? 'step' : undefined}
                className="flex items-center gap-1.5 aria-[current=step]:font-semibold aria-[current=step]:text-link">
                {index > 0 && <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
                <span className="grid size-6 place-items-center rounded-chip bg-card shadow-hairline">{index + 1}</span>
                {t(`newTicket.${key}`)}
              </li>
            ))}
          </ol>
        }
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: '/agent/queues' }, { label: t('newTicket.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex min-w-0 max-w-7xl flex-col gap-3">
        {call && <Alert tone="info">{t('calls.newTicketNote')}</Alert>}
        {/* Итог действия получает фокус (HDT2, И18): программа экранного доступа читает его после перехода. */}
        {error && (
          <FocusNotice>
            <Alert tone="danger">{t.has(`newTicket.errors.${error}`) ? t(`newTicket.errors.${error}`) : t('newTicket.errors.invalid_input')}</Alert>
          </FocusNotice>
        )}
        {!org ? (
          <Card className="max-w-4xl">
            <CardContent className="flex flex-col gap-4 p-4 tablet:p-6">
              <div className="flex items-center gap-3">
                <span className="grid size-control shrink-0 place-items-center rounded-control bg-selected text-selected-foreground">
                  <ContactRound className="size-5" aria-hidden />
                </span>
                <SectionTitle>{t('newTicket.lookup')}</SectionTitle>
              </div>
              <form role="search" className="flex flex-col gap-2">
                {call && <input type="hidden" name="call" value={call.callId} />}
                <Label htmlFor="org-search">{t('newTicket.orgSearch')}</Label>
                <div className="flex flex-col gap-2 tablet:flex-row">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input id="org-search" name="q" type="search" defaultValue={q} maxLength={100} required
                      aria-describedby="org-search-hint" className="ps-10" placeholder={t('newTicket.orgSearchHint')} />
                  </div>
                  <SubmitButton className="h-field">{t('newTicket.find')}</SubmitButton>
                </div>
                <p id="org-search-hint" className="text-caption text-muted-foreground">
                  <span className="tablet:hidden">{t('newTicket.orgSearchHint')}. </span>{t('newTicket.searchHint')}
                </p>
              </form>
              {found && (
                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{t('newTicket.orgResults')}</h3>
                    <Link href={changeOrg} className={buttonVariants({ variant: 'ghost', size: 'small', className: 'text-link' })}>
                      <X className="size-4" aria-hidden />{t('newTicket.clear')}
                    </Link>
                  </div>
                  {!found.items.length ? (
                    <p role="status" className="rounded-control bg-card-soft p-3 text-sm">
                      {found.searchTooShort ? t('newTicket.short') : `${t('newTicket.notFound')} ${t('newTicket.refine')}`}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2" aria-label={t('newTicket.orgResults')}>
                      {found.items.map((item) => (
                        <li key={item.orgId}>
                          <Link href={`/agent/tickets/new?org=${item.orgId}${callQuery}`} prefetch={false}
                            className="group flex items-center gap-3 rounded-control border border-border px-3 py-3 outline-none motion-safe:transition-colors hover:border-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                            <Building2 className="size-5 shrink-0 text-link" aria-hidden />
                            <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                              <strong className="font-semibold">{item.name}</strong>
                              <span className="text-caption text-muted-foreground">{organizationInfo(item)}</span>
                            </span>
                            <span className="hidden text-sm font-medium text-link tablet:inline">{t('newTicket.pickOrg')}</span>
                            <ChevronRight className="size-4 shrink-0 text-link" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(page > 1 || found.hasMore) && (
                    <div className="flex flex-wrap justify-between gap-2">
                      {page > 1 && <Link className={buttonVariants({ variant: 'secondary' })} href={pageLink(page - 1)}>{t('newTicket.prev')}</Link>}
                      {found.hasMore && page < 10000 && <Link className={buttonVariants({ variant: 'secondary', className: 'ms-auto' })} href={pageLink(page + 1)}>{t('newTicket.next')}</Link>}
                    </div>
                  )}
                </div>
              )}
              <p className="flex items-start gap-2 text-sm text-secondary-foreground">
                <Info className="size-4 shrink-0 text-link" aria-hidden />{t('newTicket.intro')}
              </p>
            </CardContent>
          </Card>
        ) : authors.members.length === 0 ? (
          <Card className="p-4">
            {organization}
            <EmptyState size="compact" text={t('newTicket.noMembers')} />
          </Card>
        ) : (
          <StaffTicketForm
            organization={organization}
            priorityByImpact={PRIORITY_BY_IMPACT}
            assignees={assignees.map((person) => ({ value: person.userId, label: person.name }))}
            userId={staff.actor.userId}
            key={org.orgId + (hintUser ?? '')}
            orgId={org.orgId}
            {...(call ? { callId: call.callId } : {})}
            {...(hintUser ? { defaultAuthor: hintUser } : {})}
            members={authors.members}
            next={authors.next}
            intakeChannels={INTAKE_CHANNELS.map((value) => ({ value, label: t(`newTicket.intakeChannels.${value}`) }))}
            types={TICKET_TYPES.map((value) => ({ value, label: t(`ticket.types.${value}`) }))}
            impacts={IMPACTS.map((value) => ({ value, label: tc(`impacts.${value}`) }))}
            priorities={PRIORITIES.map((value) => ({ value, label: priorityText(value) }))}
            modules={modules.map((m) => ({ value: m.moduleId, label: m.name }))}
            visibilities={VISIBILITIES.map((value) => ({ value, label: t(`newTicket.${value}`) }))}
            locales={LOCALES.map((value) => ({ value, label: t(`newTicket.locales.${value}`) }))}
            defaultLocale={locale}
            accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
            maxFiles={MAX_FILES_PER_MESSAGE}
            labels={{
              workspace: t.raw('newTicket.workspace') as StaffTicketLabels['workspace'],
              author: t('newTicket.author'),
              authorSearch: t('newTicket.authorSearch'),
              authorChoose: t('newTicket.authorChoose'),
              authorRequired: t('newTicket.authorRequired'),
              authorFound: t.raw('newTicket.authorFound') as string,
              required: t('newTicket.required'),
              more: t('newTicket.more'),
              intake: t('newTicket.intake'),
              intakeChoose: t('newTicket.intakeChoose'),
              intakeHint: t('newTicket.intakeHint'),
              type: t('newTicket.type'),
              impact: t('newTicket.impact'),
              priority: t('newTicket.priority'),
              priorityByImpact: t('newTicket.priorityByImpact'),
              title: t('newTicket.subject'),
              titleHint: t('newTicket.subjectHint'),
              description: t('newTicket.description'),
              module: t('newTicket.module'),
              moduleNone: t('newTicket.moduleNone'),
              visibility: t('newTicket.visibility'),
              locale: t('newTicket.locale'),
              submit: t('newTicket.submit'),
              sending: tc('new.sending'),
              busy: tc('files.busy'),
              files: {
                add: tc('files.add'),
                hint: tc('files.hint'),
                remove: tc.raw('files.remove') as string,
                uploading: tc.raw('files.uploading') as string,
                ready: tc('files.ready'),
                failed: tc('files.failed'),
                errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, tc(`errors.${code}`)])),
              },
            }}
          />
        )}
      </div>
    </>
  );
}
