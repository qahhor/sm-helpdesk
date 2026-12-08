import { PRIORITY_TONE, priorityText } from '@/ui/ticket-status';
import { StatusLabel } from './StatusLabel';

// Приоритет обращения меткой (ТЗ 8.11 п. 4, UX-S-06; план U1, решение 7; решение 0298): P1-P4 текстом, P1 и P2
// выделены тоном существующих меток, P3 и P4 серые. Текст без метки (подписи, события): priorityText.

export function PriorityBadge({ priority, className }: { priority: string; className?: string }) {
  const tone = PRIORITY_TONE[priority as keyof typeof PRIORITY_TONE] ?? 'gray';
  return (
    <span data-priority={priority} className={className}>
      <StatusLabel tone={tone}>{priorityText(priority)}</StatusLabel>
    </span>
  );
}
