import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { canCreateSolutionFromTicket, solutionOfTicket } from '@/modules/hdk/api/from-ticket';
import type { StaffContext } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { createSolutionAction } from './status-actions';
import { SideBlock } from './SideBlock';

// Решение из обращения на странице сотрудника (план M5, задача 7; UX-W-09, FR-SOL-02): ссылка на выросшее решение
// или кнопка "Создать решение" у решённого и закрытого обращения. Клиент этого блока не видит: страница сотрудника.

export async function SolutionBlock({ staff, ticketId, number, status }: { staff: StaffContext; ticketId: string; number: number; status: string }) {
  const t = await getTranslations('agent.ticket.solution');
  const solution = await solutionOfTicket(staff, ticketId);
  // Кнопка у того, кому createSolutionFromTicket разрешит (веха K2, задача 3, решение 0211).
  const canCreate = (status === 'resolved' || status === 'closed') && (await canCreateSolutionFromTicket(staff));
  if (solution === null && !canCreate) return null;
  return (
    <SideBlock title={t('title')} data-testid="ticket-solution">
      {solution !== null ? (
        <Link href={`/agent/solutions/${solution}`} className="font-semibold text-link underline">
          {t('open', { number: solution })}
        </Link>
      ) : (
        <form action={createSolutionAction} className="flex flex-col gap-2">
          <input type="hidden" name="number" value={number} />
          <p className="text-secondary-foreground">{t('hint')}</p>
          <SubmitButton variant="secondary" className="self-start">
            {t('create')}
          </SubmitButton>
        </form>
      )}
    </SideBlock>
  );
}
