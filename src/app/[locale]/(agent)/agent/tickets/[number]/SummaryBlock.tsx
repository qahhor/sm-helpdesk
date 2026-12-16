import { getLocale, getTranslations } from 'next-intl/server';
import { ticketSummary } from '@/modules/hda/api/summary';
import type { StaffContext } from '@/modules/hdu/api';
import { RefreshWhilePending } from '@/ui/components/RefreshWhilePending';
import { AiMark } from '@/ui/components/AiMark';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { summarizeAction } from './ai-actions';
import { SideBlock } from './SideBlock';

// "Сводка переписки" на странице сотрудника (веха CMP1-1, часть Б; решение 0350, поправка 14.3 ТЗ). Блок есть только
// у того, кто ведёт обращения, у открытого обращения с 6 и более публичными сообщениями и у организации с включённой
// AI-обработкой. Сводку пишет модель: пометка "AI, не проверено", клиент её не видит. Новое публичное сообщение делает
// сводку устаревшей: снова кнопка.
export async function SummaryBlock({ staff, ticketId, number }: { staff: StaffContext; ticketId: string; number: number }) {
  const locale = await getLocale();
  const view = await ticketSummary(staff, { ticketId, locale: ['ru', 'uz', 'en'].includes(locale) ? locale : 'ru' });
  if (!view.canRequest) return null;
  const t = await getTranslations('agent.ticket.chatSummary');
  const current = view.current;
  const button = (label: string) => (
    <form action={summarizeAction}>
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="ticketId" value={ticketId} />
      <SubmitButton variant="secondary" size="small">
        {label}
      </SubmitButton>
    </form>
  );
  return (
    <SideBlock title={t('title')} data-testid="chat-summary">
      {current?.status === 'ready' && current.summary ? (
        <div className="flex flex-col gap-2" data-summary-ready="">
          <span className="flex flex-wrap items-center gap-2">
            <AiMark label={t('unverified')} />
            <span className="text-xs text-secondary-foreground">{t('hint')}</span>
          </span>
          <dl className="flex flex-col gap-1">
            <dt className="font-semibold">{t('asks')}</dt>
            <dd>{current.summary.asks}</dd>
            <dt className="font-semibold">{t('done')}</dt>
            <dd>{current.summary.done || t('none')}</dd>
            <dt className="font-semibold">{t('open')}</dt>
            <dd>
              {current.summary.open.length === 0 ? (
                t('none')
              ) : (
                <ul className="list-disc ps-4">
                  {current.summary.open.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
        </div>
      ) : current?.status === 'pending' ? (
        <p className="text-secondary-foreground" data-summary-pending="" role="status">
          {t('pending')}
          {/* Готовая сводка появляется сама (HDA1, часть Ж): страница обновляется, пока сводка готовится. */}
          <RefreshWhilePending />
        </p>
      ) : (
        <div className="flex flex-col items-start gap-1">
          {current?.status === 'failed' && <p className="text-secondary-foreground">{t('failed')}</p>}
          {button(t('button'))}
        </div>
      )}
    </SideBlock>
  );
}
