import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { SuppressionRow } from '@/modules/hdn/api/mail-settings';
import { Card, CardContent } from '@/ui/components/card';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { unsuppressAction } from './actions';

// Адреса, которые не принимают письма (план HDN1, часть Е; решение 0562): постоянный отказ сервера получателя или
// жалоба на спам. Письма на них не уходят. "Снова отправлять письма" снимает адрес (свежий вход, журнал аудита).

export async function Suppressions({ rows }: { rows: SuppressionRow[] }) {
  const t = await getTranslations('agent.settings.mail.suppressed');
  const d = await getDates();
  return (
    <section aria-labelledby="mail-suppressed" className="flex flex-col gap-3" data-mail-suppressed="">
      <SectionTitle id="mail-suppressed">{t('title')}</SectionTitle>
      <p className="text-secondary-foreground">{t('intro')}</p>
      <Card>
        <CardContent className="pt-6">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border" aria-label={t('title')}>
              {rows.map((row) => (
                <li key={row.address} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span>
                      <span className="break-all font-semibold">{row.address}</span>{' '}
                      <span className="text-muted-foreground">{t('since', { time: d.date(row.createdOn) })}</span>
                    </span>
                    <span className="wrap-anywhere text-secondary-foreground">
                      {t(`reasons.${row.reason}`)}
                      {row.detail ? `: ${row.detail}` : ''}
                    </span>
                  </span>
                  <form action={unsuppressAction}>
                    <input type="hidden" name="address" value={row.address} />
                    <SubmitButton variant="secondary" size="small">
                      {t('remove')}
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
