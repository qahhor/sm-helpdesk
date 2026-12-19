import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { StaffContext } from '@/modules/hdc/api';
import { contactBoard, inContactScope, isHdtError } from '@/modules/hdt/api/contacts';
import { Conversation } from './Conversation';
import { view } from './view';
import { Card } from '@/ui/components/card';
import { TextLink } from '@/ui/components/TextLink';

export async function ContactPanel({
  staff,
  orgId,
  ticketId,
  callId,
}: {
  staff: StaffContext;
  orgId: string;
  ticketId?: string;
  callId?: string;
}) {
  if (!(await inContactScope(staff, orgId))) return null;
  const board = await contactBoard(staff, { orgId, ticketId, callId }).catch((error) => {
    if (isHdtError(error)) return null;
    throw error;
  });
  if (!board) return null;
  const [t, d] = await Promise.all([getTranslations('agent.ccw'), getDates()]);
  const live = board.contacts.find((c) =>
    callId ? c.callId === callId : c.status === 'open' && (!ticketId || c.channel === 'chat'),
  );
  const query = new URLSearchParams({ orgId, ...(ticketId ? { ticketId } : {}), ...(callId ? { callId } : {}) });
  const embedded =
    live?.status === 'open' && live.ownerId === staff.actor.userId && (ticketId || callId)
      ? await contactBoard(staff, { orgId, id: live.contactId, ticketId, callId }).catch((error) => {
          if (isHdtError(error)) return null;
          throw error;
        })
      : null;
  const item = embedded?.contacts[0];
  const detail = await getTranslations('agent.ccDetail');
  const task = board.tasks[0];
  const last = board.contacts.find((c) => c.status === 'closed');
  return (
    <Card className="grid min-w-0 gap-2 p-3 text-sm">
      <div className="flex flex-wrap gap-3">
        <TextLink href={'/agent/contacts?' + query.toString()}>{ticketId || callId ? t('start') : t('title')}</TextLink>
        {live && (
          <TextLink href={'/agent/contacts?id=' + live.contactId}>
            {t(live.goal)} · {t(live.status)}
          </TextLink>
        )}
      </div>
      {embedded && item && item.status === 'open' && item.ownerId === staff.actor.userId && (
        <details key={item.contactId} data-contact-panel open>
          <summary className="cursor-pointer font-semibold">{detail('inline')}</summary>
          <Conversation ctx={staff} item={item} v={await view(embedded)} />
        </details>
      )}
      {task && (
        <TextLink href={'/agent/contacts?taskId=' + task.taskId}>
          {t(task.goal)} · {d.dateTime(task.dueOn)} ·{' '}
          {board.staff.find((s) => s.userId === task.ownerId)?.name ?? t('unassigned')}
        </TextLink>
      )}
      {last && !ticketId && !callId && (
        <TextLink href={'/agent/contacts?id=' + last.contactId}>
          {d.dateTime(last.startedOn)} · {t(last.channel)} · {t(last.outcome ?? last.status)}
        </TextLink>
      )}
    </Card>
  );
}
