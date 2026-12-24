import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { fromParams, href } from '../directory';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { settingsNav } from '../../sections';
import { webhookFormProps } from '../form-labels';
import { WebhookForm } from '../WebhookForm';

export const generateMetadata = localizedTitle('agent.settings.webhooks.form.newTitle');

// Новый адрес вебхука (FR-ADM-11). После сохранения форма показывает секрет подписи: один раз.
export default async function NewWebhookPage({ searchParams }: PageProps<'/[locale]/agent/settings/webhooks/new'>) {
  await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const w = await getTranslations('agent.settings.webhooks');
  const locale = await getLocale();
  const selection = fromParams(await searchParams);
  const list = href(selection);
  const { labels, events } = await webhookFormProps('new');
  return (
    <>
      <PageHeader
        title={w('form.newTitle')}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: w('title'), href: list },
          { label: w('form.newTitle') },
        ]}
        action={<Link href={list} data-back-hooks="" className={buttonVariants({ variant: 'secondary' })}>{w('ui.back')}</Link>}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('webhooks')}>
        <Card>
          <CardContent className="pt-6">
            <WebhookForm
              defaults={{ name: '', url: '', events: [], isEnabled: true }}
              events={events}
              labels={labels}
              reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + href(selection, 'new'))}`}
              selection={selection} locale={locale}
            />
          </CardContent>
        </Card>
      </SettingsLayout>
    </>
  );
}
