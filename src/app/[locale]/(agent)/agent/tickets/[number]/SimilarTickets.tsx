import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { similarTicketsFor, type TicketFacts } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { SideBlock } from './SideBlock';

// "Похожие обращения" на странице обращения сотрудника (волна 9, задача 2; FR-AG-05, образец 8.4; решение 7 плана W9):
// та же сигнатура ошибки, затем тот же модуль с общими словами темы, не больше 5. Список считает модуль обращений под
// актором сотрудника. Тема выводится как текст. Похожих нет: карточки нет, как у связанных решений.

// Сведения обращения приходят со страницы: блок не перечитывает обращение (аудит удобства 06.12.2026, П3; решение 0319).
export async function SimilarTickets({ staff, facts }: { staff: StaffContext; facts: TicketFacts }) {
  const items = await similarTicketsFor(staff, facts);
  if (items.length === 0) return null;
  const [t, statuses, d] = await Promise.all([getTranslations('agent.ticket.similar'), getTranslations('agent.queues.statuses'), getDates()]);
  return (
    <SideBlock title={t('title')} data-testid="similar-tickets">
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.number} className="flex flex-col items-start gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <TicketRef number={item.number} />
              <TicketStatusLabel status={item.status} label={statuses.has(item.status) ? statuses(item.status) : item.status} />
            </span>
            <span className="break-words">{item.title}</span>
            <span className="flex flex-wrap gap-2 text-xs text-secondary-foreground">
              {item.orgName && <span>{item.orgName}</span>}
              <span>{t('created', { date: d.date(item.createdOn) })}</span>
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
    </SideBlock>
  );
}
