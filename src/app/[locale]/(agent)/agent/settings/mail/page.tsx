import { ArrowRight, Inbox, Mail, Send } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { intakeAddress, listBlockedSenders, listSupportAddresses, listSuppressions, readOncall } from '@/modules/hdn/api/mail-settings';
import { mailQueueCounts } from '@/modules/hdn/api/mail-queue';
import { telegramInfo } from '@/modules/hdn/api/telegram-admin';
import { requireStaffActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { CopyButton } from '@/ui/components/copy-button';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../sections';
import { BlockedSenders } from './BlockedSenders';
import { MAIL, mailTab, TABS, tabClass } from './editor';
import { OncallForm } from './OncallForm';
import { Suppressions } from './Suppressions';
import { SupportAddresses } from './SupportAddresses';

export const generateMetadata = localizedTitle('agent.settings.mail.title');
const DONE = new Set(['support', 'test', 'oncall', 'oncallTest', 'unblocked', 'unsuppressed']);
const ERRORS = new Set(['forbidden', 'test', 'invalid_input', 'oncallTest', 'stale_session']);

async function mainBotName() {
  try {
    const info = await telegramInfo();
    return info.enabled ? info.username : null;
  } catch {
    return null;
  }
}

export default async function MailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.settings.mail');
  const locale = await getLocale();
  const params = await searchParams;
  const tab = mailTab(firstParam(params.tab));
  const [nav, email, telegram, addresses, oncall, mainBot, senders, suppressed] = await Promise.all([
    settingsNav('mail'), mailQueueCounts(staff, { channel: 'email' }), mailQueueCounts(staff, { channel: 'telegram' }),
    tab === 'support' ? listSupportAddresses(staff) : [],
    tab === 'oncall' ? readOncall(staff) : null,
    tab === 'oncall' ? mainBotName() : null,
    tab === 'limits' ? listBlockedSenders(staff) : [],
    tab === 'limits' ? listSuppressions(staff) : [],
  ]);
  const intake = intakeAddress();
  const done = firstParam(params.done);
  const error = firstParam(params.error);
  const queue = MAIL + '/queue';
  const entries = [
    { href: '?tab=failed', icon: Mail, label: m('ui.emailErrors'), count: email.failed, tone: 'danger' },
    { href: '?tab=failed&channel=telegram', icon: Send, label: m('ui.telegramErrors'), count: telegram.failed, tone: 'danger' },
    { href: '?tab=inbound', icon: Inbox, label: m('queue.tabs.inbound'), count: email.inbound, tone: 'orange' },
  ] as const;
  return (
    <>
      <PageHeader title={m('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: m('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<Link href={queue} className={buttonVariants()}>{m('queue.link')}<ArrowRight className="size-4" aria-hidden /></Link>} />
      <SettingsLayout {...nav}>
        <Card className="@container p-3">
          <p className="mb-1 px-2 text-xs font-medium text-secondary-foreground">{m('ui.week')}</p>
          <div className="grid min-w-0 gap-1 @2xl:grid-cols-3">
            {entries.map(({ href, icon: Icon, label, count, tone }) => (
              <Link key={href} href={queue + href} className="flex min-h-control min-w-0 items-center gap-2 rounded-control px-2 py-1 text-sm font-medium text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                <Icon aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 wrap-anywhere @2xl:flex-initial">{label}</span>
                <StatusLabel tone={count ? tone : 'gray'}>{count}</StatusLabel>
              </Link>
            ))}
          </div>
        </Card>
        <nav aria-label={m('ui.nav')} className="flex flex-wrap gap-1 border-b border-border">
          {TABS.map(key => (
            <Link key={key} data-tab={key} href={MAIL + '?tab=' + key} aria-current={key === tab ? 'page' : undefined}
              className={tabClass(key === tab)}>{m(`ui.${key}`)}</Link>
          ))}
        </nav>
        {error ? (
          <FocusNotice dropParams={['done', 'error']} className="scroll-mt-header">
            <Alert tone="danger">
              {m(`errors.${ERRORS.has(error) ? error : 'other'}`)}
              {error === 'stale_session' && (
                <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + MAIL + '?tab=' + tab)}`} className="ms-1 font-semibold underline">
                  {m('reauth')}
                </a>
              )}
            </Alert>
          </FocusNotice>
        ) : done && DONE.has(done) && (
          <FocusNotice dropParams={['done', 'error']} className="scroll-mt-header"><Alert tone="success">{m(`done.${done}`)}</Alert></FocusNotice>
        )}
        {tab === 'support' && (
          <>
            <SupportAddresses key={JSON.stringify(addresses)} addresses={addresses} labels={m.raw('support')} reauth={m('reauth')} />
            <Card asChild className="flex min-w-0 flex-col gap-3 p-4 text-sm">
              <section aria-labelledby="mail-routing">
                <h2 id="mail-routing" className="text-base font-semibold">{m('support.hintTitle')}</h2>
                {intake ? (
                  <>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control bg-card-soft px-3 py-1">
                      <span className="text-secondary-foreground">{m('ui.forward')}</span>
                      <span className="font-semibold wrap-anywhere">{intake.address}</span>
                      <CopyButton text={intake.address} label={m('ui.copy')} copiedLabel={m('ui.copied')} />
                    </div>
                    <ul className="list-disc space-y-1 ps-5 wrap-anywhere text-secondary-foreground">
                      <li>{m('support.hintMx', { domain: intake.domain })}</li>
                      <li>{m('support.hintSend')}</li>
                    </ul>
                  </>
                ) : <Alert tone="danger" live={false}>{m('support.hintOff')}</Alert>}
              </section>
            </Card>
          </>
        )}
        {oncall && <OncallForm key={JSON.stringify(oncall)} oncall={oncall} mainLabel={mainBot ? m('oncall.botMainName', { name: '@' + mainBot }) : m('oncall.botMain')}
          labels={m.raw('oncall')} reauth={m('reauth')} />}
        {tab === 'limits' && <><Suppressions rows={suppressed} /><BlockedSenders senders={senders} /></>}
        <Link href="/agent/settings/sla?tab=reminders" className="self-start text-sm font-medium text-link underline-offset-2 hover:underline">
          {t('settings.sla.timings.title')}
        </Link>
      </SettingsLayout>
    </>
  );
}
