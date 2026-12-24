import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { StaffContext } from '@/modules/hdu/api';
import { readBuiltinBlock } from '@/modules/hdt/api/builtin-rules';
import { Card, CardContent, CardHeader } from '@/ui/components/card';

// Блок "Встроено в портал" на экране "Правила" (веха CA, поток В; FR-AUTO-12, решение 0296 ответ 2, решение 0313):
// напоминание клиенту, автозакрытие решённого и ждущего ответа клиента, подсветка перед сроком SLA. Только чтение:
// название, что делает, текущий срок из настроек и ссылка на экран, где срок меняется. Полей ввода и кнопок нет, чтобы
// администратор не завёл второе, спорящее с ними правило, не зная о встроенном.

const TIMINGS_HREF = '/agent/settings/sla#sla-timings';
const SLA_HREF = '/agent/settings/sla';

export async function BuiltinRules({ staff }: { staff: StaffContext }) {
  const t = await getTranslations('agent.settings.rules.builtinBlock');
  const block = await readBuiltinBlock(staff);
  const days = (count: number) => t('days', { days: count });
  const items = [
    { key: 'reminder', text: t('items.reminder.text', { days: days(block.waitingReminderDays) }), href: TIMINGS_HREF },
    { key: 'autocloseResolved', text: t('items.autocloseResolved.text', { days: days(block.autocloseResolvedDays) }), href: TIMINGS_HREF },
    { key: 'autocloseWaiting', text: t('items.autocloseWaiting.text', { days: days(block.autocloseWaitingDays) }), href: TIMINGS_HREF },
    { key: 'slaSoon', text: t('items.slaSoon.text', { percent: block.soonPercent, notice: block.soonNotice ? 'on' : 'off' }), href: SLA_HREF },
  ] as const;
  return (
    <Card className="@container" data-builtin-block>
      <CardHeader>
        <h2 id="builtin-block-title" className="text-lg font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-secondary-foreground">{t('intro')}</p>
      </CardHeader>
      <CardContent>
        <ul aria-labelledby="builtin-block-title" className="grid gap-3 @2xl:grid-cols-2">
          {items.map(({ key, text, href }) => {
            const name = t(`items.${key}.name`);
            return (
              <li key={key} data-builtin={key} className="flex min-w-0 flex-col gap-2 rounded-control border border-border p-3">
                <p className="font-semibold">{name}</p>
                <p className="grow text-sm text-secondary-foreground">{text}</p>
                <Link href={href} className="self-start text-sm text-link underline underline-offset-2" aria-label={t(key === 'slaSoon' ? 'openSlaOf' : 'changeOf', { name })}>
                  {t(key === 'slaSoon' ? 'openSla' : 'change')}
                </Link>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
