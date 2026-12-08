import { notFound } from 'next/navigation';
import { ticketPageExists } from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';

// Страница обращения со скелетоном загрузки (решение 0306). Внутри границы загрузки ответ уже начал передаваться, и
// "не найдено" пришло бы с кодом 200 (как у организации, org/layout.tsx). Поэтому наличие проверяется здесь, выше
// неё: обращение видно в активной организации или в другой организации пользователя (UX-C-06). Чужое, невидимое,
// несуществующее и испорченный номер: 404. Страница читает обращение и проверяет всё ещё раз.
export default async function TicketLayout({ children, params }: LayoutProps<'/[locale]/tickets/[number]'>) {
  const client = await requireClientActor();
  if (!(await ticketPageExists(client, (await params).number))) notFound();
  return children;
}
