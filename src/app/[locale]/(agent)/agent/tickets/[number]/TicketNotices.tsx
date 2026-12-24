import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { problemErrorLabel } from '../../queues/bulk-labels';
import { KnowledgeMarkReminder } from './KnowledgeMark';
import type { loadTicketPage, TicketPageSearch } from './loader';
import { PresenceBar } from './PresenceBar';
import { closeOnRequestAction } from './status-actions';
import { TriageBar } from './TriageBar';

// Итоги и полосы над перепиской обращения у сотрудника (вынесены из page.tsx, план HDT1, К10): полоса разбора очереди,
// итог звонка и действия, просьба клиента закрыть, отказ действия и полоса состояния.

type PageData = NonNullable<Awaited<ReturnType<typeof loadTicketPage>>>;

/** Итоги "Позвонить" (веха C6) из адреса: только известные коды. */
const CALL_RESULTS = new Set(['started', 'pbx_off', 'call_unavailable', 'no_extension', 'no_number', 'call_failed', 'call_in_progress', 'not_found', 'already_bound']);

type NoticesProps = {
  staff: StaffContext;
  data: PageData;
  search: TicketPageSearch;
  /** Отметка показа итога из cookie: пересоздаёт сообщение, чтобы второй одинаковый итог подряд снова получил фокус. */
  notice: { id: string } | null;
  when: (date: Date) => string;
};

export async function TicketNotices({ staff, data, search, notice, when }: NoticesProps) {
  const t = await getTranslations('agent');
  const { ticket, canWrite, done, error, changed } = data;
  const markable = canWrite && ticket.status !== 'closed' && ticket.mergedInto === null;
  return (
    <>
      {data.triage && <TriageBar triage={data.triage} search={search} />}
      {search.call && CALL_RESULTS.has(search.call) && <Alert tone={search.call === 'started' ? 'success' : 'danger'}>{t(`calls.result.${search.call}`)}</Alert>}
      {done === 'status' || done === 'sent_resolved' ? (
        // Смена статуса (и "Отправить и решить"): фокус на сообщение, под ним напоминание об отметке знаний (решение 0184).
        <FocusNotice key={notice?.id}>
          <div className="flex flex-col gap-2">
            <Alert tone="success">{t(`ticket.controls.done.${done}`)}</Alert>
            <KnowledgeMarkReminder staff={staff} facts={ticket.facts} canMark={markable} />
          </div>
        </FocusNotice>
      ) : (
        done && <Alert key={notice?.id} tone="success">{t(`ticket.controls.done.${done}`)}</Alert>
      )}
      {/* Клиент попросил закрыть (решение 0317): статус прежний, закрытие разрешёнными переходами одной кнопкой. */}
      {ticket.closeRequestedOn && ticket.status !== 'closed' && (
        <div data-close-request="" className="flex flex-col gap-2 rounded-card border border-border bg-card-soft p-3 tablet:flex-row tablet:items-center tablet:justify-between">
          <p className="text-sm">{t('ticket.closeRequest.text', { time: when(ticket.closeRequestedOn) })}</p>
          {canWrite && (
            <form action={closeOnRequestAction}>
              <input type="hidden" name="number" value={ticket.number} />
              <input type="hidden" name="seen" value={ticket.version} />
              <SubmitButton variant="secondary">
                {t('ticket.closeRequest.close')}
              </SubmitButton>
            </form>
          )}
        </div>
      )}
      {error && (
        <Alert key={notice?.id} tone="danger">
          {error.startsWith('problem_')
            ? problemErrorLabel(t, error.slice('problem_'.length))
            : t.has(`ticket.controls.errors.${error}`)
              ? t(`ticket.controls.errors.${error}`, { holder: ticket.assignee?.name ?? t('ticket.controls.someone') })
              : t('ticket.controls.errors.other')}
          {error === 'changed' && changed && (
            <ul className="list-disc ps-5">
              {changed.newMessages > 0 && <li>{t('ticket.composer.changed.messages', { count: changed.newMessages })}</li>}
              {changed.statusChanged && <li>{t('ticket.composer.changed.status')}</li>}
              {changed.assigneeChanged && <li>{t('ticket.composer.changed.assignee')}</li>}
            </ul>
          )}
        </Alert>
      )}
    </>
  );
}

export async function TicketStateStrip({ ticket, when }: { ticket: PageData['ticket']; when: (date: Date) => string }) {
  const t = await getTranslations('agent');
  // Полоса состояния (план U1, решение 5): отложение, канал отправителя, прошлый визит и кто ещё здесь одной
  // строкой вместо нескольких строк над перепиской.
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground empty:hidden" data-ticket-strip="">
      {ticket.snoozedUntil && <span>{t('ticket.snoozed', { time: when(ticket.snoozedUntil) })}</span>}
      {ticket.snoozeReturned && <StatusLabel tone="orange">{t('ticket.snoozeReturned')}</StatusLabel>}
      {ticket.senderUnconfirmed && (
        // Обращение из мессенджера от опознанного по номеру (веха C1, CH-15): совпал номер, личность не подтверждена.
        <StatusLabel tone="orange">{t(!ticket.guestSender && ['telegram', 'whatsapp'].includes(ticket.source) ? 'ticket.phoneMatched' : 'ticket.senderUnconfirmed')}</StatusLabel>
      )}
      {ticket.guestSender && ticket.senderUnconfirmed && <span className="text-secondary-foreground">{t('ticket.senderUnconfirmedHint')}</span>}
      {ticket.changedSince && <span>{t('ticket.lastVisit', { time: when(ticket.changedSince) })}</span>}
      <PresenceBar
        number={ticket.number}
        live={ticket.mode === 'live'}
        labels={{ viewing: t.raw('ticket.presence.viewing') as string, typing: t.raw('ticket.presence.typing') as string, live: t('chats.live'), clientTyping: t('chats.typing') }}
      />
    </div>
  );
}
