import { notFound } from 'next/navigation';
import { ticketPageExists } from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';

// Наличие обращения проверяется до начала ответа: видно в активной организации или в другой организации пользователя
// (UX-C-06). Чужое, невидимое, несуществующее и испорченный номер: 404. Скелетона загрузки у страницы нет (решение
// 0470, прежде 0306): страница приходит целиком, проверка осталась лёгким чтением перед ней. Страница читает
// обращение и проверяет всё ещё раз.
export default async function TicketLayout({ children, params }: LayoutProps<'/[locale]/tickets/[number]'>) {
  const client = await requireClientActor();
  if (!(await ticketPageExists(client, (await params).number))) notFound();
  return children;
}
