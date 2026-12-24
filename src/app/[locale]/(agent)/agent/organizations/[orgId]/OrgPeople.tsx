import { ChevronDown, History, Save, Search, UserPlus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listInvitations, pageMembersForStaff, type StaffContext } from '@/modules/hdu/api';
import { memberPhones } from '@/modules/hdu/api/phones';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { FormField } from '@/ui/components/form-field';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { cn } from '@/ui/cn';
import { SectionTitle } from '@/ui/components/typography';
import { anonymizeMemberAction, changeRoleAction, inviteStaffAction, revokeStaffAction, setMemberPhoneAction, setMemberStateStaffAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { orgPath } from '../desk';
import { Table, THead, Th, Td, Tr } from '@/ui/components/DataTable';

// Вкладка "Люди" карточки организации (FR-ID-13, FR-ADM-02; решение 0306): приглашение над списком (проверка
// интерфейса, U8), участники страницами по ключу с поиском по имени (Q20), приглашения. Участники видны всем
// сотрудникам-людям, управляют ролями, участниками и приглашениями care и admin, обезличивает только администратор.
// Смена роли, отключение и обезличивание подтверждаются окном у кнопки строки (ConfirmDialog, без скриптов раскрывающийся
// блок), а не карточкой вверху страницы по параметру адреса (аудит 08.12.2026, Н-14).

const cell = 'min-w-0 wrap-anywhere @max-5xl:block @max-5xl:h-auto @max-5xl:p-0';
const row = '@max-5xl:grid @max-5xl:gap-3 @max-5xl:p-4 @md:@max-5xl:grid-cols-2';
const link = 'text-sm font-medium text-link underline-offset-2 hover:underline';

export async function OrgPeople({
  staff,
  orgId,
  listHref,
  channels,
  memberQuery,
  memberAfter,
  canManage,
  isAdmin,
}: {
  staff: StaffContext;
  orgId: string;
  listHref: string;
  channels: boolean;
  memberQuery: string;
  memberAfter: string | null;
  canManage: boolean;
  isAdmin: boolean;
}) {
  const t = await getTranslations('agent');
  const close = (await getTranslations('common'))('close');
  const d = await getDates();
  // Негодный ключ из адреса показывает первую страницу.
  const [{ members, next: membersNext }, invitations] = await Promise.all([
    pageMembersForStaff(staff, orgId, { q: memberQuery, after: memberAfter }).catch(() => pageMembersForStaff(staff, orgId, { q: memberQuery })),
    canManage ? listInvitations({ ctx: staff, orgId }) : Promise.resolve([]),
  ]);
  // Номера участников (веха C1, решение 5): по ним бот узнаёт человека, поделившегося номером в Telegram.
  const phones = await memberPhones(staff, members.map((m) => m.userId));
  const base = `/agent/organizations/${orgId}`;
  const list = listHref.slice(orgPath.length + 1);
  const ids = { orgId, list, mq: memberQuery };
  const unfiltered = base + '?' + new URLSearchParams({ tab: 'people', ...(list ? { list } : {}) });
  const back = new URLSearchParams({ ...(memberQuery ? { mq: memberQuery } : {}), ...(memberAfter ? { after: memberAfter } : {}), ...(list ? { list } : {}) });
  const keepQuery = memberQuery && <input type="hidden" name="mq" value={memberQuery} />;
  const keepList = list && <input type="hidden" name="list" value={list} />;

  return (
    <>
      {canManage && (
        <details className="group rounded-card border border-border bg-card">
          <summary className="flex min-h-field cursor-pointer list-none items-center gap-2 rounded-card px-4 py-2 text-sm font-semibold text-link hover:bg-accent">
            <UserPlus aria-hidden className="size-4" />{t('orgs.inviteTitle')}
            <ChevronDown aria-hidden className="ms-auto size-4 group-open:rotate-180" />
          </summary>
          <form action={inviteStaffAction} className="flex flex-wrap items-end gap-3 border-t border-border p-4">
            <input type="hidden" name="orgId" value={orgId} />
            {keepList}{keepQuery}
            <FormField name="email" label={t('orgs.inviteEmail')} type="email" autoComplete="off" maxLength={254} required className="min-w-0 grow basis-64" />
            <fieldset className="flex min-w-0 flex-wrap items-center gap-x-4">
              <legend className="sr-only">{t('orgs.role')}</legend>
              <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" name="role" value="client_user" defaultChecked className="size-5 shrink-0 accent-primary" />
                {t('orgs.roles.client_user')}
              </label>
              <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" name="role" value="client_admin" className="size-5 shrink-0 accent-primary" />
                {t('orgs.roles.client_admin')}
              </label>
            </fieldset>
            <SubmitButton>{t('orgs.invite')}</SubmitButton>
          </form>
        </details>
      )}

      <Card className="@container relative min-w-0" data-testid="org-members">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <SectionTitle>{t('orgs.membersTitle')}</SectionTitle>
          <form key={memberQuery} method="get" role="search" className="flex min-w-0 grow basis-72 flex-wrap items-center gap-2 @lg:max-w-lg">
            <input type="hidden" name="tab" value="people" />
            {keepList}
            <div className="relative min-w-0 grow basis-36">
              <Label htmlFor="field-member-q" className="sr-only">{t('orgs.memberSearch')}</Label>
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="field-member-q" name="mq" type="search" maxLength={100} defaultValue={memberQuery} placeholder={t('orgs.record.personFind')} className="h-control ps-9" />
            </div>
            <SubmitButton>{t('orgs.memberSearchSubmit')}</SubmitButton>
            {memberQuery && <Link className={link} href={unfiltered}>{t('orgs.record.memberClear')}</Link>}
          </form>
        </CardHeader>
        {members.length === 0 && (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t(memberQuery ? 'orgs.membersEmpty' : 'orgs.membersNone')}</p>
          </CardContent>
        )}
        {members.length > 0 && <Table className="@max-5xl:block">
          <THead className="@max-5xl:sr-only">
            <tr>
              <Th>{t('orgs.memberName')}</Th>
              <Th>{t('orgs.record.memberGroup')}</Th>
              <Th>{t('orgs.phone')}</Th>
              {canManage && <Th className="text-end">{t('orgs.actions')}</Th>}
            </tr>
          </THead>
          <tbody className="@max-5xl:block">
            {members.map((member) => {
              const toUser = member.role === 'client_admin';
              return (
                <Tr key={member.userId} className={row}>
                  <Td className={cn(cell, '@5xl:w-1/4')}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`${base}/members/${member.userId}` + (back.size ? '?' + back : '')} className="font-semibold text-link hover:underline" data-member-card={member.userId}>
                        {member.name}
                      </Link>
                      <StatusLabel tone={member.state === 'active' ? 'green' : 'gray'}>{t(`orgs.memberStates.${member.state}`)}</StatusLabel>
                    </div>
                    <span className="mt-1 block text-xs text-secondary-foreground">{member.email ?? <>{t('orgs.email')} · {t('orgs.emailNone')}</>}</span>
                  </Td>
                  <Td className={cell}>
                    <div className={toUser ? 'font-semibold' : 'font-medium'}>{t(`orgs.roles.${member.role}`)}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-secondary-foreground">
                      {t(`orgs.sources.${member.source}`)}
                      {channels && <Link href={base + '?' + new URLSearchParams({ tab: 'channels', person: member.userId, ...(list ? { list } : {}) }) + '#history'}
                        className="inline-flex items-center gap-1 font-medium text-link underline-offset-2 hover:underline" prefetch={false}>
                        <History className="size-3.5" aria-hidden />{t('orgs.record.viewHistory')}
                      </Link>}
                    </div>
                  </Td>
                  <Td className={cn(cell,canManage && "@5xl:w-72")} data-member-phone={member.userId}>
                    {canManage ? (
                      <form action={setMemberPhoneAction} className="flex min-w-0 items-center gap-1">
                        <input type="hidden" name="orgId" value={orgId} />
                        {keepList}{keepQuery}
                        <input type="hidden" name="userId" value={member.userId} />
                        <Input
                          name="phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="off"
                          defaultValue={phones.get(member.userId) ?? ''}
                          placeholder={t('orgs.phonePlaceholder')}
                          aria-label={t('orgs.phoneOf', { name: member.name })}
                          className="h-control min-w-0 flex-1 tabular-nums"
                        />
                        <SubmitButton variant="ghost" size="small" title={t('orgs.phoneSave')} className="size-control shrink-0 text-link" aria-label={t('orgs.phoneSaveOf', { name: member.name })}>
                          <Save className="size-4" aria-hidden />
                        </SubmitButton>
                      </form>
                    ) : (
                      (phones.get(member.userId) ?? <span className="text-secondary-foreground">{t('orgs.phoneNone')}</span>)
                    )}
                  </Td>
                  {canManage && (
                    <Td className={cell}>
                      <div className="flex flex-wrap items-center gap-1.5 @5xl:justify-end [&_button]:max-w-full [&_button]:whitespace-normal">
                        {/* Назначение и снятие администратора организации с последствием в окне (аудит 06.12.2026, Н1). */}
                        <ConfirmDialog
                          action={changeRoleAction}
                          fields={{ ...ids, userId: member.userId, role: toUser ? 'client_user' : 'client_admin' }}
                          triggerVariant="secondary"
                          size="small"
                          labels={{
                            open: t(toUser ? 'orgs.makeUser' : 'orgs.makeAdmin'),
                            title: t(toUser ? 'orgs.confirmRoleTitleUser' : 'orgs.confirmRoleTitleAdmin', { name: member.name }),
                            text: t(toUser ? 'orgs.confirmRoleTextUser' : 'orgs.confirmRoleTextAdmin'),
                            confirm: t(toUser ? 'orgs.confirmRoleUser' : 'orgs.confirmRoleAdmin'),
                            cancel: t('orgs.cancel'),
                            close,
                          }}
                        />
                        {member.state === 'active' ? (
                          <ConfirmDialog
                            action={setMemberStateStaffAction}
                            fields={{ ...ids, userId: member.userId, state: 'passive' }}
                            triggerVariant="secondary"
                            size="small"
                            labels={{
                              open: t('orgs.disable'),
                              title: t('orgs.confirmTitle', { name: member.name }),
                              text: t('orgs.confirmText'),
                              confirm: t('orgs.confirm'),
                              cancel: t('orgs.cancel'),
                              close,
                            }}
                          />
                        ) : (
                          <form action={setMemberStateStaffAction}>
                            <input type="hidden" name="orgId" value={orgId} />
                            {keepList}{keepQuery}
                            <input type="hidden" name="userId" value={member.userId} />
                            <input type="hidden" name="state" value="active" />
                            <SubmitButton variant="secondary" size="small">
                              {t('orgs.enable')}
                            </SubmitButton>
                          </form>
                        )}
                        {/* Обезличивание по запросу (ТЗ 14.6): только администратор, необратимо. */}
                        {isAdmin && (
                          <ConfirmDialog
                            action={anonymizeMemberAction}
                            fields={{ ...ids, userId: member.userId }}
                            triggerVariant="ghost"
                            size="small"
                            labels={{
                              open: t('orgs.anonymize.button'),
                              title: t('orgs.anonymize.confirmTitle', { name: member.name }),
                              text: t('orgs.anonymize.confirmText'),
                              confirm: t('orgs.anonymize.confirm'),
                              cancel: t('orgs.cancel'),
                              close,
                            }}
                          />
                        )}
                      </div>
                    </Td>
                  )}
                </Tr>
              );
            })}
          </tbody>
        </Table>}
        {(membersNext || memberAfter) && (
          <CardContent className="flex flex-wrap gap-4 pt-3">
            {memberAfter && (
              <Link href={`${base}?${new URLSearchParams({ tab: 'people', ...(list ? { list } : {}), ...(memberQuery ? { mq: memberQuery } : {}) }).toString()}`} className={link}>
                {t('orgs.membersFirst')}
              </Link>
            )}
            {membersNext && (
              <Link href={`${base}?${new URLSearchParams({ tab: 'people', ...(list ? { list } : {}), ...(memberQuery ? { mq: memberQuery } : {}), after: membersNext }).toString()}`} className={link} data-testid="members-next">
                {t('orgs.membersNext')}
              </Link>
            )}
          </CardContent>
        )}
      </Card>

      {canManage && (
        <Card className="@container relative min-w-0">
          <CardHeader>
            <SectionTitle>{t('orgs.invitationsTitle')}</SectionTitle>
          </CardHeader>
          {invitations.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{t('orgs.invitationsEmpty')}</p>
            </CardContent>
          ) : (
            <Table className="@max-5xl:block">
              <THead className="@max-5xl:sr-only">
                <tr>
                  <Th>{t('orgs.email')}</Th>
                  <Th>{t('orgs.role')}</Th>
                  <Th>{t('orgs.expires')}</Th>
                  <Th>{t('orgs.memberState')}</Th>
                  <Th>
                    <span className="sr-only">{t('orgs.actions')}</span>
                  </Th>
                </tr>
              </THead>
              <tbody className="@max-5xl:block">
                {invitations.map((invitation) => (
                  <Tr key={invitation.invitationId} className={row}>
                    <Td className={cell}>{invitation.email}</Td>
                    <Td className={cell}>{t(`orgs.roles.${invitation.role}`)}</Td>
                    <Td className={cell}><span className="@5xl:sr-only">{t('orgs.expires')} </span>{d.date(invitation.expiresOn)}</Td>
                    <Td className={cell}><StatusLabel tone={invitation.status === 'accepted' ? 'green' : invitation.status === 'pending' ? 'orange' : 'gray'}>{t(`orgs.invitationStates.${invitation.status}`)}</StatusLabel></Td>
                    <Td className={`${cell} py-1 text-end`}>
                      {invitation.status === 'pending' && (
                        <form action={revokeStaffAction}>
                          <input type="hidden" name="orgId" value={orgId} />
                          {keepList}{keepQuery}
                          <input type="hidden" name="invitationId" value={invitation.invitationId} />
                          <SubmitButton variant="secondary" size="small">
                            {t('orgs.revoke')}
                          </SubmitButton>
                        </form>
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
