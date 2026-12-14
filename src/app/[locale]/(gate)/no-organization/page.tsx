import { localizedTitle } from '@/i18n/page-metadata';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { signOutAction } from '@/app/[locale]/session-actions';
import { SignOutForm } from '@/ui/shell/SignOutForm';
import { isBlockedByDisabledServer, listMyOrganizations, requireSignedInClient } from '@/modules/hdu/api';
import { shownSupportAddress } from '@/modules/hdn/api/mail-settings';
import { Link } from '@/i18n/navigation';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('auth.gate.noOrganization.title');

// Человек вошёл, но не состоит ни в одной действующей организации: Smartup не передал компанию,
// участника отключили или организацию закрыли. Кабинет ему не открывается, выйти можно всегда.
export default async function NoOrganizationPage() {
  const user = await requireSignedInClient();
  // Организация могла появиться (приглашение принято, участника включили): тогда в кабинет.
  if ((await listMyOrganizations(user.userId)).length > 0) redirect(`/${await getLocale()}`);

  const t = await getTranslations('auth.gate');
  // Доступ закрыт отключением сервера Smartup (решение 0560): своя причина вместо совета попросить приглашение.
  const serverDisabled = await isBlockedByDisabledServer(user.userId);
  // Путь дальше (UX6, К6): открытая справка и показанный адрес поддержки, если он задан в настройках почты.
  const support = await shownSupportAddress();
  return (
    <Card>
      <CardHeader>
        <PageTitle>{t('noOrganization.title')}</PageTitle>
        <p className="text-secondary-foreground">{t(serverDisabled ? 'noOrganization.serverDisabled' : 'noOrganization.text')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {support && (
          <p className="text-sm">
            {t.rich('noOrganization.support', {
              mail: () => (
                <a href={`mailto:${support}`} className="text-link underline underline-offset-2">
                  {support}
                </a>
              ),
            })}
          </p>
        )}
        <Link href="/kb" className="inline-flex min-h-11 items-center self-start text-link underline underline-offset-2">
          {t('noOrganization.help')}
        </Link>
        <p className="text-sm text-secondary-foreground">{t('signedInAs', { name: user.name })}</p>
        <SignOutForm action={signOutAction}>
          <SubmitButton variant="secondary" className="w-full">
            {t('signOut')}
          </SubmitButton>
        </SignOutForm>
      </CardContent>
    </Card>
  );
}
