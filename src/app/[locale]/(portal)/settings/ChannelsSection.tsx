import { getLocale, getTranslations } from 'next-intl/server';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Alert } from '@/ui/components/alert';
import { Button, buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { removePhoneAction, unlinkTelegramAction } from './actions';

/**
 * Раздел профиля "Telegram" (FR-ID-14, решение 0018): привязка аккаунта для уведомлений и запасного входа через бота.
 * Человек заблокировал бота: раздел говорит об этом и предлагает привязать снова (решение 5 вехи M4b).
 * Показывается, только когда бот включён. Привязка открывает бота в новой вкладке: профиль остаётся открытым.
 */
export async function ChannelsSection({
  link,
  phone,
  status,
}: {
  link: { displayName: string; linkedOn: Date; blocked: boolean } | null;
  /** Номер телефона учётной записи (веха C1, CH-08, CH-16): из Telegram или записан поддержкой. */
  phone: { phone: string; fromMessenger: boolean } | null;
  status?: string;
}) {
  const t = await getTranslations('client.settings.channels');
  const locale = (await getLocale()) as Locale;
  return (
    <Card id="telegram">
      <CardHeader>
        <h2 className="text-lg font-semibold">{t('sectionTitle')}</h2>
        {!link && <p className="text-secondary-foreground">{t('intro')}</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <h3 className="font-semibold">{t('title')}</h3>
        {status === 'unlinked' && <Alert tone="success">{t('unlinked')}</Alert>}
        {status === 'phone_removed' && <Alert tone="success">{t('phoneRemoved')}</Alert>}
        {(status === 'rate_limited' || status === 'disabled' || status === 'unavailable') && <Alert tone="danger">{t(`errors.${status}`)}</Alert>}
        {link?.blocked && (
          <>
            <Alert tone="danger">{t('blocked')}</Alert>
            <a href={`/${locale}/settings/telegram`} target="_blank" rel="noopener" className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
              {t('link')}
            </a>
          </>
        )}
        {link ? (
          <form action={unlinkTelegramAction} className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
            <p>{t('linked', { account: link.displayName, date: formatDate(link.linkedOn, locale) })}</p>
            <Button type="submit" variant="secondary" className="self-start">
              {t('unlink')}
            </Button>
          </form>
        ) : (
          <>
            <a href={`/${locale}/settings/telegram`} target="_blank" rel="noopener" className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
              {t('link')}
            </a>
            <p className="text-sm text-secondary-foreground">{t('hint')}</p>
          </>
        )}
        <div className="flex flex-col gap-2 border-t border-border pt-4" data-own-phone="">
          <h3 className="font-semibold">{t('phoneTitle')}</h3>
          {phone ? (
            <form action={removePhoneAction} className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
              <p>
                {phone.phone} <span className="text-sm text-secondary-foreground">{t(phone.fromMessenger ? 'phoneFromMessenger' : 'phoneFromStaff')}</span>
              </p>
              <Button type="submit" variant="secondary" className="self-start">
                {t('phoneRemove')}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-secondary-foreground">{t('phoneNone')}</p>
          )}
          <p className="text-sm text-secondary-foreground">{t('phoneHint')}</p>
        </div>
        <p className="text-sm text-secondary-foreground">{t('linkNotice')}</p>
      </CardContent>
    </Card>
  );
}
