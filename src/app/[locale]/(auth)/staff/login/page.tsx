import { localizedTitle } from '@/i18n/page-metadata';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { currentStaff, safeReturnPath } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { StaffLoginForm } from './StaffLoginForm';
import { firstParam } from '@/lib/search-params';
import { PageTitle } from '@/ui/components/typography';
import { AppCacheClear } from '@/ui/shell/agent/AppInstall';

export const generateMetadata = localizedTitle('auth.staff.login.title');

// Вход сотрудников Smartup: пароль и код второго фактора (FR-ID-09).
export default async function StaffLoginPage({ searchParams }: PageProps<'/[locale]/staff/login'>) {
  const params = await searchParams;
  const locale = await getLocale();
  const next = safeReturnPath(firstParam(params.next), `/${locale}/agent`);
  const reauth = firstParam(params.reauth) === '1';
  // Вошедшему сотруднику форма не нужна, кроме случая, когда действие просит войти ещё раз.
  if (!reauth && (await currentStaff())) redirect(next);

  const t = await getTranslations('auth.staff.login');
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
        <StaffLoginForm
          next={next}
          botCheck={{ siteKey: getEnv().TURNSTILE_SITE_KEY, nonce: (await headers()).get('x-nonce') ?? '', locale: locale as Locale }}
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
      </CardContent>
    </Card>
  );
}
