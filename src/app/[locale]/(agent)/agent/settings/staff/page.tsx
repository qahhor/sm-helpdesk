import { ArrowRight, KeyRound, ShieldCheck, UserPlus, X } from 'lucide-react';
import { directory, directoryFields, directoryParams, staffHref } from './directory';
import { DirectoryToolbar } from './DirectoryToolbar';
import { RoleFields } from './RoleFields';
import { FactorState, FilterInputs, StaffBadge, StaffRecords } from './StaffRecords';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { HUMAN_STAFF_ROLES, listStaff, listStaffInvitations, requireStaffActor, ROLE_MATRIX, type RoleAccess, type StaffRow, staffSecondFactorPolicy } from '@/modules/hdu/api';
import { CollapsibleSection } from '@/ui/components/CollapsibleSection';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { Td } from '@/ui/components/DataTable';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../sections';
import { changeStaffRoleAction, resetStaffAction, revokeInvitationAction, revokeStaffSessionsAction, setMaxLiveChatsAction, setStaffAwayAction, setStaffSecondFactorAction, setStaffStateAction } from './actions';
import { getDates } from '@/i18n/dates';
import { listStaffAway, staffAwayBounds } from '@/modules/hdu/api/staff-away';
import { listStaffSessions } from '@/modules/hdu/api/staff-sessions';
import { SessionsList } from '@/ui/components/SessionsList';
import { sessionItems } from '../../../../sessions-view';
import { StaffAwayForm } from '@/ui/components/StaffAwayForm';
import { listAvailability, MAX_LIVE_CHATS_DEFAULT, MAX_LIVE_CHATS_LIMIT } from '@/modules/hdt/api/availability';
import { countStaffTickets } from '@/modules/hdt/api/staff-release';
import { InviteStaffForm } from './InviteStaffForm';
import { STAFF_PAGE_ERRORS } from './errors';
import { firstParam } from '@/lib/search-params';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';

const head = 'px-3 py-2 text-start text-sm font-semibold text-secondary-foreground';
const DONE = new Set(['invited', 'roleChanged', 'blocked', 'unblocked', 'reset', 'maxChats', 'invitationRevoked', 'invitationResent', 'secondFactorOn', 'secondFactorOff', 'awaySaved', 'awayCleared', 'sessionEnded', 'sessionsEnded']);
/** Значение ячейки таблицы прав: текстом и цветом (решение 0318). */
const ACCESS_TONE: Record<RoleAccess, 'green' | 'blue' | 'orange' | 'gray'> = { yes: 'green', read: 'blue', partial: 'orange', no: 'gray' };
// Почта не подключена: свой итог, а не "письмо отправляется" плюс "письмо не ушло" (план HDU1, часть В).
const NO_MAIL: Record<string, string> = {
  invitedNoMail: 'hub staff:create --email <email> --name <name> --role <role>',
  resetNoMail: 'hub staff:reset --email <email>',
  invitationResentNoMail: 'hub staff:create --email <email> --name <name> --role <role>',
};

// Сотрудники (FR-ADM-03): список, приглашения, роль, блокировка и сброс доступа.
// Строка открывает карточку сотрудника над таблицей (параметр user): роль, блокировка, сброс доступа.
// Опасные действия (блокировка, сброс, смена роли) идут через подтверждение: параметр confirm.
export default async function StaffSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/staff'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('agent');
  const ts = await getTranslations('agent.settings.staff');
  const nav = await settingsNav('staff');
  const reset = (await getTranslations('common.list'))('resetFilters');
  const [rows, invitations, { required: secondFactorRequired, enforced: secondFactorEnforced }, away] = await Promise.all([
    listStaff(staff), listStaffInvitations(staff), staffSecondFactorPolicy(), listStaffAway(staff),
  ]);
  /** День отметки "Не назначать до" текстом (HDW1, Ж): дата без времени, поэтому пояс UTC. */
  const awayDay = (day: string) => formatDate(new Date(`${day}T00:00:00Z`), locale, 'UTC');

  const error = firstParam(query.error);
  const done = firstParam(query.done);
  const inviting = firstParam(query.invite) === '1';
  const selected = inviting ? undefined : rows.find((row) => row.userId === firstParam(query.user) && !row.isSelf);
  // Отзыв приглашения идёт через подтверждение (аудит 06.12.2026, Н5): параметр revoke с номером приглашения.
  const revoking = inviting || selected ? null : invitations.find((invitation) => invitation.invitationId === firstParam(query.revoke)) ?? null;
  const confirm = ['block', 'role', 'reset'].find((value) => firstParam(query.confirm) === value);
  // Подтверждение переключения второго фактора: параметр secondFactor с новым положением, отличным от текущего.
  const wantedSecondFactor = inviting || selected || revoking ? undefined : firstParam(query.secondFactor);
  const confirmSecondFactor = !secondFactorEnforced && ((wantedSecondFactor === 'on' && !secondFactorRequired) || (wantedSecondFactor === 'off' && secondFactorRequired)) ? wantedSecondFactor : null;
  // Новая роль на подтверждении: только из перечня ролей и отличная от текущей.
  const wantedRole = firstParam(query.role);
  const confirmRole = HUMAN_STAFF_ROLES.find((role) => role === wantedRole && role !== selected?.role) ?? null;
  const roles = Object.fromEntries(HUMAN_STAFF_ROLES.map((role) => [role, ts(`roles.${role}`)]));
  const filters = directoryParams(query, HUMAN_STAFF_ROLES);
  const context = new URLSearchParams(directoryFields(filters)).toString();
  const { counts, people, invites } = directory(rows, invitations, away, filters, roles, ts('lead'));
  const listHref = staffHref(filters);
  // Сколько открытых обращений останется без исполнителя после блокировки или смены роли (HDT2, Б22).
  const losing =
    selected && (confirm === 'block' || (confirm === 'role' && confirmRole))
      ? await countStaffTickets(staff, { userId: selected.userId, ...(confirm === 'role' ? { role: confirmRole } : {}) })
      : 0;
  const editing = selected && (!confirm || (confirm === 'role' && !confirmRole));
  const availability = editing && selected && selected.role !== 'product' ? await listAvailability(staff) : [];
  const sessions = editing && selected ? await listStaffSessions(staff, selected.userId) : null;
  const sessionView = sessions && sessions.items.length > 0 ? await sessionItems(sessions, await getDates()) : null;
  const roleLabels = {
    role: ts('role'), isLead: ts('isLead'), preview: ts('directory.preview'),
    admin: ts('confirmRoleAdmin'), leadHint: ts('directory.leadHint'),
  };
  const options = inviting || editing ? HUMAN_STAFF_ROLES.map((role) => ({
    value: role,
    title: ts(`roles.${role}`),
    rights: ROLE_MATRIX.map((row) => ({
      key: row.key, title: ts(`matrix.rows.${row.key}`), access: row.access[role],
      label: ts(`matrix.access.${row.access[role]}`), leadLabel: ts('matrix.access.yes'),
      note: row.access[role] === 'partial' && row.note ? ts(`matrix.notes.${row.note}`) : undefined,
    })),
  })) : [];
  const nextLead = firstParam(query.lead) === '1';
  const currentRole = HUMAN_STAFF_ROLES.find((role) => role === selected?.role);
  const changes = confirm === 'role' && currentRole && confirmRole ? ROLE_MATRIX.flatMap((row) => {
    const from = selected?.isLead && row.note === 'leads' ? 'yes' : row.access[currentRole];
    const to = nextLead && row.note === 'leads' ? 'yes' : row.access[confirmRole];
    return from === to ? [] : [{ key: row.key, from, to }];
  }) : [];
  const here = `/${locale}/agent/settings/staff`;
  const cancel = (
    <Link href={listHref} className={buttonVariants({ variant: 'secondary' })}>
      {ts('cancel')}
    </Link>
  );
  /** Кнопка, которая открывает карточку или подтверждение: обычный переход с параметрами в адресе. */
  const openWith = (row: StaffRow, params: Record<string, string>, label: string) => (
    <form method="get">
      <FilterInputs filters={filters} />
      <input type="hidden" name="user" value={row.userId} />
      {Object.entries(params).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant={params.confirm === 'block' ? 'danger' : 'secondary'} size="small">
        {label}
      </SubmitButton>
    </form>
  );

  // Общая политика всегда отделена от личной настройки, подтверждение открывается над реестром.
  const policy = (
    <Card id="staff-policy" className="scroll-mt-header" data-second-factor-policy={secondFactorEnforced ? 'enforced' : secondFactorRequired ? 'on' : 'off'}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck aria-hidden className="size-5 text-link" /><h2 className="text-base font-semibold">{ts('secondFactorPolicy.title')}</h2>
          <StatusLabel tone={secondFactorRequired ? 'green' : 'gray'}>{ts(`secondFactorPolicy.${secondFactorRequired ? 'on' : 'off'}`)}</StatusLabel>
        </div>
        <p className="text-sm font-medium">{ts('directory.factorHint')}</p>
        <p className="text-sm text-secondary-foreground">{ts(secondFactorRequired ? 'secondFactorPolicy.textOn' : 'secondFactorPolicy.textOff')}</p>
        {secondFactorEnforced && <p className="text-sm text-secondary-foreground">{ts('secondFactorPolicy.enforced')}</p>}
      </CardHeader>
      {/* На рабочем адресе второй фактор обязателен, переключателя нет (решение 0656). */}
      {!secondFactorEnforced && <CardContent className="flex flex-col gap-3">
        {confirmSecondFactor ? (
          <>
            <h3 className="text-sm font-semibold">{ts(confirmSecondFactor === 'on' ? 'secondFactorPolicy.confirmEnableTitle' : 'secondFactorPolicy.confirmDisableTitle')}</h3>
            <p className="text-sm text-secondary-foreground">{ts(confirmSecondFactor === 'on' ? 'secondFactorPolicy.confirmEnableText' : 'secondFactorPolicy.confirmDisableText')}</p>
            <div className="flex flex-wrap gap-2">
              <form action={setStaffSecondFactorAction.bind(null, context)}>
                {confirmSecondFactor === 'on' && <input type="hidden" name="required" value="on" />}
                <SubmitButton variant={confirmSecondFactor === 'on' ? 'primary' : 'danger'}>
                  {ts(confirmSecondFactor === 'on' ? 'secondFactorPolicy.confirmEnable' : 'secondFactorPolicy.confirmDisable')}
                </SubmitButton>
              </form>
              {cancel}
            </div>
          </>
        ) : (
          <form method="get">
            <FilterInputs filters={filters} />
            <input type="hidden" name="secondFactor" value={secondFactorRequired ? 'off' : 'on'} />
            <SubmitButton variant="secondary" size="small">
              {ts(secondFactorRequired ? 'secondFactorPolicy.disable' : 'secondFactorPolicy.enable')}
            </SubmitButton>
          </form>
        )}
      </CardContent>}
    </Card>
  );

  return (
    <>
      <PageHeader
        title={ts('title')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: ts('title') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={!inviting && !selected && !revoking && !confirmSecondFactor && (
          <>
            <a href="#staff-policy" aria-label={ts('columns.secondFactor')} className={buttonVariants({ variant: 'secondary', className: 'max-tablet:px-3' })}>
              <ShieldCheck className="size-4" aria-hidden /><span className="hidden tablet:inline">{ts('columns.secondFactor')}</span>
            </a>
            <Link href={staffHref(filters, { invite: '1' })} aria-label={ts('invite')} className={buttonVariants({ className: 'max-tablet:px-3' })}>
              <UserPlus className="size-4" aria-hidden /><span className="hidden tablet:inline">{ts('invite')}</span><span className="tablet:hidden">{ts('directory.inviteShort')}</span>
            </Link>
          </>
        )}
      />
      <SettingsLayout {...nav}>
        {error && STAFF_PAGE_ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header">
            <Alert tone="danger">
              {ts(`errors.${error}`)}
              {error === 'stale_session' && (
                <>
                  {' '}
                  <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`} className="font-semibold underline">
                    {ts('reauth')}
                  </a>
                </>
              )}
            </Alert>
          </FocusNotice>
        )}
        {done && DONE.has(done) && (
          <FocusNotice className="scroll-mt-header">
            <Alert tone="success">{ts(`done.${done}`)}</Alert>
          </FocusNotice>
        )}
        {done && Object.hasOwn(NO_MAIL, done) && (
          <FocusNotice className="scroll-mt-header">
            <Alert tone="info">{ts(`done.${done}`, { command: NO_MAIL[done] })}</Alert>
          </FocusNotice>
        )}

        {confirmSecondFactor && policy}
        {inviting && (
          <Card>
            <CardHeader>
              <h2 className="flex items-center gap-2 text-base font-semibold"><UserPlus className="size-5 text-link" aria-hidden />{ts('inviteTitle')}</h2>
              <p className="text-sm text-secondary-foreground">{ts(secondFactorRequired ? 'inviteIntro' : 'directory.factorOff')}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <InviteStaffForm
                options={options}
                labels={{ ...roleLabels, email: ts('email'), name: ts('name'), send: ts('send'), note: ts('directory.inviteNote') }}
                cancel={cancel}
              />
            </CardContent>
          </Card>
        )}

        {revoking && (
          <Card data-revoke-confirm="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold wrap-anywhere">{ts('confirmRevokeTitle', { email: revoking.email })}</h2>
              <p className="text-sm text-secondary-foreground">{ts('confirmRevokeText')}</p>
              <div className="flex flex-wrap gap-2">
                <form action={revokeInvitationAction.bind(null, context)}>
                  <input type="hidden" name="invitationId" value={revoking.invitationId} />
                  <SubmitButton variant="danger">
                    {ts('confirmRevoke')}
                  </SubmitButton>
                </form>
                {cancel}
              </div>
            </CardContent>
          </Card>
        )}

        {selected && (confirm === 'block' || confirm === 'reset') && (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold wrap-anywhere">
                {ts(confirm === 'block' ? 'confirmBlockTitle' : 'confirmResetTitle', { name: selected.name })}
              </h2>
              <p className="wrap-anywhere font-medium">{selected.email}</p>
              <p className="text-sm text-secondary-foreground">{ts(confirm === 'block' ? 'confirmBlockText' : 'confirmResetText')}</p>
              {confirm === 'block' && losing > 0 && <p data-losing-tickets={losing} className="text-sm font-medium">{ts('confirmBlockTickets', { count: losing })}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={(confirm === 'block' ? setStaffStateAction : resetStaffAction).bind(null, context)}>
                  <input type="hidden" name="userId" value={selected.userId} />
                  {confirm === 'block' && <input type="hidden" name="state" value="passive" />}
                  <SubmitButton variant="danger">
                    {ts(confirm === 'block' ? 'confirmBlock' : 'confirmReset')}
                  </SubmitButton>
                </form>
                {cancel}
              </div>
            </CardContent>
          </Card>
        )}

        {selected && confirm === 'role' && confirmRole && (
          <Card data-role-confirm="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold wrap-anywhere">{ts('confirmRoleTitle', { name: selected.name, from: roles[selected.role] ?? selected.role, to: roles[confirmRole] })}</h2>
              <p className="font-medium wrap-anywhere">{selected.email}</p>
              <p className="text-sm text-secondary-foreground">{ts('confirmRoleText')}</p>
              {losing > 0 && <p data-losing-tickets={losing} className="text-sm font-medium">{ts('confirmRoleTickets', { count: losing })}</p>}
              <div className="rounded-control bg-card-soft p-3 text-sm">
                <h3 className="font-semibold">{ts('directory.changed')}</h3>
                <p className="my-1">{ts(nextLead ? 'directory.leadOn' : 'directory.leadOff')}</p>
                {changes.length === 0 && selected.isLead === nextLead && <p>{ts('directory.noChange')}</p>}
                <ul className="divide-y divide-border">
                  {changes.map(({ key, from, to }) => (
                    <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      {ts(`matrix.rows.${key}`)}
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <StatusLabel tone={ACCESS_TONE[from]}>{ts(`matrix.access.${from}`)}</StatusLabel>
                        <ArrowRight aria-hidden className="size-4" />
                        <StatusLabel tone={ACCESS_TONE[to]}>{ts(`matrix.access.${to}`)}</StatusLabel>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              {confirmRole === 'admin' && <p className="text-sm font-medium text-label-orange-fg">{ts('confirmRoleAdmin')}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={changeStaffRoleAction.bind(null, context)}>
                  <input type="hidden" name="userId" value={selected.userId} />
                  <input type="hidden" name="role" value={confirmRole} />
                  {nextLead && <input type="hidden" name="isLead" value="on" />}
                  <input type="hidden" name="confirmed" value="1" />
                  <SubmitButton variant="danger">
                    {ts('confirmRole')}
                  </SubmitButton>
                </form>
                {cancel}
              </div>
            </CardContent>
          </Card>
        )}

        {editing && selected && (
          <Card key={selected.userId} data-staff-editor="" className="@container min-w-0">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 @xl:gap-3">
                  <StaffBadge name={selected.name} />
                  <div className="min-w-0 wrap-anywhere">
                    <h2 className="text-base font-semibold">{ts('editTitle', { name: selected.name })}</h2>
                    <p className="text-sm text-secondary-foreground">{selected.email}</p>
                  </div>
                </div>
                <Link href={listHref} aria-label={ts('close')} className={buttonVariants({ variant: 'ghost', size: 'small' })}>
                  <X aria-hidden className="size-4" />{ts('close')}
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                <StatusLabel tone={selected.state === 'active' ? 'green' : 'gray'}>{ts(`states.${selected.state}`)}</StatusLabel>
                <span>{roles[selected.role]}</span>
                <FactorState enabled={selected.hasSecondFactor} label={ts('columns.secondFactor') + ' · ' + ts(selected.hasSecondFactor ? 'secondFactor.on' : 'secondFactor.off')} />
              </div>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-4">
              <div className="grid min-w-0 gap-4 border-t border-border pt-4 @4xl:grid-cols-2">
                <form action={changeStaffRoleAction.bind(null, context)} className="flex min-w-0 flex-col gap-3">
                  <h3 className="text-base font-semibold">{ts('directory.access')}</h3>
                  <input type="hidden" name="userId" value={selected.userId} />
                  <input type="hidden" name="currentRole" value={selected.role} />
                  <RoleFields id="field-staff-role" key={selected.role + String(selected.isLead)} current={selected.role} lead={selected.isLead} options={options} labels={roleLabels} />
                  <SubmitButton className="self-start">{ts('save')}</SubmitButton>
                </form>
                <div className="flex min-w-0 flex-col gap-3">
                {/* Предел одновременных живых чатов (веха C3): тем, кто выходит на линию чата. */}
                {selected.role !== 'product' && (
                  <form action={setMaxLiveChatsAction.bind(null, context)} className="flex min-w-0 flex-wrap items-end gap-2">
                    <h3 className="basis-full text-base font-semibold">{ts('directory.rules')}</h3>
                    <input type="hidden" name="userId" value={selected.userId} />
                    <div className="flex min-w-0 flex-col gap-1">
                      <Label htmlFor="field-staff-max-chats">{ts('maxChats')}</Label>
                      <Input
                        id="field-staff-max-chats"
                        name="max"
                        type="number"
                        required
                        min={1}
                        max={MAX_LIVE_CHATS_LIMIT}
                        defaultValue={availability.find((a) => a.userId === selected.userId)?.maxLiveChats ?? MAX_LIVE_CHATS_DEFAULT}
                        className="max-w-full"
                      />
                    </div>
                    <SubmitButton variant="secondary" size="small">
                      {ts('maxChatsSave')}
                    </SubmitButton>
                  </form>
                )}
                {/* "Не назначать до" (HDW1, Ж; решение 0580): тем, кому правила назначают обращения. */}
                {selected.role !== 'product' && (
                  <div className="border-t border-border pt-4">
                    <StaffAwayForm
                      action={setStaffAwayAction.bind(null, context)}
                      userId={selected.userId}
                      until={away.get(selected.userId) ?? null}
                      bounds={staffAwayBounds()}
                      id="field-staff-away-admin"
                      labels={{
                        title: ts('away.title'),
                        hint: ts('away.hint'),
                        field: ts('away.field'),
                        save: ts('away.save'),
                        clear: ts('away.clear'),
                        current: away.has(selected.userId) ? ts('away.current', { date: awayDay(away.get(selected.userId) as string) }) : null,
                      }}
                    />
                  </div>
                )}
                </div>
              </div>
              {/* Где выполнен вход (план HDC2, 1.4): завершение без блокировки и сброса доступа. */}
              <div data-staff-sessions="" className="flex flex-col gap-3 border-t border-border pt-4">
                <h3 className="text-base font-semibold">{ts('sessions.title')}</h3>
                {sessionView && sessions ? (
                  <SessionsList
                    items={sessionView.items}
                    labels={{
                      ...sessionView.labels,
                      revokeOthers: ts('sessions.all'),
                      confirmOthers: { ...sessionView.labels.confirmOthers, title: ts('sessions.confirmTitle'), text: ts('sessions.confirmText'), confirm: ts('sessions.confirm') },
                      hiddenNote: sessions.hidden > 0 ? ts('sessions.hidden', { count: sessions.hidden }) : null,
                    }}
                    revoke={revokeStaffSessionsAction.bind(null, context, selected.userId)}
                    revokeOthers={revokeStaffSessionsAction.bind(null, context, selected.userId, undefined)}
                  />
                ) : <p className="text-sm text-secondary-foreground">{ts('sessions.none')}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <h3 className="me-auto flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4" aria-hidden />{ts('directory.credentials')}</h3>
                {selected.state === 'active' ? (
                  openWith(selected, { confirm: 'block' }, ts('block'))
                ) : (
                  <form action={setStaffStateAction.bind(null, context)}>
                    <input type="hidden" name="userId" value={selected.userId} />
                    <input type="hidden" name="state" value="active" />
                    <SubmitButton variant="secondary" size="small">
                      {ts('unblock')}
                    </SubmitButton>
                  </form>
                )}
                {openWith(selected, { confirm: 'reset' }, ts('reset'))}
              </div>
            </CardContent>
          </Card>
        )}

        <DirectoryToolbar filters={filters} roles={roles} counts={counts} reset={reset} />
        {/* Что может каждая роль (аудит 06.12.2026, Н7, решение 0318): из тех же перечней, по которым проверяет код. */}
        <CollapsibleSection id="role-matrix" className="max-tablet:order-last" title={ts('matrix.title')} defaultOpen={false} storageKey="hub:staff:role-matrix">
          <p className="text-sm text-secondary-foreground">{ts('matrix.intro')}</p>
          <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={ts('matrix.region')}>
            <table data-role-matrix="" className="w-full min-w-client-text text-sm">
              <thead>
                <tr className="border-b border-border bg-card-soft">
                  <th scope="col" className={head}>
                    {ts('matrix.capability')}
                  </th>
                  {HUMAN_STAFF_ROLES.map((role) => (
                    <th key={role} scope="col" className={head}>
                      {roles[role]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROLE_MATRIX.map((row) => (
                  <tr key={row.key} data-capability={row.key} className="border-b border-border last:border-b-0">
                    <th scope="row" className="px-3 py-2 text-start font-normal">
                      {ts(`matrix.rows.${row.key}`)}
                      {row.note && <span className="block text-xs text-secondary-foreground">{ts(`matrix.notes.${row.note}`)}</span>}
                    </th>
                    {HUMAN_STAFF_ROLES.map((role) => (
                      <Td key={role} data-role={role} className="px-3 py-2">
                        <StatusLabel tone={ACCESS_TONE[row.access[role]]}>{ts(`matrix.access.${row.access[role]}`)}</StatusLabel>
                      </Td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CollapsibleSection>

        <StaffRecords people={people} invites={invites} filters={filters} away={away} selectedId={selected?.userId} roles={roles} context={context} />
        {!confirmSecondFactor && policy}
      </SettingsLayout>
    </>
  );
}
