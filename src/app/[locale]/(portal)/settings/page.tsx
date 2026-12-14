import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { type ClientPrefs, readIdeaMailPref, readPrefs } from '@/modules/hdn/api/notifications';
import { getTelegramLink, mySessions, requireClientActor, telegramEnabled } from '@/modules/hdu/api';
import { ownAppPushAvailable } from '@/modules/hdu/api/contacts';
import { getOwnPhone } from '@/modules/hdu/api/phones';
import { telegramLinked } from '@/modules/hdu/api/recipients';
import { whatsappSupportNumber } from '@/modules/hdh/api/whatsapp-link';
import { ownWhatsApp } from '@/modules/hdu/api/whatsapp';
import { WhatsAppSection } from './WhatsAppSection';
import { ClientChannelsForm } from '@/ui/components/ClientChannelsForm';
import { NotificationPrefsForm } from '@/ui/components/NotificationPrefsForm';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { SessionsList } from '@/ui/components/SessionsList';
import { sessionItems } from '../../sessions-view';
import { ReauthNotice } from '@/ui/components/ReauthNotice';
import { reauthAction, revokeOtherSessionsAction, revokeSessionAction, saveClientIdeaPrefAction, saveClientPrefsAction } from './actions';
import { ChannelsSection } from './ChannelsSection';
import { EmailSection } from './EmailSection';
import { firstParam } from '@/lib/search-params';
import { signOutAction } from '@/app/[locale]/session-actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.nav.profile');

// Профиль клиента: адрес для входа по ссылке, привязка Telegram (если бот включён), каналы уведомлений
// (FR-NT-04, FR-NT-14), письма об идеях (план M7, задача 8) и сессии на устройствах.
export default async function ClientSettingsPage({ searchParams }: PageProps<'/[locale]/settings'>) {
  const client = await requireClientActor();
  const params = await searchParams;
  const t = await getTranslations();
  const locale = await getLocale();
  const { items, labels } = await sessionItems(await mySessions(), await getClientDates());
  const sessionStatus = firstParam(params.session);
  const prefs = (await readPrefs(client.actor)) as ClientPrefs;
  const prefsStatus = firstParam(params.prefs);
  const ideaPref = await readIdeaMailPref(client.actor);
  const botOn = telegramEnabled();
  const telegramActive = botOn && (await telegramLinked(client.actor.userId));
  const link = botOn ? await getTelegramLink(client) : null;
  // WhatsApp (веха C5): блок виден, когда номер поддержки подключён и включён.
  const waNumber = await whatsappSupportNumber();
  const waOwn = waNumber ? await ownWhatsApp(client) : null;
  const phone = botOn ? await getOwnPhone(client) : null;
  // Push в приложении Smartup (план MOB1): столбец виден, если сервер организации его отправляет и человек входит через Smartup.
  const appPush = await ownAppPushAvailable(client);
  const here = `/${locale}/settings`;
  return (
    <>
      <PageTitle>{t('client.nav.profile')}</PageTitle>
      <EmailSection
        user={client.user}
        status={firstParam(params.email)}
        reauth={<ReauthNotice text={t('client.settings.email.errors.stale')} label={t('client.settings.reauth')} next={here} action={reauthAction} />}
      />
      {/* Каналы связи: на них ведёт пункт меню под аватаром (/settings#channels; решение 0302). */}
      {(botOn || waNumber) && (
        <div id="channels" className="flex scroll-mt-header flex-col gap-6">
          {botOn && <ChannelsSection link={link} phone={phone} status={firstParam(params.telegram)} />}
          {waNumber && <WhatsAppSection own={waOwn} consent={'own' in prefs ? prefs.own.whatsapp : false} status={firstParam(params.whatsapp) ?? null} />}
        </div>
      )}
      <ClientChannelsForm
        rows={[
          { key: 'own', label: t('common.notifications.settings.own'), ...prefs.own },
          { key: 'watched', label: t('common.notifications.settings.watched'), ...prefs.watched },
        ]}
        labels={{
          title: t('common.notifications.settings.client.title'),
          intro: t('common.notifications.settings.client.intro'),
          kind: t('common.notifications.settings.client.kind'),
          email: t('common.notifications.settings.client.email'),
          telegram: t('common.notifications.settings.client.telegram'),
          app: t('common.notifications.settings.client.app'),
          ownRule: t('common.notifications.settings.client.ownRule'),
          telegramMissing: t('common.notifications.settings.client.telegramMissing'),
          telegramBlocked: t('common.notifications.settings.client.telegramBlocked'),
          telegramLink: t('common.notifications.settings.client.telegramLink'),
          needTelegram: t('common.notifications.settings.client.needTelegram'),
          ownFallback: t('common.notifications.settings.client.ownFallback'),
          save: t('common.notifications.settings.save'),
          saved: t('common.notifications.settings.saved'),
        }}
        telegram={botOn ? { active: telegramActive, blocked: link?.blocked === true, linkHref: '#telegram' } : null}
        status={prefsStatus === 'saved' || prefsStatus === 'need_telegram' ? prefsStatus : null}
        ownFallback={!prefs.own.email && !telegramActive}
        app={appPush}
        save={saveClientPrefsAction}
      />
      <NotificationPrefsForm
        title={t('common.notifications.settings.ideas.title')}
        intro={t('common.notifications.settings.ideas.intro')}
        options={[{ name: 'ideasEmail', label: t('common.notifications.settings.ideas.label'), checked: ideaPref.email }]}
        save={saveClientIdeaPrefAction}
        saveLabel={t('common.notifications.settings.ideas.save')}
        savedLabel={t('common.notifications.settings.saved')}
        saved={prefsStatus === 'ideas'}
      />
      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">{t('common.sessions.title')}</h2>
          <p className="text-secondary-foreground">{t('common.sessions.intro')}</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {sessionStatus === 'revoked' && <Alert tone="success">{t('common.sessions.done')}</Alert>}
          {sessionStatus === 'others' && <Alert tone="success">{t('common.sessions.othersDone')}</Alert>}
          {sessionStatus === 'not_found' && <Alert tone="danger">{t('common.sessions.notFound')}</Alert>}
          {sessionStatus === 'stale' && <ReauthNotice text={t('common.sessions.stale')} label={t('client.settings.reauth')} next={here} action={reauthAction} />}
          <SessionsList items={items} labels={labels} revoke={revokeSessionAction} revokeOthers={revokeOtherSessionsAction} />
          {/* Выход с этого устройства прямо из профиля, как в меню пользователя (план U2, шаг U2-6в; холст, П8). */}
          <form action={signOutAction} data-profile-sign-out="" className="border-t border-border pt-4">
            <SubmitButton variant="secondary">
              {t('common.userMenu.signOut')}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
