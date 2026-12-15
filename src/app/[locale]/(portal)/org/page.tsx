import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import type { ReactNode } from 'react';
import { orgTicketSummary } from '@/modules/hdt/api';
import { listInvitations, memberOfOrg, pageMembers, requireClientActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { cn } from '@/ui/cn';
import { revokeInvitationAction, setMemberStateAction } from './actions';
import { InviteForm } from './InviteForm';
import { firstParam } from '@/lib/search-params';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.org.title');

const ERRORS = new Set(['already_member', 'member_disabled', 'email_taken', 'invalid_input', 'rate_limited', 'forbidden', 'not_found']);
const DONE = new Set(['invited', 'revoked', 'disabled', 'enabled']);

/** Ячейка таблицы. На телефоне строка таблицы становится карточкой, подпись столбца видна рядом со значением. */
function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <td role="cell" className={cn('tablet:px-3 tablet:py-2', className)}>
      <span className="text-sm text-secondary-foreground tablet:sr-only">{label}: </span>
      {children}
    </td>
  );
}

const rowClass = 'flex flex-col gap-1 border-t border-border px-4 py-3 tablet:table-row tablet:h-row tablet:px-0 tablet:py-0';
/** Метка состояния приглашения: ждёт ответа оранжевым, принято зелёным, остальное серым (холст, ОР3). */
const INVITATION_TONE: Record<string, StatusTone> = { pending: 'orange', accepted: 'green', revoked: 'gray', expired: 'gray' };

/** Буквы аватара участника: первые буквы двух первых слов имени. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toLocaleUpperCase())
    .join('');
}

// Организация клиента (FR-ID-08, FR-ID-13): участники, приглашения, приглашение коллеги.
// Только администратору клиента: остальным страницы нет (404). Данные строго своей организации из актора.
export default async function OrgPage({ searchParams }: PageProps<'/[locale]/org'>) {
  const client = await requireClientActor();
  if (client.actor.orgRole !== 'client_admin') notFound();
  const params = await searchParams;
  // Участники страницами по ключу с поиском по имени (проверка качества, Q20). Негодный ключ: первая страница.
  const memberQuery = firstParam(params.mq)?.trim().slice(0, 100) ?? '';
  const memberAfter = firstParam(params.after) ?? null;
  const [{ members, next: membersNext }, invitations, summary] = await Promise.all([
    pageMembers({ ctx: client }, { q: memberQuery, after: memberAfter }).catch(() => pageMembers({ ctx: client }, { q: memberQuery })),
    listInvitations({ ctx: client }),
    orgTicketSummary(client),
  ]);
  const t = await getTranslations('client.org');
  const ts = await getTranslations('client.tickets.statuses');
  const format = await getFormatter();
  const d = await getClientDates();
  const error = firstParam(params.error);
  const done = firstParam(params.done);
  const confirmId = firstParam(params.confirm);
  // Участник окна подтверждения читается по идентификатору: он может быть не на показанной странице.
  const confirmMember = confirmId ? await memberOfOrg({ ctx: client }, confirmId) : null;
  const confirming = confirmMember && confirmMember.state === 'active' && !confirmMember.isSelf ? confirmMember : null;

  const membersPaging = (membersNext || memberAfter) && (
    <div className="flex flex-wrap gap-4 px-4 pb-3">
      {memberAfter && (
        <Link href={memberQuery ? `/org?mq=${encodeURIComponent(memberQuery)}` : '/org'} className="inline-flex min-h-11 items-center text-link underline underline-offset-2">
          {t('members.first')}
        </Link>
      )}
      {membersNext && (
        <Link
          href={`/org?${new URLSearchParams({ ...(memberQuery ? { mq: memberQuery } : {}), after: membersNext }).toString()}`}
          className="inline-flex min-h-11 items-center text-link underline underline-offset-2"
          data-testid="members-next"
        >
          {t('members.next')}
        </Link>
      )}
    </div>
  );

  // Раскладка по холсту (ОР1-ОР4; план U2, шаг U2-12д; решение 0389, пункт 23): заголовок названием организации, слева
  // участники и приглашения, справа приглашение коллеги и сводка обращений; до 1024 px одной колонкой, сначала участники.
  return (
    <div data-wide className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <PageTitle className="wrap-anywhere">{client.org.name}</PageTitle>
        <p className="text-secondary-foreground">{t('subtitle')}</p>
      </div>

      {error && ERRORS.has(error) && (
        <FocusNotice className="scroll-mt-header">
          <Alert tone="danger">{t(`errors.${error}`)}</Alert>
        </FocusNotice>
      )}
      {done && DONE.has(done) && (
        <FocusNotice className="scroll-mt-header">
          <Alert tone="success">{t(`done.${done}`)}</Alert>
        </FocusNotice>
      )}

      {confirming && (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6">
            <h2 className="text-lg font-semibold">{t('members.confirmTitle', { name: confirming.name })}</h2>
            <p className="text-secondary-foreground">{t('members.confirmText')}</p>
            <div className="flex flex-col gap-3 tablet:flex-row">
              <form action={setMemberStateAction}>
                <input type="hidden" name="userId" value={confirming.userId} />
                <input type="hidden" name="state" value="passive" />
                <SubmitButton variant="danger" className="w-full">
                  {t('members.confirm')}
                </SubmitButton>
              </form>
              <a href="?" className={buttonVariants({ variant: 'secondary' })}>
                {t('members.cancel')}
              </a>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-6 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="overflow-hidden" data-testid="org-members">
            <div className="flex flex-col gap-3 p-4 tablet:flex-row tablet:items-center">
              <h2 className="flex-1 text-lg font-semibold">{t('members.title')}</h2>
              <form method="get" role="search" className="flex gap-2">
                <label htmlFor="field-member-q" className="sr-only">
                  {t('members.search')}
                </label>
                <Input id="field-member-q" name="mq" type="search" maxLength={100} defaultValue={memberQuery} placeholder={t('members.search')} className="min-w-0 flex-1 tablet:w-56" />
                <SubmitButton variant="secondary">
                  {t('members.searchSubmit')}
                </SubmitButton>
              </form>
            </div>
            {members.length === 0 && <p className="border-t border-border p-4 text-secondary-foreground">{t(memberQuery ? 'members.empty' : 'members.none')}</p>}
            <table role="table" className="block w-full tablet:table" hidden={members.length === 0}>
              <thead className="sr-only">
                <tr role="row">
                  <th role="columnheader" scope="col">{t('members.name')}</th>
                  <th role="columnheader" scope="col">{t('members.state')}</th>
                  <th role="columnheader" scope="col">{t('members.actions')}</th>
                </tr>
              </thead>
              <tbody className="block tablet:table-row-group">
                {members.map((member) => (
                  <tr role="row" key={member.userId} className={rowClass}>
                    <td role="cell" className="tablet:py-2 tablet:ps-4">
                      <span className="flex min-w-0 items-center gap-3">
                        <span aria-hidden className="inline-flex size-section-icon shrink-0 items-center justify-center rounded-chip bg-selected text-sm font-semibold text-selected-foreground">
                          {initials(member.name)}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="font-semibold wrap-anywhere">{member.name}</span>
                          <span className="text-sm text-secondary-foreground">
                            {t(`roles.${member.role}`)}
                            {member.isSelf && ` · ${t('members.self')}`}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td role="cell" className="ps-12 tablet:px-3 tablet:py-2">
                      <StatusLabel tone={member.state === 'active' ? 'green' : 'gray'}>{t(`members.${member.state}`)}</StatusLabel>
                    </td>
                    <td role="cell" className="ps-12 pt-1 tablet:px-4 tablet:py-2 tablet:text-end">
                      {!member.isSelf && member.state === 'active' && (
                        // Отключение просит подтверждения: кнопка открывает его на этой же странице.
                        <form method="get">
                          <input type="hidden" name="confirm" value={member.userId} />
                          <SubmitButton variant="secondary">
                            {t('members.disable')}
                          </SubmitButton>
                        </form>
                      )}
                      {!member.isSelf && member.state === 'passive' && (
                        <form action={setMemberStateAction}>
                          <input type="hidden" name="userId" value={member.userId} />
                          <input type="hidden" name="state" value="active" />
                          <SubmitButton variant="secondary">
                            {t('members.enable')}
                          </SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {membersPaging}
          </Card>

          <Card className="overflow-hidden">
            <h2 className="p-4 text-lg font-semibold">{t('invitations.title')}</h2>
            {invitations.length === 0 ? (
              <p className="border-t border-border p-4 text-secondary-foreground">{t('invitations.empty')}</p>
            ) : (
              <table role="table" className="block w-full tablet:table">
                <thead className="sr-only">
                  <tr role="row">
                    <th role="columnheader" scope="col">{t('invitations.email')}</th>
                    <th role="columnheader" scope="col">{t('invitations.role')}</th>
                    <th role="columnheader" scope="col">{t('invitations.expires')}</th>
                    <th role="columnheader" scope="col">{t('invitations.status')}</th>
                    <th role="columnheader" scope="col">{t('members.actions')}</th>
                  </tr>
                </thead>
                <tbody className="block tablet:table-row-group">
                  {invitations.map((invitation) => (
                    <tr role="row" key={invitation.invitationId} className={rowClass}>
                      <Cell label={t('invitations.email')} className="font-medium wrap-anywhere tablet:ps-4">
                        {invitation.email}
                      </Cell>
                      <Cell label={t('invitations.role')} className="text-secondary-foreground">{t(`roles.${invitation.role}`)}</Cell>
                      <Cell label={t('invitations.expires')} className="whitespace-nowrap text-secondary-foreground">{d.date(invitation.expiresOn)}</Cell>
                      <Cell label={t('invitations.status')}>
                        <StatusLabel tone={INVITATION_TONE[invitation.status]}>{t(`invitations.${invitation.status}`)}</StatusLabel>
                      </Cell>
                      <td role="cell" className="pt-1 tablet:px-4 tablet:py-2 tablet:text-end">
                        {invitation.status === 'pending' && (
                          // Отзыв нельзя отменить: ссылка из письма перестаёт работать (план HDU1, часть В).
                          <ConfirmDialog
                            action={revokeInvitationAction}
                            fields={{ invitationId: invitation.invitationId }}
                            triggerVariant="secondary"
                            size="small"
                            labels={{
                              open: t('invitations.revoke'),
                              title: t('invitations.confirmTitle', { email: invitation.email }),
                              text: t('invitations.confirmText'),
                              confirm: t('invitations.confirm'),
                              cancel: t('members.cancel'),
                              close: t('invitations.close'),
                            }}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold">{t('invite.title')}</h2>
            </CardHeader>
            <CardContent>
              <InviteForm
                labels={{
                  email: t('invite.email'),
                  role: t('invite.role'),
                  user: t('roles.client_user'),
                  admin: t('roles.client_admin'),
                  submit: t('invite.submit'),
                  errors: Object.fromEntries([...ERRORS].map((code) => [code, t(`errors.${code}`)])),
                }}
              />
            </CardContent>
          </Card>

          {/* Сводка по обращениям организации (ТЗ 5.1; волна 7, T8): числа по статусам, только своя организация. */}
          <Card data-testid="org-summary">
            <CardHeader>
              <h2 className="text-lg font-semibold">{t('summary.title')}</h2>
              <p className="text-secondary-foreground">{t('summary.total', { total: summary.total, open: summary.open })}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <dl className="grid grid-cols-2 gap-3">
                {(Object.keys(summary.byStatus) as (keyof typeof summary.byStatus)[]).map((status) => (
                  <div key={status} className="flex flex-col gap-1 rounded-card border border-border p-3" data-status={status}>
                    <dt className="text-sm text-secondary-foreground">{ts(status)}</dt>
                    <dd className="text-figure font-semibold tabular-nums">{format.number(summary.byStatus[status])}</dd>
                  </div>
                ))}
              </dl>
              <Link href="/tickets?scope=org" className="self-start font-semibold text-link underline-offset-2 hover:underline">
                {t('summary.open')}
              </Link>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
