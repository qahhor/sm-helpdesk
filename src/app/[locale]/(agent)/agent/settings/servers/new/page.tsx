import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { filtersFrom, serverHref } from '../directory';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { requireStaffActor, serverCallbackUrl } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { serverFormLabels } from '../form-labels';
import { ServerForm } from '../ServerForm';

export const generateMetadata = localizedTitle('agent.settings.servers.addTitle');

const EMPTY = { code: '', name: '', baseUrl: '', issuer: '', clientId: '', isDefault: '', roleMap: '', authorization: '', token: '', userinfo: '', jwks: '' };

// Новый сервер Smartup. Сохранение требует входа не старше 15 минут: иначе форма предложит войти заново.
export default async function NewServerPage({ searchParams }: PageProps<'/[locale]/agent/settings/servers/new'>) {
  await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const locale = await getLocale();
  const filters = filtersFrom(await searchParams);
  const here = `/${locale}${serverHref(filters, 'new')}`;
  return (
    <>
      <PageHeader
        title={t('settings.servers.addTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: t('settings.servers.title'), href: serverHref(filters) },
          { label: t('settings.servers.addTitle') },
        ]}
        action={<Link href={serverHref(filters)} data-back-servers="" className={buttonVariants({ variant: 'secondary' })}>{t('settings.servers.ui.back')}</Link>}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('servers')}>
        <Card>
          <CardContent className="pt-6">
            <ServerForm
              mode="new" filters={filters} callbackBase={serverCallbackUrl('')}
              defaults={EMPTY}
              labels={await serverFormLabels('new')}
              reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`}
            />
          </CardContent>
        </Card>
      </SettingsLayout>
    </>
  );
}
