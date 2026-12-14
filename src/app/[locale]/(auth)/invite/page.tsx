import { getLocale, getTranslations } from 'next-intl/server';
import { describeInvitation, signedInName } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { FormField } from '@/ui/components/form-field';
import { acceptInvitationAction, signOutForInvitationAction } from './actions';
import { firstParam } from '@/lib/search-params';
import { PageTitle } from '@/ui/components/typography';

// Страница приглашения из письма. Открытие ничего не меняет (почтовый сканер ссылку не тратит),
// принимает только нажатие кнопки (решение 0016). Имя спрашивается, если учётной записи ещё нет.
// Существующая учётная запись принимает приглашение, только войдя в неё (проверка main, S3). Если вошли
// в другую учётную запись, страница предлагает выйти из неё (итоговая проверка доработки).
export default async function InvitePage({ searchParams }: PageProps<'/[locale]/invite'>) {
  const params = await searchParams;
  const t = await getTranslations('auth.invite');
  const token = firstParam(params.token);
  const error = firstParam(params.error);
  const invitation =
    token && (!error || error === 'sign_in_required' || error === 'wrong_account' || error === 'rate_limited') ? await describeInvitation(token) : null;
  const tAuth = await getTranslations('auth');
  const locale = await getLocale();

  if (!invitation)
    return (
      <Card>
        <CardHeader>
          <PageTitle>{t('invalidTitle')}</PageTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Alert tone="danger">{t(error === 'email_taken' ? 'taken' : 'invalid')}</Alert>
          {/* Уже участник или приглашение принято: выход к входу, а не тупик (план HDU1, часть В). */}
          <a href={`/${locale}/login`} className={buttonVariants({ variant: 'secondary' })}>
            {t('signIn')}
          </a>
        </CardContent>
      </Card>
    );

  return (
    <Card>
      <CardHeader>
        <PageTitle className="wrap-anywhere">{t('title', { orgName: invitation.orgName })}</PageTitle>
        <p className="text-secondary-foreground wrap-anywhere">{t('text', { email: invitation.email })}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error === 'rate_limited' && <Alert tone="danger">{tAuth('tooOften')}</Alert>}
        {!invitation.needsName && <p className="text-sm text-secondary-foreground">{t('existingAccount')}</p>}
        {error === 'sign_in_required' && (
          <>
            <Alert tone="info">{t('signInRequired', { email: invitation.email })}</Alert>
            <a href={`/${locale}/login?next=${encodeURIComponent(`/${locale}/invite?token=${token}`)}`} className={buttonVariants()}>
              {t('signIn')}
            </a>
          </>
        )}
        {error === 'wrong_account' && (
          <>
            <Alert tone="info">
              {t('wrongAccount', { name: (await signedInName()) ?? t('otherAccount'), email: invitation.email })}
            </Alert>
            <form action={signOutForInvitationAction}>
              <input type="hidden" name="token" value={token} />
              <SubmitButton variant="secondary">
                {t('signOut')}
              </SubmitButton>
            </form>
          </>
        )}
        <form action={acceptInvitationAction} className="flex flex-col gap-4">
          <input type="hidden" name="token" value={token} />
          {invitation.needsName && <FormField name="name" label={t('name')} autoComplete="name" maxLength={120} required />}
          <SubmitButton>{t('submit')}</SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}
