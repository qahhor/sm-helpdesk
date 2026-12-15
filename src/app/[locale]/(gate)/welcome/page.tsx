import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale, localeFromCookies } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { relocalize, signedInPath } from '@/i18n/resolve-locale';
import { getPolicyVersion } from '@/modules/hdc/api';
import { needsPolicyNotice, requireClientActor, safeReturnPath, telegramEnabled } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { FormField } from '@/ui/components/form-field';
import { ReauthNotice } from '@/ui/components/ReauthNotice';
import { acknowledgePolicyAction, sendWelcomeLinkAction, skipWelcomeAction, welcomeReauthAction } from './actions';
import { firstParam } from '@/lib/search-params';
import { PageTitle } from '@/ui/components/typography';

// Шаг первого входа (FR-ID-07): после входа через Smartup портал один раз предлагает указать email.
// У большинства пользователей Smartup адреса нет (решение 89 ТЗ), поэтому шаг можно пропустить.
// Строка о политике обработки данных: при первом входе вместе с шагом, после выхода новой версии
// отдельным коротким шагом (раздел 14.6 ТЗ, решение 0017). Пока политика выключена, строки нет.
export default async function WelcomePage({ searchParams }: PageProps<'/[locale]/welcome'>) {
  const client = await requireClientActor();
  const params = await searchParams;
  const locale = await getLocale();
  const next = safeReturnPath(firstParam(params.next), `/${locale}`);
  const sent = firstParam(params.sent) === '1';
  // Язык страниц после входа (FR-I18N-06; волна 7, T5): выбор на этом устройстве, затем язык профиля. Сюда приходит
  // каждый вход через Smartup и по ссылке, поэтому переход на язык пользователя делается здесь, вместе с адресом возврата.
  if (isLocale(locale)) {
    const target = signedInPath({ pathname: `/${locale}/welcome`, pageLocale: locale, profileLocale: client.user.locale, cookieLocale: localeFromCookies(await cookies()) });
    if (target) {
      const to = target.split('/')[1] as Locale;
      redirect(`${target}?next=${encodeURIComponent(relocalize(next, locale, to))}${sent ? '&sent=1' : ''}`);
    }
  }
  const policyVersion = await getPolicyVersion();
  const policyDue = needsPolicyNotice(client.user, policyVersion);
  const firstStep = !client.user.onboarded && !client.user.hasVerifiedEmail;
  const firstPolicy = client.user.policyVersion === null;
  if (!sent && !firstStep && !policyDue) redirect(next);

  const t = await getTranslations('auth.welcome');
  const policyLink = (chunks: React.ReactNode) => (
    <Link href="/legal/privacy" target="_blank" rel="noopener" className="font-medium text-link underline-offset-4 hover:underline">
      {chunks}
    </Link>
  );

  if (!sent && !firstStep)
    return (
      <Card>
        <CardHeader>
          {/* Клиент, который политику ещё не отмечал (принял приглашение до первого шага), видит её впервые: не "обновлена" (решение 0323). */}
          <PageTitle>{t(firstPolicy ? 'policyTitleFirst' : 'policyTitle')}</PageTitle>
          <p className="text-secondary-foreground">{t.rich(firstPolicy ? 'policyTextFirst' : 'policyText', { link: policyLink })}</p>
        </CardHeader>
        <CardContent>
          <form action={acknowledgePolicyAction}>
            <input type="hidden" name="next" value={next} />
            <SubmitButton className="w-full">
              {t('policyAcknowledge')}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>
    );

  const error = firstParam(params.error);
  return (
    <Card>
      <CardHeader>
        <PageTitle>{t('title', { name: client.user.name })}</PageTitle>
        {!sent && <p className="text-secondary-foreground">{t('text')}</p>}
        {!sent && policyVersion && <p className="text-sm text-secondary-foreground">{t.rich('policyLine', { link: policyLink })}</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {sent ? (
          <>
            <FocusNotice>
              <Alert tone="success">{t('sent')}</Alert>
            </FocusNotice>
            <a href={next} className={buttonVariants()}>
              {t('continue')}
            </a>
          </>
        ) : (
          <>
            {error === 'stale_session' && <ReauthNotice text={t('errors.stale')} label={t('reauth')} next={next} action={welcomeReauthAction} />}
            <form className="flex flex-col gap-4">
              <input type="hidden" name="next" value={next} />
              {error && error !== 'stale_session' && (
                <FocusNotice>
                  <Alert tone="danger">{t(error === 'rate_limited' ? 'errors.rateLimited' : 'errors.invalid')}</Alert>
                </FocusNotice>
              )}
              <FormField
                name="email"
                label={t('email')}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={254}
                defaultValue={client.user.claimedEmail ?? ''}
              />
              <SubmitButton formAction={sendWelcomeLinkAction}>
                {t('send')}
              </SubmitButton>
              {telegramEnabled() && (
                // Бот открывается в новой вкладке: шаг остаётся открытым, его можно завершить после привязки.
                <a href={`/${locale}/settings/telegram`} target="_blank" rel="noopener" className={buttonVariants({ variant: 'secondary' })}>
                  {t('telegram')}
                </a>
              )}
              {/* Пропуск не требует адреса: проверка поля браузером здесь не нужна. */}
              <SubmitButton variant="secondary" formAction={skipWelcomeAction} formNoValidate>
                {t('skip')}
              </SubmitButton>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
