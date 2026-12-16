import { localizedTitle } from '@/i18n/page-metadata';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { currentStaff, getStaffSecondFactor, safeReturnPath } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { StaffLoginForm } from './StaffLoginForm';
import { LoginLinkForm } from '../../login/LoginLinkForm';
import { requestStaffLoginLinkAction } from './actions';
import { buttonVariants } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { firstParam } from '@/lib/search-params';
import { PageTitle } from '@/ui/components/typography';
import { AppCacheClear } from '@/ui/shell/agent/AppInstall';

export const generateMetadata = localizedTitle('auth.staff.login.title');

// Вход сотрудников Smartup: пароль и код второго фактора, когда его включает общая настройка (FR-ID-09). При выключенной
// настройке ещё вход по ссылке на почту (решение 0512).
export default async function StaffLoginPage({ searchParams }: PageProps<'/[locale]/staff/login'>) {
  const params = await searchParams;
  const locale = await getLocale();
  const next = safeReturnPath(firstParam(params.next), `/${locale}/agent`);
  const reauth = firstParam(params.reauth) === '1';
  // Вошедшему сотруднику форма не нужна, кроме случая, когда действие просит войти ещё раз.
  if (!reauth && (await currentStaff())) redirect(next);

  const t = await getTranslations('auth.staff.login');
  // Повторный вход для действия со свежим входом только паролем: ссылка на почту свежего входа не даёт (решение 0566).
  const linkAllowed = !reauth && !(await getStaffSecondFactor());
  const linkMode = firstParam(params.mode) === 'link';
  const botCheck = { siteKey: getEnv().TURNSTILE_SITE_KEY, nonce: (await headers()).get('x-nonce') ?? '', locale: locale as Locale };
  return (
    <Card>
      <CardHeader>
        <PageTitle>{t('title')}</PageTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {/* Кеши приложения рабочего места очищаются после выхода и истёкшего срока (план CMP1-2, решение 0351). */}
        <AppCacheClear />
        {firstParam(params.setup) === '1' && <Alert tone="success">{t('setupDone')}</Alert>}
        {reauth && <Alert tone="info">{t('reauth')}</Alert>}
        {/* Вход по ссылке открыт только при выключенном втором факторе (решение 0512). На странице одна форма: у каждой
            своя проверка "не робот". */}
        {linkAllowed && linkMode ? (
          <section aria-labelledby="staff-link-title" className="flex flex-col gap-3">
            <h2 id="staff-link-title" className="text-base font-semibold">
              {t('linkOpen')}
            </h2>
            {firstParam(params.sent) === '1' ? (
              <Alert tone="success">{t('linkSent')}</Alert>
            ) : (
              <p className="text-sm text-secondary-foreground">{t('linkIntro')}</p>
            )}
            <LoginLinkForm next={next} labels={{ email: t('linkEmail'), submit: t('linkSubmit') }} botCheck={botCheck} action={requestStaffLoginLinkAction} />
            <a href={`/${locale}/staff/login?next=${encodeURIComponent(next)}`} className={cn(buttonVariants({ variant: 'ghost' }), 'w-full')}>
              {t('passwordOpen')}
            </a>
          </section>
        ) : (
          <>
            <StaffLoginForm
              next={next}
              botCheck={botCheck}
              labels={{
                email: t('email'),
                password: t('password'),
                submit: t('submit'),
                codeLabel: t('codeLabel'),
                codeHint: t('codeHint'),
                codeSubmit: t('codeSubmit'),
                enrollTitle: t('enrollTitle'),
                enrollText: t('enrollText'),
                qrLabel: t('qrLabel'),
                secretLabel: t('secretLabel'),
                startOver: t('startOver'),
              }}
            />
            {linkAllowed && (
              <form method="get" className="border-t border-border pt-4">
                <input type="hidden" name="mode" value="link" />
                <input type="hidden" name="next" value={next} />
                <button type="submit" className={cn(buttonVariants({ variant: 'ghost' }), 'w-full')}>
                  {t('linkOpen')}
                </button>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
