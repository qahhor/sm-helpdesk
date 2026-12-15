import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { intakeAddress, listBlockedSenders, listSupportAddresses, listSuppressions, readOncall } from '@/modules/hdn/api/mail-settings';
import { mailQueueCounts } from '@/modules/hdn/api/mail-queue';
import { telegramInfo } from '@/modules/hdn/api/telegram-admin';
import { requireStaffActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../sections';
import { BlockedSenders } from './BlockedSenders';
import { OncallForm } from './OncallForm';
import { Suppressions } from './Suppressions';
import { SupportAddresses } from './SupportAddresses';

export const generateMetadata = localizedTitle('agent.settings.mail.title');

// "Уведомления и почта" (FR-EM-14, FR-ADM-14; решения 8, 23, 24 вехи M4): только администратор портала (решение 0019).

type Search = { done?: string; error?: string };

const DONE = new Set(['support', 'test', 'oncall', 'oncallTest', 'unblocked', 'unsuppressed']);
const ERRORS = new Set(['forbidden', 'invalid_input', 'oncallTest', 'stale_session']);

/** Имя основного бота для подписи. Telegram недоступен или бот выключен: без имени, страница открывается. */
async function mainBotName(): Promise<string | null> {
  try {
    const info = await telegramInfo();
    return info.enabled ? info.username : null;
  } catch {
    return null;
  }
}

export default async function MailSettingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const locale = await getLocale();
  const params = await searchParams;
  const [addresses, oncall, senders, mainBot, nav, queueEmail, queueTelegram, suppressed] = await Promise.all([
    listSupportAddresses(staff),
    readOncall(staff),
    listBlockedSenders(staff),
    mainBotName(),
    settingsNav('mail'),
    mailQueueCounts(staff, { channel: 'email' }),
    mailQueueCounts(staff, { channel: 'telegram' }),
    listSuppressions(staff),
  ]);
  // Очередь показывает оба канала: счётчик ошибок на карточке складывает почту и Telegram.
  const failed = queueEmail.failed + queueTelegram.failed;
  const done = params.done && DONE.has(params.done) ? params.done : null;
  const error = params.error ? (ERRORS.has(params.error) ? params.error : 'other') : null;

  return (
    <>
      <PageHeader
        title={t('settings.mail.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: t('settings.mail.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {done && <Alert tone="success">{t(`settings.mail.done.${done}`)}</Alert>}
        {error && (
          <Alert tone="danger">
            {t(`settings.mail.errors.${error}`)}
            {error === 'stale_session' && (
              <>
                {' '}
                <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/mail`)}`} className="font-semibold underline">
                  {t('settings.mail.reauth')}
                </a>
              </>
            )}
          </Alert>
        )}
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
            <div className="flex flex-col gap-1">
              <Link href="/agent/settings/mail/queue" className="font-semibold text-link underline-offset-2 hover:underline">
                {t('settings.mail.queue.link')}
              </Link>
              <span className="text-sm text-secondary-foreground">{t('settings.mail.queue.linkIntro')}</span>
            </div>
            {failed > 0 && (
              <StatusLabel tone="danger">{t('settings.mail.queue.linkFailed', { count: failed })}</StatusLabel>
            )}
          </CardContent>
        </Card>
        <SupportAddresses addresses={addresses} intake={intakeAddress()} />
        <OncallForm oncall={oncall} mainBot={mainBot} />
        {/* Сроки напоминаний и автозакрытия с UX3 на экране "Сроки и рабочее время" (аудит удобства Н3, решение 0316). */}
        <p className="text-sm text-secondary-foreground">
          {t('settings.mail.timingsMoved')}{' '}
          <Link href="/agent/settings/sla#sla-timings" className="font-semibold text-link underline">
            {t('settings.sla.timings.title')}
          </Link>
        </p>
        <Suppressions rows={suppressed} />
        <BlockedSenders senders={senders} />
      </SettingsLayout>
    </>
  );
}
