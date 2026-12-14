import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { queueReturnHref, readQueueLocation, triageTicketHref } from '@/modules/hdt/api';
import { buttonVariants } from '@/ui/components/button';
import type { TicketPageSearch } from './loader';

/**
 * Полоса режима разбора очереди (CR-9 разбора Crisp, решение 0529): какая очередь, сколько в ней осталось, "Пропустить"
 * (следующее обращение без действия) и "Завершить разбор" (назад в очередь). "Отправить и к следующему" оставляет режим
 * включённым. Каждое действие с обращением пишет журнал аудита, как без режима.
 */
export async function TriageBar({ triage, search }: { triage: { queue: string; next: number | null; remaining: number | null }; search: TicketPageSearch }) {
  const t = await getTranslations('agent');
  const location = readQueueLocation(search, 'mine');
  return (
    <nav aria-label={t('ticket.triage.label')} data-triage="" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-border bg-card-soft p-3 text-sm">
      <span className="font-medium">{t('ticket.triage.title', { queue: t(`queues.names.${triage.queue as 'new'}`) })}</span>
      {triage.remaining !== null && <span data-triage-remaining="">{t('ticket.triage.remaining', { count: triage.remaining })}</span>}
      <span className="flex flex-wrap gap-2 tablet:ms-auto">
        {triage.next !== null && (
          <Link href={triageTicketHref(triage.next, location)} className={buttonVariants({ variant: 'secondary', size: 'small' })} data-triage-skip="">
            {t('ticket.triage.skip')}
          </Link>
        )}
        <Link href={queueReturnHref(search)} className={buttonVariants({ variant: 'ghost', size: 'small' })}>
          {t('ticket.triage.exit')}
        </Link>
      </span>
    </nav>
  );
}
