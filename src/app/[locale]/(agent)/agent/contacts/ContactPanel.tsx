import { verifiedCallsTx } from '@/modules/hdh/api/contact-calls';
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
  personId,
  orgId,
  ticketId,
  callId,
  collapseScript = false,
}: {
  staff: StaffContext;
  personId?: string;
  orgId: string;
  ticketId?: string;
  callId?: string;
  collapseScript?: boolean;
}) {
  if (!(await inContactScope(staff, orgId))) return null;
  const board = await contactBoard(staff, { orgId, ticketId, callId, personId }, verifiedCallsTx).catch((error) => {
    if (isHdtError(error)) return null;
    throw error;
  });
  if (!board) return null;
  const [t, d] = await Promise.all([getTranslations('agent.ccw'), getDates()]);
  const live = board.contacts.find((c) =>
    callId ? c.callId === callId : c.status === 'open' && (!ticketId || c.channel === 'chat'),
  );
  const query = new URLSearchParams({ orgId, ...(personId ? {personId}:{}), ...(ticketId ? { ticketId } : {}), ...(callId ? { callId } : {}) });
  const embedded =
    live?.status === 'open' && live.ownerId === staff.actor.userId && (ticketId || callId)
      ? await contactBoard(staff, { orgId, id: live.contactId, ticketId, callId }).catch((error) => {
          if (isHdtError(error)) return null;
          throw error;
        })
      : null;
  const item = embedded?.contacts[0];
  const detail = await getTranslations('agent.ccDetail');
  const plus = await getTranslations('agent.ccPlus');
  const tasks = board.tasks.slice(0,5);
  const last = board.contacts.find((c) => c.status === 'closed');
  return (
    <Card className="grid min-w-0 gap-2 p-3 text-sm">
      <div className="flex flex-wrap gap-3">
        {!personId && <TextLink href={'/agent/contacts?' + query.toString()}>{ticketId || callId ? t('start') : t('title')}</TextLink>}
        {live && (
          <TextLink href={'/agent/contacts?id=' + live.contactId}>
            {t(live.goal)} · {t(live.status)}
          </TextLink>
        )}
      </div>
      {embedded && item && item.status === 'open' && item.ownerId === staff.actor.userId && (
        <details key={item.contactId} data-contact-panel open={!collapseScript}>
          <summary className="cursor-pointer rounded-control py-1 font-semibold outline-none hover:text-link focus-visible:ring-2 focus-visible:ring-ring">{detail('inline')}</summary>
          <Conversation ctx={staff} item={item} v={await view(embedded)} />
        </details>
      )}
      {!!board.recent?.total && <p>{plus('ninety')} · {plus('trend',{before:board.recent.previous,after:board.recent.total-board.recent.previous})}
        {' · '}{t('complaint')} {board.recent.complaints} · {plus('unresolved')} {board.recent.unresolved}</p>}
      {personId && <TextLink href={'/agent/contacts?' + query.toString()}>{plus('moreWork')}</TextLink>}
      {!!tasks.length && <h3 className="font-semibold">{plus('attention')}</h3>}
      {tasks.map(task => (
        <TextLink key={task.taskId} href={'/agent/contacts?taskId=' + task.taskId}>
          {task.note} · {t(task.goal)} · {d.dateTime(task.dueOn)} {task.dueOn < d.now && t('overdue')} ·{' '}
          {board.staff.find((s) => s.userId === task.ownerId)?.name ?? t('unassigned')}
        </TextLink>
      ))}
      {last && !ticketId && !callId && (
        <TextLink href={'/agent/contacts?id=' + last.contactId}>
          {d.dateTime(last.startedOn)} · {t(last.channel)} · {t(last.outcome ?? last.status)}
        </TextLink>
      )}
    </Card>
  );
}
