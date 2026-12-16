import { getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { saveWhatsAppConsentAction, startWhatsAppLinkAction, unlinkWhatsAppAction } from './actions';

// WhatsApp в профиле клиента (веха C5; ТЗ 19.14 "Профиль > Каналы связи", CH-16, CH-35; план C5, решения 2 и 7):
// состояние привязки, привязка кодом через wa.me, отвязка одним нажатием и согласие на уведомления в WhatsApp.

export async function WhatsAppSection({
  own,
  consent,
  status,
}: {
  own: { number: string; verified: 'linked' | 'phone_match' | 'none'; verifiedOn: Date } | null;
  consent: boolean;
  status: string | null;
}) {
  const t = await getTranslations('client.settings.whatsapp');
  const d = await getClientDates();
  const linked = own && own.verified !== 'none';
  return (
    <Card id="whatsapp" data-whatsapp-profile="">
      <CardHeader>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-secondary-foreground">{t('intro')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {status === 'unlinked' && <Alert tone="success">{t('unlinkedDone')}</Alert>}
        {status === 'consent' && <Alert tone="success">{t('consentSaved')}</Alert>}
        {(status === 'unavailable' || status === 'rate_limited') && <Alert tone="danger">{t(`errors.${status}`)}</Alert>}
        <p data-whatsapp-state={own?.verified ?? 'none'}>
          {!linked ? t('notLinked') : own.verified === 'linked' ? t('linked', { number: `+${own.number}`, date: d.date(own.verifiedOn) }) : t('phoneMatch', { number: `+${own.number}` })}
        </p>
        <div className="flex flex-wrap gap-2">
          {own?.verified !== 'linked' && (
            <form action={startWhatsAppLinkAction} className="flex flex-col gap-1">
              <Button type="submit" size="small" className="self-start" aria-describedby="wa-link-hint">
                {t('link')}
              </Button>
              <p id="wa-link-hint" className="text-xs text-muted-foreground">
                {t('linkHint')}
              </p>
            </form>
          )}
          {linked && (
            <form action={unlinkWhatsAppAction}>
              <Button type="submit" size="small" variant="secondary">
                {t('unlink')}
              </Button>
            </form>
          )}
        </div>
        <form action={saveWhatsAppConsentAction} className="flex flex-col gap-2 border-t border-border pt-3">
          <label className="inline-flex min-h-control items-center gap-3 text-sm">
            <Checkbox name="consent" defaultChecked={consent && Boolean(linked)} disabled={!linked} aria-describedby="wa-consent-hint" />
            {t('consent')}
          </label>
          <p id="wa-consent-hint" className="text-xs text-muted-foreground">
            {linked ? t('consentHint') : t('consentNeedsLink')}
          </p>
          {linked && (
            <Button type="submit" size="small" variant="secondary" className="self-start">
              {t('consentSave')}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
