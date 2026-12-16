import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { ticketCallMedia } from '@/modules/hdh/api/recordings';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';

// Записи и расшифровки звонков обращения (веха C7; ТЗ 19.11, 19.14; решение 0273): звонки этого обращения, у которых
// есть запись или расшифровка, ссылками на страницу звонка. Ни ссылок АТС, ни текста расшифровки здесь нет: текст
// открывается на странице звонка с записью в журнале аудита. Настройки выключены или звонков нет: блока нет.

export async function CallMediaBlock({ staff, ticketId }: { staff: StaffContext; ticketId: string }) {
  const items = await ticketCallMedia(staff, ticketId);
  if (items.length === 0) return null;
  const t = await getTranslations('agent.calls');
  const d = await getDates();
  return (
    <Card data-ticket-call-media="">
      <CardContent className="flex flex-col gap-2 pt-6">
        <h2 className="text-base font-semibold">{t('media.ticketBlock')}</h2>
        <ul className="flex flex-col divide-y divide-border text-sm">
          {items.map((item) => (
            <li key={item.callId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {t('media.row', { direction: t(`direction.${item.direction}`), time: d.dateTime(item.startedOn) })}
              </span>
              {/* Видимый текст ссылки входит в её имя, время звонка только дополнением для чтения с экрана (WCAG 2.5.3). */}
              <Link href={`/agent/calls/${item.callId}`} className="text-link underline-offset-2 hover:underline">
                {item.transcript ? t(`media.states.${item.transcript}`) : t('media.hasRecording')}
                <span className="sr-only">{t('media.rowContext', { time: d.dateTime(item.startedOn) })}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
