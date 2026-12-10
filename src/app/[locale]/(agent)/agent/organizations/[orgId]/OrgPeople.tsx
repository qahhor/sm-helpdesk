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
import { SectionCard } from '@/ui/components/SectionCard';
import { SectionTitle } from '@/ui/components/typography';
import { anonymizeMemberAction, changeRoleAction, inviteStaffAction, revokeStaffAction, setMemberPhoneAction, setMemberStateStaffAction } from './actions';

import { SubmitButton } from '@/ui/components/SubmitButton';
// Вкладка "Люди" карточки организации (FR-ID-13, FR-ADM-02; решение 0306): приглашение над списком (проверка
// интерфейса, U8), участники страницами по ключу с поиском по имени (Q20), приглашения. Участники видны всем
// сотрудникам-людям, управляют ролями, участниками и приглашениями care и admin, обезличивает только администратор.
// Смена роли, отключение и обезличивание подтверждаются окном у кнопки строки (ConfirmDialog, без скриптов раскрывающийся
// блок), а не карточкой вверху страницы по параметру адреса (аудит 08.12.2026, Н-14).

const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground';
const cell = 'px-3';
const link = 'text-sm font-medium text-link underline-offset-2 hover:underline';

export async function OrgPeople({
  staff,
  orgId,
  memberQuery,
  memberAfter,
  canManage,
  isAdmin,
}: {
  staff: StaffContext;
  orgId: string;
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
  const ids = { orgId };

  return (
    <>
      {canManage && (
        <SectionCard title={t('orgs.inviteTitle')}>
          <form action={inviteStaffAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="orgId" value={orgId} />
            <FormField name="email" label={t('orgs.inviteEmail')} type="email" autoComplete="off" maxLength={254} required className="min-w-64 flex-1" />
            <fieldset className="flex items-center gap-4">
              <legend className="sr-only">{t('orgs.role')}</legend>
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="radio" name="role" value="client_user" defaultChecked className="size-4 accent-primary" />
                {t('orgs.roles.client_user')}
              </label>
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="radio" name="role" value="client_admin" className="size-4 accent-primary" />
                {t('orgs.roles.client_admin')}
              </label>
            </fieldset>
            <SubmitButton>{t('orgs.invite')}</SubmitButton>
          </form>
        </SectionCard>
      )}

      {/* Широкая таблица прокручивается внутри карточки, а не растягивает страницу (проверка интерфейса, U9). relative:
          скрытая подпись столбца действий стоит absolute и без этого выходила за карточку, растягивая страницу на 768. */}
      <Card className="relative min-w-0 overflow-x-auto" data-testid="org-members">
        <CardHeader className="flex flex-col gap-3">
          <SectionTitle>{t('orgs.membersTitle')}</SectionTitle>
          <form method="get" role="search" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="tab" value="people" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor="field-member-q">{t('orgs.memberSearch')}</Label>
              <Input id="field-member-q" name="mq" type="search" maxLength={100} defaultValue={memberQuery} />
            </div>
            <SubmitButton variant="secondary">
              {t('orgs.memberSearchSubmit')}
            </SubmitButton>
          </form>
        </CardHeader>
        {members.length === 0 && (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t(memberQuery ? 'orgs.membersEmpty' : 'orgs.membersNone')}</p>
          </CardContent>
        )}
        <table className="w-full text-sm" hidden={members.length === 0}>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={head}>{t('orgs.memberName')}</th>
              <th scope="col" className={head}>{t('orgs.email')}</th>
              <th scope="col" className={head}>{t('orgs.phone')}</th>
              <th scope="col" className={head}>{t('orgs.role')}</th>
              <th scope="col" className={head}>{t('orgs.source')}</th>
              <th scope="col" className={head}>{t('orgs.memberState')}</th>
              {canManage && (
                <th scope="col" className={head}>
                  <span className="sr-only">{t('orgs.actions')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const toUser = member.role === 'client_admin';
              return (
                <tr key={member.userId} className="h-row border-b border-border last:border-b-0">
                  <td className={`${cell} font-medium`}>
                    {/* Имя ведёт в карточку клиента: его каналы, обращения и звонки (веха C7, CH-52). */}
                    <Link href={`${base}/members/${member.userId}`} className="text-link underline-offset-2 hover:underline" data-member-card={member.userId}>
                      {member.name}
                    </Link>
                  </td>
                  <td className={cell}>{member.email ?? <span className="text-secondary-foreground">{t('orgs.emailNone')}</span>}</td>
                  <td className={`${cell} py-1`} data-member-phone={member.userId}>
                    {canManage ? (
                      <form action={setMemberPhoneAction} className="flex items-center gap-2">
                        <input type="hidden" name="orgId" value={orgId} />
                        <input type="hidden" name="userId" value={member.userId} />
                        <Input
                          name="phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="off"
                          defaultValue={phones.get(member.userId) ?? ''}
                          placeholder={t('orgs.phonePlaceholder')}
                          aria-label={t('orgs.phoneOf', { name: member.name })}
                          className="min-w-48"
                        />
                        <SubmitButton variant="ghost" size="small" aria-label={t('orgs.phoneSaveOf', { name: member.name })}>
                          {t('orgs.phoneSave')}
                        </SubmitButton>
                      </form>
                    ) : (
                      (phones.get(member.userId) ?? <span className="text-secondary-foreground">{t('orgs.phoneNone')}</span>)
                    )}
                  </td>
                  <td className={cell}>{t(`orgs.roles.${member.role}`)}</td>
                  <td className={cell}>{t(`orgs.sources.${member.source}`)}</td>
                  <td className={cell}>{t(`orgs.memberStates.${member.state}`)}</td>
                  {canManage && (
                    <td className={`${cell} py-1`}>
                      <div className="flex justify-end gap-2">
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
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {(membersNext || memberAfter) && (
          <CardContent className="flex flex-wrap gap-4 pt-3">
            {memberAfter && (
              <Link href={`${base}?${new URLSearchParams({ tab: 'people', ...(memberQuery ? { mq: memberQuery } : {}) }).toString()}`} className={link}>
                {t('orgs.membersFirst')}
              </Link>
            )}
            {membersNext && (
              <Link href={`${base}?${new URLSearchParams({ tab: 'people', ...(memberQuery ? { mq: memberQuery } : {}), after: membersNext }).toString()}`} className={link} data-testid="members-next">
                {t('orgs.membersNext')}
              </Link>
            )}
          </CardContent>
        )}
      </Card>

      {canManage && (
        <Card className="relative min-w-0 overflow-x-auto">
          <CardHeader>
            <SectionTitle>{t('orgs.invitationsTitle')}</SectionTitle>
          </CardHeader>
          {invitations.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{t('orgs.invitationsEmpty')}</p>
            </CardContent>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('orgs.email')}</th>
                  <th scope="col" className={head}>{t('orgs.role')}</th>
                  <th scope="col" className={head}>{t('orgs.expires')}</th>
                  <th scope="col" className={head}>{t('orgs.memberState')}</th>
                  <th scope="col" className={head}>
                    <span className="sr-only">{t('orgs.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((invitation) => (
                  <tr key={invitation.invitationId} className="h-row border-b border-border last:border-b-0">
                    <td className={cell}>{invitation.email}</td>
                    <td className={cell}>{t(`orgs.roles.${invitation.role}`)}</td>
                    <td className={cell}>{d.date(invitation.expiresOn)}</td>
                    <td className={cell}>{t(`orgs.invitationStates.${invitation.status}`)}</td>
                    <td className={`${cell} py-1 text-end`}>
                      {invitation.status === 'pending' && (
                        <form action={revokeStaffAction}>
                          <input type="hidden" name="orgId" value={orgId} />
                          <input type="hidden" name="invitationId" value={invitation.invitationId} />
                          <SubmitButton variant="secondary" size="small">
                            {t('orgs.revoke')}
                          </SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </>
  );
}
