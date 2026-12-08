import { ticketStatusTone } from '@/ui/ticket-status';
import { StatusLabel } from './StatusLabel';

// Статус обращения меткой (ТЗ 8.2, UX-S-06; план U1, решение 7; решение 0298). Тон один для клиента и сотрудника
// (src/ui/ticket-status.ts), текст свой: сотруднику agent.queues.statuses, клиенту client.tickets.statuses
// ("Ждём клиента" и "Ждём вашего ответа"). Текст передаёт экран: он знает, чьими словами говорить.

export function TicketStatusLabel({ status, label, className }: { status: string; label: string; className?: string }) {
  return (
    <span data-status={status} className={className}>
      <StatusLabel tone={ticketStatusTone(status)}>{label}</StatusLabel>
    </span>
  );
}
