import { ArrowLeft, Bot, Plus, Search, Send } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { AGENT_DAILY_LIMIT_DEFAULT, listAgentTokens, readTeamChat } from '@/modules/hda/api/agent-admin';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { FormField } from '@/ui/components/form-field';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';
import { saveTeamChatAction } from './actions';
import { AGENTS, directory, fromParams, href, VIEWS } from './directory';
import { DirectoryLink as Link } from './DirectoryLink';
import { tokenFormProps } from './form-labels';
import { TokenForm } from './TokenForm';
import { TokenList } from './TokenList';

export const generateMetadata = localizedTitle('agent.settings.agents.title');
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);

export default async function AgentsSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/agents'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const selection = fromParams(query);
  const { find, view } = selection;
  const filtered = !!find || view !== 'all';
  const t = await getTranslations('agent');
  const a = await getTranslations('agent.settings.agents');
  const locale = await getLocale();
  const nav = await settingsNav('agents');
  const crumbs = [{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }];
  const issue = href(selection, undefined, { issue: '1' });
  const reauth = (path: string) => `/${locale}/staff/login?reauth=1&next=${encodeURIComponent('/' + locale + path)}`;

  if (query.issue === '1') {
    const form = await tokenFormProps('new');
    return (
      <>
        <PageHeader title={a('ui.connectTitle')} breadcrumbsLabel={t('breadcrumbs')}
          breadcrumbs={[...crumbs, { label: a('title'), href: href(selection) }, { label: a('form.newTitle') }]}
          action={<Link href={href(selection)} className={buttonVariants({ variant: 'secondary' })}><ArrowLeft aria-hidden className="size-4" />{a('ui.back')}</Link>} />
        <SettingsLayout {...nav}>
          <Card id="issue" className="@container min-w-0">
            <CardHeader>
              <h2 className="text-base font-semibold">{a('form.newTitle')}</h2>
              <p className="text-sm text-secondary-foreground">{a('ui.once')}</p>
            </CardHeader>
            <CardContent>
              <TokenForm {...form} selection={selection}
                defaults={{ name: '', tools: [], allowedIps: '', expiresAt: form.defaultExpiresAt, dailyLimit: String(AGENT_DAILY_LIMIT_DEFAULT) }}
                reauthHref={reauth(issue)} tokenHref={`/${locale}${AGENTS}`} />
            </CardContent>
          </Card>
        </SettingsLayout>
      </>
    );
  }

  const [tokens, chatId, search] = await Promise.all([listAgentTokens(staff), readTeamChat(staff), getTranslations('quickSearch')]);
  const { rows, counts } = directory(tokens, selection);
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const chatSaved = done === 'chatSaved';
  return (
    <>
      <PageHeader title={a('title')} breadcrumbsLabel={t('breadcrumbs')} breadcrumbs={[...crumbs, { label: a('title') }]}
        action={<Link href={issue} className={buttonVariants()}><Plus aria-hidden className="size-4" />{a('ui.connect')}</Link>} />
      <SettingsLayout {...nav}>
        {done === 'revoked' && <FocusNotice dropParams={['done']}><Alert tone="success">{a('done.revoked')}</Alert></FocusNotice>}
        <Card className="flex min-w-0 flex-col gap-3 p-4">
          <div className="flex items-start gap-3">
            <span className="rounded-control bg-selected p-2 text-selected-foreground"><Bot className="size-5" aria-hidden /></span>
            <div>
              <h2 className="text-base font-semibold">{a('listLabel')}</h2>
              <p className="mt-1 text-sm text-secondary-foreground">{a('ui.intro')}</p>
            </div>
          </div>
          <nav className="flex flex-wrap gap-1" aria-label={a('ui.filter')}>
            {VIEWS.map(key => (
              <Link key={key} data-view={key} aria-current={view === key ? 'page' : undefined} href={href({ ...selection, view: key })}
                className={'inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring ' +
                  (view === key ? 'bg-selected font-semibold text-selected-foreground' : 'hover:bg-accent')}>
                {a('views.' + key)}<span className="tabular-nums">{counts[key]}</span>
              </Link>
            ))}
          </nav>
          <form key={find} role="search" method="get" className="flex min-w-0 flex-wrap items-center gap-2">
            {view !== 'all' && <input type="hidden" name="view" value={view} />}
            <div className="relative min-w-0 flex-1 basis-48">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="list-q" name="find" type="search" className="ps-10" defaultValue={find} maxLength={100} autoComplete="off"
                aria-label={a('ui.search')} placeholder={a('ui.search')} data-live-search="" />
            </div>
            <SubmitButton variant="secondary" className="h-field grow tablet:grow-0">{a('ui.find')}</SubmitButton>
            {filtered && <>
              <Link href={AGENTS} resetSearch className={buttonVariants({ variant: 'ghost' })}>{a('ui.reset')}</Link>
              <span role="status" className="text-sm text-secondary-foreground">{rows.length ? search('count') + ' ' + rows.length : search('empty')}</span>
            </>}
          </form>
        </Card>
        <TokenList tokens={rows} selection={selection} filtered={filtered} />
        <Card id="team-chat" className="@container scroll-mt-header">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <Send aria-hidden className="size-4 text-link" />
              <h2 className="text-base font-semibold">{a('teamChat.title')}</h2>
              <StatusLabel tone={chatId ? 'teal' : 'gray'}>{a(chatId ? 'ui.chatOn' : 'ui.chatOff')}</StatusLabel>
            </div>
            <p className="text-sm text-secondary-foreground">{a('teamChat.text')}</p>
          </CardHeader>
          <CardContent>
            {(chatSaved || (error && ERRORS.has(error))) && (
              <FocusNotice dropParams={['done', 'error']} className="mb-3 scroll-mt-header">
                <Alert tone={chatSaved ? 'success' : 'danger'}>
                  {chatSaved ? a('done.chatSaved') : a(error === 'invalid_input' ? 'ui.chatError' : 'errors.' + error)}
                  {error === 'stale_session' && <a href={reauth(href(selection))} className="ms-1 font-semibold underline">{a('reauth')}</a>}
                </Alert>
              </FocusNotice>
            )}
            <form action={saveTeamChatAction} className="flex flex-col items-start gap-3 @xl:flex-row">
              <input type="hidden" name="find" value={find} /><input type="hidden" name="view" value={view} />
              <FormField className="w-full min-w-0 flex-1" name="chatId" label={a('teamChat.label')} hint={a('teamChat.hint')}
                defaultValue={chatId ?? ''} autoComplete="off" spellCheck={false} maxLength={20} />
              <SubmitButton variant="secondary" className="@xl:mt-6">{a('teamChat.save')}</SubmitButton>
            </form>
          </CardContent>
        </Card>
      </SettingsLayout>
    </>
  );
}
