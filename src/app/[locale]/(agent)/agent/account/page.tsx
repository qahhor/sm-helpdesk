import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { readIdeaMailPref, readPrefs, type StaffPrefs } from '@/modules/hdn/api/notifications';
import { mySessions, requireStaffActor, telegramEnabled } from '@/modules/hdu/api';
import { staffTelegramLink } from '@/modules/hdu/api/forward';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { buttonVariants } from '@/ui/components/button';
import { NotificationPrefsForm } from '@/ui/components/NotificationPrefsForm';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SessionsList } from '@/ui/components/SessionsList';
import { sessionItems } from '../../../sessions-view';
import { cookies } from 'next/headers';
import { KEY_HINTS_COOKIE, keyHintsCookieName, keyHintsOn } from '@/ui/key-hints';
import { KeyHintsSwitch } from './KeyHintsSwitch';
import { PasswordForm } from './PasswordForm';
import { revokeOtherStaffSessionsAction, revokeStaffSessionAction, saveStaffPrefsAction, setMyAwayAction, unlinkStaffTelegramAction } from './actions';
import { readStaffAway, staffAwayBounds } from '@/modules/hdu/api/staff-away';
import { StaffAwayForm } from '@/ui/components/StaffAwayForm';
import { firstParam } from '@/lib/search-params';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Страница "Мой профиль" (аудит удобства 06.12.2026, Н4; решение 0316): Telegram, уведомления, пароль и сессии.
export const generateMetadata = localizedTitle('agent.account.title');

// Учётная запись сотрудника: какие письма получать (решение 7 вехи M4), смена пароля (план подготовки M9, задача 1)
// и сессии, где выполнен вход.
// Сессия сотрудника живёт 7 дней от входа (FR-ID-10, решение 0512).
export default async function AccountPage({ searchParams }: PageProps<'/[locale]/agent/account'>) {
  const staff = await requireStaffActor();
  const params = await searchParams;
  const prefs = (await readPrefs(staff.actor)) as StaffPrefs;
  const ideaPref = await readIdeaMailPref(staff.actor);
  const t = await getTranslations();
  const { items, labels } = await sessionItems(await mySessions(), await getDates());
  const status = firstParam(params.session);
  // Telegram для пересылки сообщений клиентов боту (веха C1, CH-29): только когда клиентский бот включён.
  const botOn = telegramEnabled();
  const telegram = botOn ? await staffTelegramLink(staff) : null;
  const telegramError = firstParam(params.telegram);
  const locale = (await getLocale()) as Locale;
  const jar = await cookies();
  // "Не назначать мне до" (HDW1, Ж; решение 0580).
  const away = await readStaffAway(staff, staff.actor.userId);
  const awayStatus = firstParam(params.away);
  const keyHints = keyHintsOn(jar.get(keyHintsCookieName(true))?.value ?? jar.get(KEY_HINTS_COOKIE)?.value);
  return (
    <>
      <PageHeader
        title={t('agent.account.title')}
        breadcrumbs={[{ label: t('agent.home.title'), href: '/agent' }, { label: t('agent.account.title') }]}
        breadcrumbsLabel={t('agent.breadcrumbs')}
      />
      <p className="text-sm text-secondary-foreground">{t('agent.account.intro')}</p>
      {(status === 'revoked' || status === 'others' || status === 'not_found') && (
        <FocusNotice className="scroll-mt-header">
          {status === 'revoked' && <Alert tone="success">{t('common.sessions.done')}</Alert>}
          {status === 'others' && <Alert tone="success">{t('common.sessions.othersDone')}</Alert>}
          {status === 'not_found' && <Alert tone="danger">{t('common.sessions.notFound')}</Alert>}
        </FocusNotice>
      )}
      {botOn && (
        <Card data-staff-telegram="">
          <CardContent className="flex flex-col gap-3 pt-6">
            <h2 className="text-lg font-semibold">{t('agent.account.telegram.title')}</h2>
            <p className="text-secondary-foreground">{t('agent.account.telegram.intro')}</p>
            {telegramError && ['disabled', 'rate_limited', 'unavailable'].includes(telegramError) && (
              <FocusNotice className="scroll-mt-header">
                <Alert tone="danger">{t(`agent.account.telegram.errors.${telegramError as 'disabled'}`)}</Alert>
              </FocusNotice>
            )}
            {telegramError === 'unlinked' && (
              <FocusNotice className="scroll-mt-header">
                <Alert tone="success">{t('agent.account.telegram.unlinked')}</Alert>
              </FocusNotice>
            )}
            {telegram ? (
              <form action={unlinkStaffTelegramAction} className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
                <p>{t('agent.account.telegram.linked', { account: telegram.displayName, date: formatDate(telegram.linkedOn, locale) })}</p>
                <SubmitButton variant="secondary" className="self-start">
                  {t('agent.account.telegram.unlink')}
                </SubmitButton>
              </form>
            ) : (
              <>
                <a href={`/${locale}/agent/account/telegram`} target="_blank" rel="noopener" className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
                  {t('agent.account.telegram.link')}
                </a>
                <p className="text-sm text-secondary-foreground">{t('agent.account.telegram.hint')}</p>
              </>
            )}
          </CardContent>
        </Card>
      )}
      <NotificationPrefsForm
        title={t('common.notifications.settings.title')}
        intro={t('common.notifications.settings.intro')}
        options={[
          { name: 'staffMention', label: t('common.notifications.settings.mention'), checked: prefs.staffMention },
          { name: 'staffBreach', label: t('common.notifications.settings.breach'), checked: prefs.staffBreach },
          // Письма об идеях в той же форме (план HDN1, часть Г).
          { name: 'ideasEmail', label: t('common.notifications.settings.ideas.label'), checked: ideaPref.email, hint: t('common.notifications.settings.ideas.intro') },
        ]}
        save={saveStaffPrefsAction}
        saveLabel={t('common.notifications.settings.save')}
        savedLabel={t('common.notifications.settings.saved')}
        saved={firstParam(params.prefs) === 'saved'}
      />
      <Card id="away" className="scroll-mt-header">
        <CardContent className="flex flex-col gap-3 pt-6">
          {(awayStatus === 'saved' || awayStatus === 'cleared' || awayStatus === 'invalid') && (
            <FocusNotice>
              <Alert tone={awayStatus === 'invalid' ? 'danger' : 'success'}>{t(`agent.account.away.${awayStatus}`)}</Alert>
            </FocusNotice>
          )}
          <StaffAwayForm
            action={setMyAwayAction}
            until={away}
            bounds={staffAwayBounds()}
            labels={{
              title: t('agent.account.away.title'),
              hint: t('agent.account.away.hint'),
              field: t('agent.account.away.field'),
              save: t('agent.account.away.save'),
              clear: t('agent.account.away.clear'),
              current: away ? t('agent.account.away.current', { date: formatDate(new Date(`${away}T00:00:00Z`), locale, 'UTC') }) : null,
            }}
          />
        </CardContent>
      </Card>
      {/* Подсказки клавиш (план U2, шаг U2-4б; решение 0384): видны всегда, здесь выключаются. */}
      <Card data-key-hints-pref="">
        <CardContent className="flex flex-col gap-3 pt-6">
          <h2 className="text-lg font-semibold">{t('agent.account.keyHints.title')}</h2>
          <KeyHintsSwitch initial={keyHints} labels={{ label: t('agent.account.keyHints.label'), hint: t('agent.account.keyHints.hint') }} />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <h2 className="text-lg font-semibold">{t('agent.password.title')}</h2>
          <p className="text-sm text-secondary-foreground">{t('agent.password.intro')}</p>
          <PasswordForm
            email={staff.user.email}
            labels={{
              current: t('agent.password.current'),
              next: t('agent.password.next'),
              nextHint: t('agent.password.nextHint'),
              repeat: t('agent.password.repeat'),
              submit: t('agent.password.submit'),
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <h2 className="text-lg font-semibold">{t('common.sessions.title')}</h2>
          <p className="text-sm text-secondary-foreground">{t('common.sessions.intro')}</p>
          <SessionsList items={items} labels={labels} revoke={revokeStaffSessionAction} revokeOthers={revokeOtherStaffSessionsAction} />
        </CardContent>
      </Card>
    </>
  );
}
