import { getFormatter, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { similarTickets } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { STATUS_TONE } from '@/ui/ticket-status';

// "Похожие обращения" на странице обращения сотрудника (волна 9, задача 2; FR-AG-05, образец 8.4; решение 7 плана W9):
// та же сигнатура ошибки, затем тот же модуль с общими словами темы, не больше 5. Список считает модуль обращений под
// актором сотрудника. Тема выводится как текст. Похожих нет: карточки нет, как у связанных решений.

export async function SimilarTickets({ staff, ticketId }: { staff: StaffContext; ticketId: string }) {
  const items = await similarTickets(staff, { ticketId });
  if (items.length === 0) return null;
  const [t, statuses, format] = await Promise.all([getTranslations('agent.ticket.similar'), getTranslations('agent.queues.statuses'), getFormatter()]);
  return (
    <Card data-testid="similar-tickets">
      <CardContent className="flex flex-col gap-2 pt-6 text-sm">
        <h2 className="text-xs font-medium text-secondary-foreground">{t('title')}</h2>
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.number} className="flex flex-col items-start gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <Link href={`/agent/tickets/SUP-${item.number}`} className="font-semibold text-link underline">
                  SUP-{item.number}
                </Link>
                <StatusLabel tone={STATUS_TONE[item.status] ?? 'gray'}>{statuses.has(item.status) ? statuses(item.status) : item.status}</StatusLabel>
              </span>
              <span className="break-words">{item.title}</span>
              <span className="flex flex-wrap gap-2 text-xs text-secondary-foreground">
                {item.orgName && <span>{item.orgName}</span>}
                <span>{t('created', { date: format.dateTime(item.createdOn, { dateStyle: 'medium' }) })}</span>
              </span>
              {(item.signatureMatch || item.sameOrg) && (
                <span className="flex flex-wrap gap-2 text-xs font-semibold text-secondary-foreground">
                  {item.signatureMatch && <span>{t('sameError')}</span>}
                  {item.sameOrg && <span>{t('sameOrg')}</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
