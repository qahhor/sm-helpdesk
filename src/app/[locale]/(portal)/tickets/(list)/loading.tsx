import { TicketsSkeleton } from '../../loading-views';

// Список обращений загружается (решение 0306). Группа (list): граница не накрывает страницу обращения и форму нового.
export default function Loading() {
  return <TicketsSkeleton />;
}
