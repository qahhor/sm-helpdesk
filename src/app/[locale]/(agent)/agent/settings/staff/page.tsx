import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDate, formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { getStaffSecondFactor, HUMAN_STAFF_ROLES, listStaff, listStaffInvitations, requireStaffActor, ROLE_MATRIX, type RoleAccess, type StaffRow } from '@/modules/hdu/api';
import { CollapsibleSection } from '@/ui/components/CollapsibleSection';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TableFrame } from '@/ui/components/DataTable';
import { wholeListFooter } from '@/ui/components/list-footer';
import { cn } from '@/ui/cn';
import { settingsNav } from '../sections';
import { changeStaffRoleAction, resendInvitationAction, resetStaffAction, revokeInvitationAction, setMaxLiveChatsAction, setStaffAwayAction, setStaffSecondFactorAction, setStaffStateAction } from './actions';
import { listStaffAway, staffAwayBounds } from '@/modules/hdu/api/staff-away';
import { StaffAwayForm } from '@/ui/components/StaffAwayForm';
import { listAvailability, MAX_LIVE_CHATS_DEFAULT, MAX_LIVE_CHATS_LIMIT } from '@/modules/hdt/api/availability';
import { InviteStaffForm } from './InviteStaffForm';
import { STAFF_PAGE_ERRORS } from './errors';
import { firstParam } from '@/lib/search-params';
import { Select } from '@/ui/components/select';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground laptop:h-row laptop:text-sm laptop:font-semibold laptop:whitespace-nowrap';
const recordRow = 'grid min-w-0 gap-2 border-b border-border p-4 last:border-b-0 laptop:table-row laptop:h-row';
function RecordCell({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <td role="cell" className="block min-w-0 wrap-anywhere laptop:table-cell laptop:px-3 laptop:py-2">
      {label && <span aria-hidden className="block text-xs text-secondary-foreground laptop:hidden">{label}</span>}
      {children}
    </td>
  );
}
const DONE = new Set(['invited', 'roleChanged', 'blocked', 'unblocked', 'reset', 'maxChats', 'invitationRevoked', 'invitationResent', 'secondFactorOn', 'secondFactorOff', 'awaySaved', 'awayCleared']);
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
  const [rows, invitations, availability, secondFactorRequired, away] = await Promise.all([listStaff(staff), listStaffInvitations(staff), listAvailability(staff), getStaffSecondFactor(), listStaffAway(staff)]);
  /** День отметки "Не назначать до" текстом (HDW1, Ж): дата без времени, поэтому пояс UTC. */
  const awayDay = (day: string) => formatDate(new Date(`${day}T00:00:00Z`), locale, 'UTC');

  const error = firstParam(query.error);
  const done = firstParam(query.done);
  const inviting = firstParam(query.invite) === '1';
  const selected = rows.find((row) => row.userId === firstParam(query.user) && !row.isSelf);
  // Отзыв приглашения идёт через подтверждение (аудит 06.12.2026, Н5): параметр revoke с номером приглашения.
  const revoking = invitations.find((invitation) => invitation.invitationId === firstParam(query.revoke)) ?? null;
  const confirm = firstParam(query.confirm);
  // Подтверждение переключения второго фактора: параметр secondFactor с новым положением, отличным от текущего.
  const wantedSecondFactor = firstParam(query.secondFactor);
  const confirmSecondFactor = (wantedSecondFactor === 'on' && !secondFactorRequired) || (wantedSecondFactor === 'off' && secondFactorRequired) ? wantedSecondFactor : null;
  // Новая роль на подтверждении: только из перечня ролей и отличная от текущей.
  const wantedRole = firstParam(query.role);
  const confirmRole = HUMAN_STAFF_ROLES.find((role) => role === wantedRole && role !== selected?.role) ?? null;
  const roles = Object.fromEntries(HUMAN_STAFF_ROLES.map((role) => [role, ts(`roles.${role}`)]));
  const here = `/${locale}/agent/settings/staff`;
  const cancel = (
    <Link href="/agent/settings/staff" className={buttonVariants({ variant: 'secondary' })}>
      {ts('cancel')}
    </Link>
  );
  /** Кнопка, которая открывает карточку или подтверждение: обычный переход с параметрами в адресе. */
  const openWith = (row: StaffRow, params: Record<string, string>, label: string) => (
    <form method="get">
      <input type="hidden" name="user" value={row.userId} />
      {Object.entries(params).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant="secondary" size="small">
        {label}
      </SubmitButton>
    </form>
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
        action={
          !inviting && (
            <Link href="/agent/settings/staff?invite=1" className={buttonVariants()}>
              {ts('invite')}
            </Link>
          )
        }
      />
      <SettingsLayout {...await settingsNav('staff')}>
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
        {done && NO_MAIL[done] && (
          <FocusNotice className="scroll-mt-header">
            <Alert tone="info">{ts(`done.${done}`, { command: NO_MAIL[done] })}</Alert>
          </FocusNotice>
        )}

        {inviting && (
          <Card>
            <CardHeader>
              <h2 className="text-base font-semibold">{ts('inviteTitle')}</h2>
              <p className="text-sm text-secondary-foreground">{ts('inviteIntro')}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <InviteStaffForm
                labels={{ email: ts('email'), name: ts('name'), role: ts('role'), isLead: ts('isLead'), send: ts('send'), roles }}
              />
              {cancel}
            </CardContent>
          </Card>
        )}

        {revoking && (
          <Card data-revoke-confirm="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold wrap-anywhere">{ts('confirmRevokeTitle', { email: revoking.email })}</h2>
              <p className="text-sm text-secondary-foreground">{ts('confirmRevokeText')}</p>
              <div className="flex flex-wrap gap-2">
                <form action={revokeInvitationAction}>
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
              <h2 className="text-base font-semibold">
                {ts(confirm === 'block' ? 'confirmBlockTitle' : 'confirmResetTitle', { name: selected.name })}
              </h2>
              <p className="text-sm text-secondary-foreground">{ts(confirm === 'block' ? 'confirmBlockText' : 'confirmResetText')}</p>
              <div className="flex flex-wrap gap-2">
                <form action={confirm === 'block' ? setStaffStateAction : resetStaffAction}>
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
              <h2 className="text-base font-semibold">{ts('confirmRoleTitle', { name: selected.name, from: roles[selected.role] ?? selected.role, to: roles[confirmRole] })}</h2>
              <p className="text-sm text-secondary-foreground">{ts('confirmRoleText')}</p>
              {confirmRole === 'admin' && <p className="text-sm text-secondary-foreground">{ts('confirmRoleAdmin')}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={changeStaffRoleAction}>
                  <input type="hidden" name="userId" value={selected.userId} />
                  <input type="hidden" name="role" value={confirmRole} />
                  {firstParam(query.lead) === '1' && <input type="hidden" name="isLead" value="on" />}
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

        {/* Роль на подтверждении уже совпала с текущей (коллега успел сменить, адрес открыт повторно): обычная карточка. */}
        {selected && (!confirm || (confirm === 'role' && !confirmRole)) && (
          <Card>
            <CardHeader>
              <h2 className="text-base font-semibold">{ts('editTitle', { name: selected.name })}</h2>
              <p className="text-sm text-secondary-foreground wrap-anywhere">{selected.email}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <form action={changeStaffRoleAction} className="flex flex-col gap-4">
                <input type="hidden" name="userId" value={selected.userId} />
                <input type="hidden" name="currentRole" value={selected.role} />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="field-staff-role">{ts('role')}</Label>
                  <Select
                    id="field-staff-role"
                    name="role"
                    defaultValue={selected.role}
                   
                  >
                    {HUMAN_STAFF_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {roles[role]}
                      </option>
                    ))}
                  </Select>
                </div>
                <label className="inline-flex min-h-control items-center gap-3">
                  <Checkbox name="isLead" defaultChecked={selected.isLead} />
                  {ts('isLead')}
                </label>
                <SubmitButton className="self-start">
                  {ts('save')}
                </SubmitButton>
              </form>
              {/* Предел одновременных живых чатов (веха C3): тем, кто выходит на линию чата. */}
              {selected.role !== 'product' && (
                <form action={setMaxLiveChatsAction} className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
                  <input type="hidden" name="userId" value={selected.userId} />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="field-staff-max-chats">{ts('maxChats')}</Label>
                    <Input
                      id="field-staff-max-chats"
                      name="max"
                      type="number"
                      min={1}
                      max={MAX_LIVE_CHATS_LIMIT}
                      defaultValue={availability.find((a) => a.userId === selected.userId)?.maxLiveChats ?? MAX_LIVE_CHATS_DEFAULT}
                      className="w-24"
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
                    action={setStaffAwayAction}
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
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {selected.state === 'active' ? (
                  openWith(selected, { confirm: 'block' }, ts('block'))
                ) : (
                  <form action={setStaffStateAction}>
                    <input type="hidden" name="userId" value={selected.userId} />
                    <input type="hidden" name="state" value="active" />
                    <SubmitButton variant="secondary" size="small">
                      {ts('unblock')}
                    </SubmitButton>
                  </form>
                )}
                {openWith(selected, { confirm: 'reset' }, ts('reset'))}
                <Link href="/agent/settings/staff" className={buttonVariants({ variant: 'ghost', size: 'small' })}>
                  {ts('close')}
                </Link>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Второй фактор для всех сотрудников (FR-ID-09, решение 0512): общая настройка, по умолчанию выключена. */}
        <Card data-second-factor-policy={secondFactorRequired ? 'on' : 'off'}>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{ts('secondFactorPolicy.title')}</h2>
              <StatusLabel tone={secondFactorRequired ? 'green' : 'gray'}>{ts(`secondFactorPolicy.${secondFactorRequired ? 'on' : 'off'}`)}</StatusLabel>
            </div>
            <p className="text-sm text-secondary-foreground">{ts(secondFactorRequired ? 'secondFactorPolicy.textOn' : 'secondFactorPolicy.textOff')}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {confirmSecondFactor ? (
              <>
                <h3 className="text-sm font-semibold">{ts(confirmSecondFactor === 'on' ? 'secondFactorPolicy.confirmEnableTitle' : 'secondFactorPolicy.confirmDisableTitle')}</h3>
                <p className="text-sm text-secondary-foreground">{ts(confirmSecondFactor === 'on' ? 'secondFactorPolicy.confirmEnableText' : 'secondFactorPolicy.confirmDisableText')}</p>
                <div className="flex flex-wrap gap-2">
                  <form action={setStaffSecondFactorAction}>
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
                <input type="hidden" name="secondFactor" value={secondFactorRequired ? 'off' : 'on'} />
                <SubmitButton variant="secondary" size="small">
                  {ts(secondFactorRequired ? 'secondFactorPolicy.disable' : 'secondFactorPolicy.enable')}
                </SubmitButton>
              </form>
            )}
          </CardContent>
        </Card>

        {/* Что может каждая роль (аудит 06.12.2026, Н7, решение 0318): из тех же перечней, по которым проверяет код. */}
        <CollapsibleSection id="role-matrix" title={ts('matrix.title')} defaultOpen={false} storageKey="hub:staff:role-matrix">
          <p className="text-sm text-secondary-foreground">{ts('matrix.intro')}</p>
          <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={ts('matrix.region')}>
            <table data-role-matrix="" className="w-full min-w-client-text text-sm">
              <thead>
                <tr className="border-b border-border">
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
                      <td key={role} data-role={role} className="px-3 py-2">
                        <StatusLabel tone={ACCESS_TONE[row.access[role]]}>{ts(`matrix.access.${row.access[role]}`)}</StatusLabel>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CollapsibleSection>

        {/* Список сотрудников по холсту (Н2; план U2, шаг U2-12г; решение 0389, пункт 23): от 1024 px таблица набора
            DataTable, имя открывает карточку сотрудника, подвал "Показано" с клавишами строк; до 1024 px карточки. */}
        <TableFrame label={ts('title')} footer={await wholeListFooter(rows.length)}>
          <table role="table" data-staff-table="" className="block w-full text-sm laptop:table">
            <thead role="rowgroup" className="sr-only laptop:not-sr-only laptop:border-b laptop:border-border laptop:bg-card-soft">
              <tr role="row">
                <th role="columnheader" scope="col" className={head}>{ts('columns.name')}</th>
                <th role="columnheader" scope="col" className={head}>{ts('columns.email')}</th>
                <th role="columnheader" scope="col" className={head}>{ts('columns.role')}</th>
                <th role="columnheader" scope="col" className={head}>{ts('columns.secondFactor')}</th>
                <th role="columnheader" scope="col" className={head}>{ts('columns.state')}</th>
                <th role="columnheader" scope="col" className={head}>
                  <span className="sr-only">{ts('columns.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="block laptop:table-row-group">
              {rows.map((row) => (
                <tr role="row" key={row.userId} data-staff={row.userId} className={cn(recordRow, row.userId === selected?.userId ? 'bg-selected' : 'laptop:hover:bg-accent')}>
                  <RecordCell label={ts('columns.name')}>
                    {row.isSelf ? (
                      <span className="font-medium">{row.name}</span>
                    ) : (
                      <Link href={`/agent/settings/staff?user=${row.userId}`} data-row-link="" className="font-semibold text-link underline-offset-2 hover:underline">
                        {row.name}
                      </Link>
                    )}
                    {row.isSelf && <span className="ms-2 text-xs font-normal text-secondary-foreground">{ts('self')}</span>}
                  </RecordCell>
                  <RecordCell label={ts('columns.email')}>{row.email}</RecordCell>
                  <RecordCell label={ts('columns.role')}>
                    {roles[row.role] ?? row.role}
                    {row.isLead && <span className="block text-xs text-secondary-foreground">{ts('lead')}</span>}
                  </RecordCell>
                  <RecordCell label={ts('columns.secondFactor')}>{ts(`secondFactor.${row.hasSecondFactor ? 'on' : 'off'}`)}</RecordCell>
                  <RecordCell label={ts('columns.state')}>
                    <StatusLabel tone={row.state === 'active' ? 'green' : 'gray'}>{ts(`states.${row.state}`)}</StatusLabel>
                    {away.has(row.userId) && (
                      <span data-staff-away-label="" className="block text-xs text-secondary-foreground">
                        {ts('away.label', { date: awayDay(away.get(row.userId) as string) })}
                      </span>
                    )}
                  </RecordCell>
                  <RecordCell>
                    {!row.isSelf && <div className="flex laptop:justify-end">{openWith(row, {}, ts('manage'))}</div>}
                  </RecordCell>
                </tr>
              ))}
            </tbody>
          </table>
        </TableFrame>

        <Card className="relative min-w-0 overflow-x-auto">
          <CardHeader>
            <h2 className="text-base font-semibold">{ts('invitationsTitle')}</h2>
          </CardHeader>
          {invitations.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{ts('noInvitations')}</p>
            </CardContent>
          ) : (
            <table role="table" className="block w-full text-sm laptop:table">
              <thead role="rowgroup" className="sr-only laptop:not-sr-only">
                <tr role="row" className="border-b border-border">
                  <th role="columnheader" scope="col" className={head}>{ts('invitationColumns.email')}</th>
                  <th role="columnheader" scope="col" className={head}>{ts('invitationColumns.role')}</th>
                  <th role="columnheader" scope="col" className={head}>{ts('invitationColumns.expiresOn')}</th>
                  <th role="columnheader" scope="col" className={head}>{ts('invitationColumns.state')}</th>
                  <th role="columnheader" scope="col" className={head}>
                    <span className="sr-only">{ts('columns.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="block laptop:table-row-group">
                {invitations.map((invitation) => (
                  <tr role="row" key={invitation.invitationId} className={recordRow}>
                    <RecordCell label={ts('invitationColumns.email')}>{invitation.email}</RecordCell>
                    <RecordCell label={ts('invitationColumns.role')}>{roles[invitation.role]}</RecordCell>
                    <RecordCell label={ts('invitationColumns.expiresOn')}>{formatDateTime(invitation.expiresOn, locale)}</RecordCell>
                    <RecordCell label={ts('invitationColumns.state')}>
                      <StatusLabel tone="orange">{ts('waiting')}</StatusLabel>
                    </RecordCell>
                    <RecordCell>
                      {/* Повтор и отзыв (аудит 06.12.2026, Н5, решение 0318): повтор сразу, отзыв через подтверждение. */}
                      <div data-invitation-actions="" className="flex flex-wrap gap-2 laptop:justify-end">
                        <form action={resendInvitationAction}>
                          <input type="hidden" name="invitationId" value={invitation.invitationId} />
                          <SubmitButton variant="secondary" size="small" aria-label={ts('resendFor', { email: invitation.email })}>
                            {ts('resend')}
                          </SubmitButton>
                        </form>
                        <form method="get">
                          <input type="hidden" name="revoke" value={invitation.invitationId} />
                          <SubmitButton variant="ghost" size="small" aria-label={ts('revokeFor', { email: invitation.email })}>
                            {ts('revoke')}
                          </SubmitButton>
                        </form>
                      </div>
                    </RecordCell>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </SettingsLayout>
    </>
  );
}
