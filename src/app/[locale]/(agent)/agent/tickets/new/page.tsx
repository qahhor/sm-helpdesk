import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { listActiveModules } from '@/modules/hdr/api';
import { ALLOWED_FILE_EXTENSIONS, HDT_ERROR_CODES, IMPACTS, INTAKE_CHANNELS, MAX_FILES_PER_MESSAGE, PRIORITIES, TICKET_TYPES, VISIBILITIES } from '@/modules/hdt/api';
import { callForNewTicket } from '@/modules/hdh/api/calls';
import { getOrganization, pageMembersForStaff, requireStaffActor, searchOrganizations } from '@/modules/hdu/api';
import { memberPhones } from '@/modules/hdu/api/phones';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { acceptOf } from '@/ui/ticket-status';
import { StaffTicketForm } from './StaffTicketForm';
import { priorityText } from '@/ui/ticket-status';

export const generateMetadata = localizedTitle('agent.newTicket.title');

// Обращение от имени клиента (FR-AG-08): после звонка сотрудник находит организацию, выбирает участника и
// заводит обращение. Клиент увидит, что его создал сотрудник. Роль product обращений не создаёт.
// Организация ищется и по имени или телефону участника (аудит удобства 06.12.2026, Р-8; план UX8, решение 7): после
// звонка известен человек, а не название. Номер участника первой и второй линии приходит маской (план C7, решение 13).

type Search = { q?: string; org?: string; error?: string; call?: string };

export default async function NewTicketForClientPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const [t, tc, params, locale] = await Promise.all([getTranslations('agent'), getTranslations('client.tickets'), searchParams, getLocale()]);
  // После звонка (веха C6): организация из подсказки по номеру, звонок привяжется к обращению.
  const call = params.call ? await callForNewTicket(staff, params.call) : null;
  const callQuery = call ? `&call=${call.callId}` : '';
  // Поиск организации (q, даже пустой) отменяет подсказку: сотрудник выбирает организацию сам.
  const orgId = params.org ?? (params.q === undefined ? call?.orgId : null) ?? null;
  const org = orgId ? await getOrganization(staff, orgId) : null;
  const hintUser = call && call.orgId === org?.orgId ? call.userId : undefined;
  const q = params.q?.trim().slice(0, 100) ?? '';
  // После организации участники, модули и поиск друг от друга не зависят: параллельно (аудит удобства 06.12.2026,
  // П9; решение 0319). Действующие участники для списка "От чьего имени": не больше 200 (проверка качества, Q20).
  const [found, members, modules] = await Promise.all([
    !org && q ? searchOrganizations(staff, { query: q, members: true }) : null,
    org
      ? pageMembersForStaff(staff, org.orgId, { state: 'active', limit: 200 }).then(async ({ members: list }) => {
          const phones = await memberPhones(staff, list.map((m) => m.userId));
          return list.map((m) => ({ value: m.userId, name: m.name, email: m.email, phone: phones.get(m.userId) || null }));
        })
      : [],
    org ? listActiveModules(staff.actor, locale) : [],
  ]);
  const error = HDT_ERROR_CODES.find((code) => code === params.error);

  return (
    <>
      <PageHeader
        title={t('newTicket.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: '/agent/queues' }, { label: t('newTicket.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex max-w-3xl flex-col gap-4">
        {call && <Alert tone="info">{t('calls.newTicketNote')}</Alert>}
        {/* Итог действия получает фокус (HDT2, И18): программа экранного доступа читает его после перехода. */}
        {error && (
          <FocusNotice>
            <Alert tone="danger">{t.has(`newTicket.errors.${error}`) ? t(`newTicket.errors.${error}`) : t('newTicket.errors.invalid_input')}</Alert>
          </FocusNotice>
        )}
        {!org ? (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <p className="text-secondary-foreground">{t('newTicket.intro')}</p>
              <form role="search" className="flex flex-col gap-1">
                {call && <input type="hidden" name="call" value={call.callId} />}
                <Label htmlFor="org-search">{t('newTicket.orgSearch')}</Label>
                <div className="flex flex-wrap gap-2">
                  <Input id="org-search" name="q" type="search" defaultValue={q} maxLength={100} aria-describedby="org-search-hint" className="flex-1" />
                  <SubmitButton>{t('newTicket.find')}</SubmitButton>
                </div>
                <p id="org-search-hint" className="text-xs text-muted-foreground">
                  {t('newTicket.orgSearchHint')}
                </p>
              </form>
              {found && found.items.length === 0 && <p className="text-sm text-muted-foreground">{t(found.searchTooShort ? 'orgs.searchTooShort' : 'newTicket.notFound')}</p>}
              {found && found.items.length > 0 && (
                <ul className="flex flex-col gap-1" aria-label={t('newTicket.orgResults')}>
                  {found.items.map((item) => (
                    <li key={item.orgId}>
                      <Link href={`/agent/tickets/new?org=${item.orgId}${callQuery}`} className="text-link underline-offset-2 hover:underline">
                        {item.name}
                      </Link>
                      {item.inn && <span className="text-sm text-muted-foreground"> · {t('ticket.inn', { inn: item.inn })}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{org.name}</span>
                <Link href={call ? `/agent/tickets/new?call=${call.callId}&q=` : '/agent/tickets/new'} className="text-sm text-link underline-offset-2 hover:underline">
                  {t('newTicket.changeOrg')}
                </Link>
              </p>
              {members.length === 0 ? (
                <EmptyState size="compact" text={t('newTicket.noMembers')} />
              ) : (
                <StaffTicketForm
                  userId={staff.actor.userId}
                  key={org.orgId}
                  orgId={org.orgId}
                  {...(call ? { callId: call.callId } : {})}
                  {...(hintUser ? { defaultAuthor: hintUser } : {})}
                  members={members}
                  intakeChannels={INTAKE_CHANNELS.map((value) => ({ value, label: t(`newTicket.intakeChannels.${value}`) }))}
                  types={TICKET_TYPES.map((value) => ({ value, label: t(`ticket.types.${value}`) }))}
                  impacts={IMPACTS.map((value) => ({ value, label: tc(`impacts.${value}`) }))}
                  priorities={PRIORITIES.map((value) => ({ value, label: priorityText(value) }))}
                  modules={modules.map((m) => ({ value: m.moduleId, label: m.name }))}
                  visibilities={VISIBILITIES.map((value) => ({ value, label: tc(`visibilities.${value}`) }))}
                  locales={LOCALES.map((value) => ({ value, label: t(`newTicket.locales.${value}`) }))}
                  defaultLocale={locale}
                  accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
                  maxFiles={MAX_FILES_PER_MESSAGE}
                  labels={{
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
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
