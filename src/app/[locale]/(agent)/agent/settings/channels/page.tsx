import { localizedTitle } from '@/i18n/page-metadata';
import { getFormatter, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { getEnv } from '@/env';
import { type AccountCheck, channelAccounts } from '@/modules/hdh/api/accounts';
import { DisclosureMenu } from '@/ui/components/DisclosureMenu';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Link } from '@/i18n/navigation';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Tabs } from '@/ui/components/Tabs';
import { settingsNav } from '../sections';
import { connectSiteChatAction, connectTelegramAction, connectTelegramTokenAction, deleteChannelAction, renameChannelAction, setChannelStatusAction, setPrimaryChannelAction } from './actions';
import { TelephonySection } from './TelephonySection';
import { TelegramCheck } from './TelegramCheck';
import { WhatsAppSection } from './WhatsAppSection';
import { CreateTestChannel } from './CreateTestChannel';
import { GROUP_ERRORS } from './group-outcome';
import { GroupsSection } from './GroupsSection';
import { RecordingSection } from './RecordingSection';
import { channelTabsFor, channelsTabOf } from './tabs';
import { channelGroups } from '@/modules/hdh/api/groups';
import { type AccountProfile, channelProfiles } from '@/modules/hdh/api/widgets';
import { ProfileForm } from './ProfileForm';
import { SiteWidgetsSection } from './SiteWidgetsSection';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.settings.channels.title');

// "Настройки > Каналы" (ТЗ 19.14, CH-20; веха C0; план MR4, решение 0500): аккаунты каналов, их состояние, число за
// календарный месяц, расходы, проверка и последний приём. Включает и выключает администратор. Клиентский бот Telegram подключается кнопкой (веха C1, решение 1),
// WhatsApp и чат в вехах C5 и C3; заглушка канала только вне production. Вкладки по видам каналов (план U1, решение 8;
// решение 0305): вкладка в адресе (tab), после действия открывается та же вкладка по коду итога или ошибки (tabs.ts);
// данные читаются только для открытой вкладки. Сотрудник поддержки видит одну вкладку групп, полоса вкладок скрыта.

const DONE = new Set(['status', 'telegram', 'site', 'templates', 'billing', 'primary', 'profile', 'origins', 'renamed', 'deleted']);
// Итоги телефонии показывает вкладка "Телефония" рядом с формой (проверка C6). Итог и ошибки записи и расшифровки
// (done=recording, at=recording) показывает вкладка "Запись разговоров" у якоря #pbx-recording (проверка C7, И5).
const PBX_DONE = new Set(['pbx', 'extension']);
const PBX_ERRORS = new Set(['pbx_off', 'extension_taken', 'reason_required', 'warning_required']);
// Итоги и ошибки действий с группами показывает раздел групп (проверка C2).
const GROUP_DONE = new Set(['groupLinked', 'groupUnlinked', 'groupLang']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'test_channel_off', 'telegram_off', 'telegram_unavailable', 'whatsapp_unavailable', 'telegram_privacy_off', 'telegram_duplicate', 'origin_taken', 'channel_in_use']);

export default async function ChannelsSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; group?: string; gq?: string; confirm?: string; at?: string; tab?: string; check?: string; pbx?: string; profile?: string; rename?: string; remove?: string }> }) {
  // Группы проектов привязывают care и admin (веха C2, CH-24); аккаунты каналов видит и меняет только admin.
  const staff = await requireStaffActor({ roles: ['admin', 'care'] });
  const isAdmin = staff.actor.staffRole === 'admin';
  const t = await getTranslations('agent');
  const c = await getTranslations('agent.settings.channels');
  const d = await getDates();
  const format = await getFormatter();
  const money = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  const params = await searchParams;
  const { done, error: rawError, group, gq, confirm, at } = params;
  const tab = channelsTabOf(params, isAdmin);
  const recordingError = at === 'recording' && rawError && (ERRORS.has(rawError) || PBX_ERRORS.has(rawError)) ? c(`errors.${rawError}`) : null;
  const error = at === 'recording' ? undefined : rawError;
  const recording = { done: done === 'recording' ? c('done.recording') : null, error: recordingError };
  const { accounts, groups: groupSummary, testChannel, telegram, siteChat } =
    isAdmin && (tab === 'accounts' || tab === 'telegram' || tab === 'site')
      ? await channelAccounts(staff)
      : { accounts: [], groups: { linked: 0, total: 0, tickets: 0 }, testChannel: false, telegram: { enabled: false, connected: false }, siteChat: { connected: false } };
  const groups = tab === 'groups' ? await channelGroups(staff) : [];
  // Выключение канала идёт через подтверждение (аудит 06.12.2026, Н1): параметр confirm с аккаунтом канала.
  const disabling = tab === 'accounts' && typeof confirm === 'string' ? (accounts.find((account) => account.accountId === confirm && account.status === 'active') ?? null) : null;
  // Профили каналов (план EXT1-3): краткая строка в списке и форма по ссылке "Профиль" (параметр profile).
  const profiles = tab === 'accounts' ? await channelProfiles(staff, accounts.filter((a) => a.kind !== 'test').map((a) => a.accountId)) : new Map<string, AccountProfile>();
  const editing = tab === 'accounts' && typeof params.profile === 'string' ? (accounts.find((account) => account.accountId === params.profile && account.kind !== 'test') ?? null) : null;
  const editingProfile = editing ? profiles.get(editing.accountId) : undefined;
  // Переименование и удаление (HDH1, Б10; решение 0600): форма и подтверждение по параметру адреса, как у выключения.
  const renaming = tab === 'accounts' && typeof params.rename === 'string' ? (accounts.find((account) => account.accountId === params.rename) ?? null) : null;
  const removing = tab === 'accounts' && typeof params.remove === 'string' ? (accounts.find((account) => account.accountId === params.remove) ?? null) : null;
  const lines = await getTranslations('agent.ticket.lines');
  return (
    <>
      <PageHeader
        title={c('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, isAdmin ? { label: t('settings.title'), href: '/agent/settings' } : { label: t('settings.title') }, { label: c('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          isAdmin ? (
            // Одна кнопка подключения (ТЗ 19.14; план MR4, решение 0500): вид канала выбирается в меню, подключение на его вкладке.
            <DisclosureMenu name="connect-channel" label={c('connectChannel')} variant="primary">
              <ul className="flex flex-col py-1" data-connect-menu="">
                {CONNECT_TABS.map((key) => (
                  <li key={key}>
                    <Link href={`/agent/settings/channels?tab=${key}`} className="block px-3 py-2 text-sm hover:bg-muted focus-visible:bg-muted">
                      {c(`connectMenu.${key}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </DisclosureMenu>
          ) : undefined
        }
      />
      <SettingsLayout {...await settingsNav('channels')}>
        {isAdmin && <p className="text-secondary-foreground">{c('intro')}</p>}
        {/* Почта работает с этапа 1 и настраивается в своём разделе: здесь ссылка, а не перенос (аудит удобства Н3, решение 0316). */}
        {isAdmin && (
          <p className="text-sm text-secondary-foreground" data-mail-link="">
            {c('mailMoved')}{' '}
            <Link href="/agent/settings/mail" className="font-semibold text-link underline">
              {t('settings.sections.mail.title')}
            </Link>
          </p>
        )}
        <Tabs label={c('tabs.label')} items={channelTabsFor(isAdmin).map((key) => ({ key, href: `/agent/settings/channels?tab=${key}`, label: c(`tabs.${key}`) }))} current={tab} />
        {done && DONE.has(done) && <Alert tone="success">{c(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{c(`errors.${error}`)}</Alert>}
        {disabling && (
          <Card data-channel-confirm="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold">{c('confirmDisableTitle', { name: disabling.name })}</h2>
              <p className="text-sm text-secondary-foreground">{c('confirmDisableText')}</p>
              <div className="flex flex-wrap gap-2">
                <form action={setChannelStatusAction}>
                  <input type="hidden" name="accountId" value={disabling.accountId} />
                  <input type="hidden" name="status" value="disabled" />
                  <SubmitButton variant="danger">
                    {c('confirmDisable')}
                  </SubmitButton>
                </form>
                <Link href="/agent/settings/channels" className={buttonVariants({ variant: 'secondary' })}>
                  {c('cancel')}
                </Link>
              </div>
            </CardContent>
          </Card>
        )}
        {renaming && (
          <Card data-channel-rename="">
            <CardContent className="pt-6">
              <form action={renameChannelAction} className="flex flex-col gap-3">
                <h2 className="text-base font-semibold">{c('renameTitle', { name: renaming.name })}</h2>
                <input type="hidden" name="accountId" value={renaming.accountId} />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="channel-rename">{c('renameLabel')}</Label>
                  <Input id="channel-rename" name="name" defaultValue={renaming.name} required maxLength={100} aria-describedby="channel-rename-hint" />
                  <p id="channel-rename-hint" className="text-sm text-secondary-foreground">
                    {c('renameHint')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <SubmitButton>{c('renameSave')}</SubmitButton>
                  <Link href="/agent/settings/channels" className={buttonVariants({ variant: 'secondary' })}>
                    {c('cancel')}
                  </Link>
                </div>
              </form>
            </CardContent>
          </Card>
        )}
        {removing && (
          <Card data-channel-remove="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold">{c('confirmRemoveTitle', { name: removing.name })}</h2>
              <p className="text-sm text-secondary-foreground">{c('confirmRemoveText')}</p>
              <div className="flex flex-wrap gap-2">
                <form action={deleteChannelAction}>
                  <input type="hidden" name="accountId" value={removing.accountId} />
                  <SubmitButton variant="danger">{c('confirmRemove')}</SubmitButton>
                </form>
                <Link href="/agent/settings/channels" className={buttonVariants({ variant: 'secondary' })}>
                  {c('cancel')}
                </Link>
              </div>
            </CardContent>
          </Card>
        )}
        {editing && editingProfile && (
          <Card data-channel-profile-card="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold">{c('profile.title', { name: editing.name })}</h2>
              <p className="text-sm text-secondary-foreground">{c('profile.text')}</p>
              <ProfileForm accountId={editing.accountId} profile={editingProfile} back="accounts" />
            </CardContent>
          </Card>
        )}
        {tab === 'telegram' && (
        <Card data-telegram-connect="">
          <CardContent className="flex flex-col gap-3 pt-6">
            <h2 className="text-base font-semibold">{c('telegram.title')}</h2>
            <p className="text-secondary-foreground">{c('telegram.text')}</p>
            {telegram.enabled ? (
              <form action={connectTelegramAction} className="flex flex-wrap items-center gap-3">
                <SubmitButton variant={telegram.connected ? 'secondary' : 'primary'} size="small" {...(telegram.connected ? { 'aria-label': c('telegram.reconnectOf') } : {})}>
                  {c(telegram.connected ? 'telegram.reconnect' : 'telegram.connect')}
                </SubmitButton>
                {telegram.connected && <span className="text-sm text-muted-foreground">{c('telegram.reconnectHint')}</span>}
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">{c('telegram.off')}</p>
            )}
            {/* Проверка бота (аудит 06.12.2026, Н7, решение 0318): обычный переход с check=1, проверка только читает. */}
            {telegram.enabled && telegram.connected && (
              <form method="get" className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
                <input type="hidden" name="tab" value="telegram" />
                <input type="hidden" name="check" value="1" />
                <SubmitButton variant="secondary" size="small">
                  {c('telegram.check.run')}
                </SubmitButton>
                <span className="text-sm text-muted-foreground">{c('telegram.check.hint')}</span>
              </form>
            )}
            {telegram.enabled && telegram.connected && params.check === '1' && <TelegramCheck staff={staff} />}
            {/* Ещё один бот по токену от BotFather (решение 0340): токен уходит на сервер и на экран не возвращается. */}
            <form action={connectTelegramTokenAction} className="flex flex-col gap-2 border-t border-border pt-3" data-telegram-add="">
              <h3 className="font-semibold">{c('telegram.add.title')}</h3>
              <p className="text-sm text-muted-foreground">{c('telegram.add.text')}</p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor="telegram-token">{c('telegram.add.token')}</Label>
                  <Input id="telegram-token" name="token" type="password" autoComplete="off" required maxLength={130} />
                </div>
                <SubmitButton variant="secondary" size="small">
                  {c('telegram.add.submit')}
                </SubmitButton>
              </div>
            </form>
          </CardContent>
        </Card>
        )}
        {tab === 'whatsapp' && <WhatsAppSection staff={staff} />}
        {tab === 'telephony' && <TelephonySection staff={staff} selected={typeof params.pbx === 'string' ? params.pbx : null} done={done && PBX_DONE.has(done) ? c(`done.${done}`) : null} error={error && PBX_ERRORS.has(error) ? c(`errors.${error}`) : null} />}
        {tab === 'recording' && <RecordingSection staff={staff} done={recording.done} error={recording.error} />}
        {tab === 'site' && (
          <Card data-site-chat-connect="">
            <CardContent className="flex flex-col gap-3 pt-6">
              <h2 className="text-base font-semibold">{c('site.title')}</h2>
              <p className="text-secondary-foreground">{c('site.text')}</p>
              {siteChat.connected && <p className="text-sm text-muted-foreground">{c('site.connected')}</p>}
              {/* Чатов может быть несколько (решение 0340); у каждого свои адреса сайтов и профиль (план EXT1-3). */}
              <form action={connectSiteChatAction}>
                <SubmitButton size="small" variant={siteChat.connected ? 'secondary' : 'primary'}>
                  {c(siteChat.connected ? 'site.addAnother' : 'site.connect')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}
        {tab === 'site' && <SiteWidgetsSection staff={staff} />}
        {tab === 'groups' && (
          <GroupsSection
            staff={staff}
            groups={groups}
            picking={typeof group === 'string' ? group : null}
            query={typeof gq === 'string' ? gq.slice(0, 100) : ''}
            {...(done && GROUP_DONE.has(done) ? { done } : {})}
            {...(error && GROUP_ERRORS.has(error) ? { error } : {})}
          />
        )}
        {tab !== 'accounts' ? null : accounts.length === 0 ? (
          <Card>
            <EmptyState title={c('emptyTitle')} text={c('emptyText')} />
          </Card>
        ) : (
          <TableFrame label={c('listLabel')}>
            <Table aria-label={c('listLabel')}>
              <THead>
                <tr>
                  {(['name', 'kind', 'profile', 'state', 'month', 'cost', 'check', 'last', 'actions'] as const).map((column) => (
                    <Th key={column}>
                      {c(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {/* Сводная строка групп Telegram (ТЗ 19.14): сами группы на своей вкладке. */}
                {groupSummary.total > 0 && (
                  <Tr data-channel-groups-row="">
                    <th scope="row" className="h-row px-3 py-2 text-start align-middle font-semibold">
                      {c('groupsRow.name')}
                    </th>
                    <Td>{c('groupsRow.kind')}</Td>
                    <Td>{null}</Td>
                    <Td>{c('groupsRow.state', { linked: groupSummary.linked, total: groupSummary.total })}</Td>
                    <Td>{c('groupsRow.month', { count: groupSummary.tickets })}</Td>
                    <Td>{c('none')}</Td>
                    <Td>{c('none')}</Td>
                    <Td>{null}</Td>
                    <Td>
                      <Link href="/agent/settings/channels?tab=groups" className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                        {c('groupsRow.open')}
                      </Link>
                    </Td>
                  </Tr>
                )}
                {accounts.map((account) => (
                  <Tr key={account.accountId} data-channel-account={account.name}>
                    <th scope="row" className="h-row px-3 py-2 text-start align-middle font-semibold">
                      {account.name}
                      {account.isPrimary && (
                        <span className="ms-2 align-middle" data-channel-primary="">
                          <StatusLabel tone="blue">{c('primary')}</StatusLabel>
                        </span>
                      )}
                    </th>
                    <Td>{c(`kinds.${account.kind}`)}</Td>
                    <Td data-channel-profile-summary="">
                      <ProfileSummary profile={profiles.get(account.accountId)} purpose={(p) => c(`profile.purposes.${p}`)} queue={(q) => lines(q)} aiOff={c('profile.aiOff')} summary={(purpose, queue) => c('profile.summary', { purpose, queue })} />
                    </Td>
                    <Td>
                      <StatusLabel tone={account.accountingOnly ? 'teal' : account.status === 'active' ? 'green' : 'gray'}>{c(account.accountingOnly ? 'states.accountingOnly' : `states.${account.status}`)}</StatusLabel>
                    </Td>
                    <Td>{c(account.monthUnit, { count: account.monthCount })}</Td>
                    <Td data-channel-cost="">{account.costUsd === null ? c('none') : money(Number(account.costUsd))}</Td>
                    <Td data-channel-check="">
                      <CheckCell check={account.check} text={(key, values) => c(`check.${key}`, values)} date={(value) => d.dateTime(value)} none={c('none')} />
                    </Td>
                    <Td>{account.lastInboundOn ? d.dateTime(account.lastInboundOn) : c('never')}</Td>
                    <Td>
                      {/* Кнопки в обёртке, а не flex у самой ячейки: ячейка с flex выпадает из строки таблицы (HDH1, Д4). */}
                      <div className="flex flex-wrap gap-2">
                        {account.kind !== 'test' && (
                          <form method="get">
                            <input type="hidden" name="profile" value={account.accountId} />
                            <SubmitButton variant="secondary" size="small" aria-label={c('profile.editOf', { name: account.name })}>
                              {c('profile.edit')}
                            </SubmitButton>
                          </form>
                        )}
                        <form method="get">
                          <input type="hidden" name="rename" value={account.accountId} />
                          <SubmitButton variant="secondary" size="small" aria-label={c('renameOf', { name: account.name })}>
                            {c('rename')}
                          </SubmitButton>
                        </form>
                        {!account.isPrimary && account.kind !== 'test' && (
                          <form action={setPrimaryChannelAction}>
                            <input type="hidden" name="accountId" value={account.accountId} />
                            {/* Основной канал меняет путь уведомлений и звонков: сначала вопрос (HDH1, У5). */}
                            <ConfirmSubmit size="small" label={c('makePrimary')} ariaLabel={c('makePrimaryOf', { name: account.name })} question={c('makePrimaryQuestion', { name: account.name })} confirm={c('makePrimaryConfirm')} cancel={c('cancel')} />
                          </form>
                        )}
                        {account.status === 'active' ? (
                          <form method="get">
                            <input type="hidden" name="confirm" value={account.accountId} />
                            <SubmitButton variant="secondary" size="small" aria-label={c('disableOf', { name: account.name })}>
                              {c('disable')}
                            </SubmitButton>
                          </form>
                        ) : (
                          <form action={setChannelStatusAction}>
                            <input type="hidden" name="accountId" value={account.accountId} />
                            <input type="hidden" name="status" value="active" />
                            <SubmitButton variant="secondary" size="small" aria-label={c('enableOf', { name: account.name })}>
                              {c('enable')}
                            </SubmitButton>
                          </form>
                        )}
                        {/* Удаление только у канала без приёма: работавший канал выключается (ответ владельца 15.12.2026). */}
                        {account.lastInboundOn === null && account.monthCount === 0 && (
                          <form method="get">
                            <input type="hidden" name="remove" value={account.accountId} />
                            <SubmitButton variant="secondary" size="small" aria-label={c('removeOf', { name: account.name })}>
                              {c('remove')}
                            </SubmitButton>
                          </form>
                        )}
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        )}
        {tab === 'accounts' && testChannel && (
          <Card>
            <CardContent className="pt-6">
              <CreateTestChannel
                hubUrl={getEnv().HUB_URL}
                labels={{
                  title: c('test.title'),
                  name: c('test.name'),
                  defaultName: c('test.defaultName'),
                  submit: c('test.submit'),
                  created: c('test.created'),
                  address: c('test.address'),
                  copy: c('test.copy'),
                  copied: c('test.copied'),
                  errors: Object.fromEntries([...ERRORS].map((code) => [code, c(`errors.${code}`)])),
                }}
              />
            </CardContent>
          </Card>
        )}
      </SettingsLayout>
    </>
  );
}

const CONNECT_TABS = ['telegram', 'whatsapp', 'site', 'telephony'] as const;

/** Столбец "Проверка" (ТЗ 19.14): сохранённый итог проверки бота, число утверждённых шаблонов, запись разговоров. */
function CheckCell({ check, text, date, none }: { check: AccountCheck | null; text: (key: 'telegramOk' | 'telegramPrivacyOff' | 'telegramNever' | 'templates' | 'recordingOn' | 'recordingOff', values?: Record<string, string | number>) => string; date: (value: Date) => string; none: string }) {
  if (!check) return <>{none}</>;
  if (check.kind === 'templates') return <>{text('templates', { count: check.approved })}</>;
  if (check.kind === 'recording') return <>{text(check.on ? 'recordingOn' : 'recordingOff')}</>;
  if (check.privacyOff) return <StatusLabel tone="danger">{text('telegramPrivacyOff')}</StatusLabel>;
  return <>{check.checkedOn ? text('telegramOk', { date: date(check.checkedOn) }) : text('telegramNever')}</>;
}

/** Краткая строка профиля в списке каналов: назначение и очередь, отдельной строкой "AI выключен". */
function ProfileSummary({ profile, purpose, queue, aiOff, summary }: { profile: AccountProfile | undefined; purpose: (p: AccountProfile['purpose']) => string; queue: (q: AccountProfile['queue']) => string; aiOff: string; summary: (purpose: string, queue: string) => string }) {
  if (!profile) return null;
  return (
    <>
      {summary(purpose(profile.purpose), queue(profile.queue))}
      {!profile.aiEnabled && <span className="block text-muted-foreground">{aiOff}</span>}
    </>
  );
}
