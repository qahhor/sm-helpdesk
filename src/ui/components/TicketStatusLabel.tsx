import { ticketStatusTone } from '@/ui/ticket-status';
import { cn } from '@/ui/cn';
import { StatusLabel } from './StatusLabel';

// Статус обращения меткой (ТЗ 8.2, UX-S-06; план U1, решение 7; решение 0298). Тон один для клиента и сотрудника
// (src/ui/ticket-status.ts), текст свой: сотруднику agent.queues.statuses, клиенту client.tickets.statuses
// ("Ждём клиента" и "Ждём вашего ответа"). Текст передаёт экран: он знает, чьими словами говорить.

const FILLS = {
  green: 'bg-label-green-bg',
  orange: 'bg-label-orange-bg',
  purple: 'bg-label-purple-bg',
  blue: 'bg-label-blue-bg',
  teal: 'bg-label-teal-bg',
  gray: 'bg-label-gray-bg',
  danger: 'bg-destructive-bg',
};

export function TicketStatusLabel({ status, label, className }: { status: string; label: string; className?: string }) {
  const tone = ticketStatusTone(status);
  return (
    <span data-status={status} className={className}>
      <StatusLabel tone={tone} className={cn(FILLS[tone], 'max-w-full gap-1.5 whitespace-normal border-transparent py-1 dark:border-current')}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-chip bg-current" />
        {label}
      </StatusLabel>
    </span>
  );
}
