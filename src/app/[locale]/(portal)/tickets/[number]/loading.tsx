import { TicketSkeleton } from '../../loading-views';

// Обращение загружается (решение 0306). "Не найдено" решает раскладка выше этой границы: код 404 сохраняется.
export default function Loading() {
  return <TicketSkeleton />;
}
