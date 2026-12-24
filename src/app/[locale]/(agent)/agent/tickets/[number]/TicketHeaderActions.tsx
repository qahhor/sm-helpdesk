import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { STAFF_RESOLUTION_TYPES, TRANSFER_REASONS } from '@/modules/hdt/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { DisclosureMenu } from '@/ui/components/DisclosureMenu';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { callFromTicketAction } from '../../calls/actions';
import { inviteSenderAction, snoozeAction, statusAction, takeAction } from './status-actions';
import type { loadTicketPage } from './loader';
import { MergeDialog } from './MergeDialog';
import { ReturnDialog } from './ReturnDialog';
import { SnoozeControl } from './SnoozeControl';
import { primaryTicketAction, statusMenuTransitions } from './ticket-layout';
import { TicketActionForm } from './TicketActionForm';
import { TransferDialog } from './TransferDialog';
import { Checkbox } from '@/ui/components/checkbox';

// Действия в шапке обращения сотрудника (план U1, решение 5; аудит 08.12.2026, Н-01; решение 0300): одна основная
// кнопка по ситуации ("Взять себе" или "Решено"), меню "Статус", "Передать" и меню "Ещё" (отложить, объединить,
// вернуть на первую линию, позвонить, пригласить отправителя, журнал аудита). Каждая кнопка видна, только если
// действие разрешено: права и переходы те же, что у прежней карточки "Действия" и блока "Работа", проверяет их
// по-прежнему модуль обращений. Формы обычные: меню раскрываются и отправляют без скриптов.

type PageData = NonNullable<Awaited<ReturnType<typeof loadTicketPage>>>;

type Props = {
  data: PageData;
  role: string;
  canTake: boolean;
  canCall: boolean;
  transitions: string[];
  statusName: (status: string) => string;
  when: (date: Date) => string;
};

const fieldLabel = 'text-xs font-medium text-secondary-foreground';

export async function TicketHeaderActions({ data, role, canTake, canCall, transitions, statusName, when }: Props) {
  const t = await getTranslations('agent');
  const { ticket, canWrite, canTransfer, canReturn, salesMove } = data;
  const primary = primaryTicketAction({ canTake, transitions });
  const menu = statusMenuTransitions(transitions, primary);
  const open = ticket.status !== 'closed' && ticket.mergedInto === null;
  const hidden = (
    <>
      <input type="hidden" name="number" value={ticket.number} />
      {/* Версия обращения, которую видит сотрудник: действие со старой страницы не выполняется молча (FR-AG-12). */}
      <input type="hidden" name="seen" value={ticket.version} />
    </>
  );
  const publish = (
    // Решение из обращения (план M5, задача 7; S5): черновик готовит модель, публикует сотрудник.
    <label className="flex items-start gap-2 text-sm">
      <Checkbox name="publishSolution" className="mt-0.5" />
      <span>
        <span className="font-medium">{t('ticket.controls.publishSolution')}</span>
        <span className="block text-xs text-secondary-foreground">{t('ticket.controls.publishSolutionHint')}</span>
      </span>
    </label>
  );
  // Форма итога одна на странице: в кнопке "Решено" или в меню "Статус" (statusMenuTransitions).
  const resolveForm = transitions.includes('resolved') ? (
    <TicketActionForm action={statusAction} deferred className="flex flex-col gap-2" data-resolve-form="">
      {hidden}
      <input type="hidden" name="to" value="resolved" />
      <label htmlFor="ctl-resolution" className={fieldLabel}>
        {t('ticket.controls.resolution')}
      </label>
      <Select id="ctl-resolution" name="resolution" defaultValue="" required>
        <option value="" disabled>
          {t('ticket.controls.resolutionHint')}
        </option>
        {STAFF_RESOLUTION_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(`ticket.controls.resolutions.${type}`)}
          </option>
        ))}
      </Select>
      <label htmlFor="ctl-version" className={fieldLabel}>
        {t('ticket.controls.version')}
      </label>
      <Input id="ctl-version" name="version" maxLength={50} placeholder="5.12.3" />
      {publish}
      <SubmitButton className="self-start">
        {t('ticket.header.resolveSubmit')}
      </SubmitButton>
    </TicketActionForm>
  ) : null;

  // Пункты меню "Ещё" группами; пустых групп нет.
  const more: { key: string; node: ReactNode }[] = [];
  if (canWrite)
    more.push({
      key: 'snooze',
      node: (
        <SnoozeControl
          number={ticket.number}
          seen={ticket.version}
          snoozed={ticket.snoozedUntil !== null}
          action={snoozeAction}
          labels={{
            field: t('ticket.controls.snooze'),
            presets: {
              hour: t('ticket.controls.snoozePresets.hour'),
              tomorrow: t('ticket.controls.snoozePresets.tomorrow'),
              monday: t('ticket.controls.snoozePresets.monday'),
              custom: t('ticket.controls.snoozePresets.custom'),
            },
            until: t('ticket.controls.snoozeUntil'),
            submit: t('ticket.controls.snoozeApply'),
            clear: t('ticket.controls.unsnooze'),
          }}
        />
      ),
    });
  const lineActions: ReactNode[] = [];
  if (canWrite && ticket.status !== 'closed')
    lineActions.push(
      <MergeDialog
        key="merge"
        number={ticket.number}
        triggerClassName="w-full justify-start"
        labels={{
          open: t('ticket.merge.open'),
          title: t('ticket.merge.title'),
          text: t('ticket.merge.text'),
          into: t('ticket.merge.into'),
          cancel: t('ticket.transfer.cancel'),
          submit: t('ticket.merge.submit'),
          close: t('ticket.transfer.close'),
        }}
      />,
    );
  if (canReturn)
    lineActions.push(
      <ReturnDialog
        key="return"
        number={ticket.number}
        triggerClassName="w-full justify-start"
        labels={{
          open: t('ticket.return.open'),
          title: t('ticket.return.title'),
          explanation: t('ticket.return.explanation'),
          cancel: t('ticket.transfer.cancel'),
          submit: t('ticket.return.submit'),
          close: t('ticket.transfer.close'),
        }}
      />,
    );
  if (salesMove)
    lineActions.push(
      <ReturnDialog
        key="sales"
        number={ticket.number}
        salesTo={salesMove}
        triggerClassName="w-full justify-start"
        labels={{
          open: t(`ticket.salesMove.${salesMove}.open`),
          title: t(`ticket.salesMove.${salesMove}.title`),
          explanation: t(`ticket.salesMove.${salesMove}.explanation`),
          cancel: t('ticket.transfer.cancel'),
          submit: t(`ticket.salesMove.${salesMove}.submit`),
          close: t('ticket.transfer.close'),
        }}
      />,
    );
  if (lineActions.length > 0) more.push({ key: 'line', node: <div className="flex flex-col gap-1">{lineActions}</div> });
  // Звонок клиенту одним нажатием (веха C6, CH-51): АТС звонит на внутренний номер сотрудника, затем клиенту.
  if (canCall && open)
    more.push({
      key: 'call',
      node: (
        <form action={callFromTicketAction} className="flex flex-col gap-1" data-call-from-ticket="">
          <input type="hidden" name="number" value={ticket.number} />
          <SubmitButton variant="secondary" className="w-full justify-start">
            {t('calls.callClient')}
          </SubmitButton>
          <span className="text-xs text-muted-foreground">{t('calls.callClientHint')}</span>
        </form>
      ),
    });
  // "Пригласить отправителя" (решения 13 и 15 вехи M4): гостю на адрес из письма в организацию обращения.
  if (ticket.guestSender && canWrite)
    more.push({
      key: 'invite',
      node: (
        <form action={inviteSenderAction}>
          <input type="hidden" name="number" value={ticket.number} />
          <SubmitButton variant="secondary" className="w-full justify-start">
            {t('ticket.inviteSender')}
          </SubmitButton>
        </form>
      ),
    });
  // Журнал аудита по обращению видит только администратор (находка А3, решение 0290).
  if (role === 'admin')
    more.push({
      key: 'audit',
      node: (
        <Link href={`/agent/settings/audit?object=${ticket.ticketId}&reads=show`} className="px-1 text-link underline-offset-2 hover:underline" data-audit-history="">
          {t('ticket.auditHistory')}
        </Link>
      ),
    });

  // На узком экране меню выравнивается по краю всей группы, у первой кнопки слева для него нет места.
  return (
    <div
      data-ticket-actions=""
      className="flex max-w-full flex-wrap items-center gap-2 empty:hidden
        max-laptop:relative max-laptop:min-w-72 max-laptop:[&>details]:static
        max-laptop:[&>details>div]:max-h-96 max-laptop:[&>details>div]:max-w-full max-laptop:[&>details>div]:overflow-y-auto
        max-tablet:gap-1 max-tablet:[&>details>summary]:gap-1 max-tablet:[&>details>summary]:px-1.5 max-tablet:[&>details>summary]:text-xs
        max-tablet:[&>button]:px-1.5 max-tablet:[&>button]:text-xs max-tablet:[&>form>button]:px-1.5 max-tablet:[&>form>button]:text-xs
        max-tablet:[&>details>summary>svg]:size-3 max-tablet:[&>details[data-menu=more]>summary>svg]:hidden
        max-tablet:[&>details[data-menu=more]>summary]:min-w-11"
    >
      {primary === 'take' && (
        // Итог по ответу действия, до перечитывания страницы (план IMP2, решение 4).
        <TicketActionForm action={takeAction}>
          <input type="hidden" name="number" value={ticket.number} />
          <SubmitButton>{t('ticket.controls.take')}</SubmitButton>
        </TicketActionForm>
      )}
      {primary === 'resolve' && (
        <DisclosureMenu name="resolve" label={t('ticket.header.resolve')} variant="primary">
          {resolveForm}
        </DisclosureMenu>
      )}
      {menu.length > 0 && (
        <DisclosureMenu name="status" label={t('ticket.controls.status')}>
          {menu.some((to) => to !== 'resolved') && (
            <TicketActionForm action={statusAction} deferred className="flex flex-col gap-1" aria-label={t('ticket.controls.changeStatus')}>
              {hidden}
              {menu
                .filter((to) => to !== 'resolved')
                .map((to) => (
                  <SubmitButton key={to} name="to" value={to} variant="ghost" className="w-full justify-start">
                    <TicketStatusLabel status={to} label={statusName(to)} />
                  </SubmitButton>
                ))}
              {menu.includes('closed') && publish}
            </TicketActionForm>
          )}
          {menu.includes('resolved') && <div className="flex flex-col gap-2 border-t border-border pt-2 first:border-t-0 first:pt-0">{resolveForm}</div>}
        </DisclosureMenu>
      )}
      {canTransfer && (
        <TransferDialog
          number={ticket.number}
          triggerLabel={t('ticket.header.transfer')}
          reasons={TRANSFER_REASONS.map((value) => ({ value, label: t(`ticket.transfer.reasons.${value}`) }))}
          hasGuide={!!data.playbook}
          labels={{
            open: t('ticket.transfer.open'),
            title: t('ticket.transfer.title'),
            reason: t('ticket.transfer.reason'),
            reasonHint: t('ticket.transfer.reasonHint'),
            noPlaybook: t('ticket.transfer.noPlaybook'),
            playbooksLink: t('ticket.transfer.playbooksLink'),
            checked: t('ticket.transfer.checked'),
            needed: t('ticket.transfer.needed'),
            deadline:
              !ticket.sla.firstRespondedOn && ticket.sla.firstResponseDueOn
                ? t('ticket.transfer.deadlineReply', { time: when(ticket.sla.firstResponseDueOn) })
                : ticket.sla.resolutionDueOn
                  ? t('ticket.transfer.deadlineResolution', { time: when(ticket.sla.resolutionDueOn) })
                  : t('ticket.transfer.deadlineNone'),
            cancel: t('ticket.transfer.cancel'),
            submit: t('ticket.transfer.submit'),
            close: t('ticket.transfer.close'),
            memoTitle: t('aiStaff.memoTitle'),
            memoMark: t('aiStaff.mark'),
            memoHint: t('aiStaff.memoHint'),
          }}
          agentMemo={ticket.agentMemo?.body ?? null}
        />
      )}
      {more.length > 0 && (
        <DisclosureMenu name="more" label={t('ticket.header.more')} panelClassName="gap-0">
          {more.map((item) => (
            <div key={item.key} className="border-t border-border py-2 first:border-t-0 first:pt-0 last:pb-0" data-more={item.key}>
              {item.node}
            </div>
          ))}
        </DisclosureMenu>
      )}
    </div>
  );
}
