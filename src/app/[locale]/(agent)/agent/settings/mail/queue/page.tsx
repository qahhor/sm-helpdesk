import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { listInboundReview, listOutbox, MAIL_TEMPLATES, mailQueueCounts, QUEUE_CHANNELS, QUEUE_TABS, type QueueChannel, type QueueTab } from '@/modules/hdn/api/mail-queue';
import { ticketNumbersForStaff } from '@/modules/hdt/api/ticket-numbers';
import { findUserIds, namesOf, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { Card } from '@/ui/components/card';
import { tabClass, MAIL } from '../editor';
import { settingsNav } from '../../sections';
import { retryAction } from './actions';
import { InboundTable, OutboxTable } from './QueueTable';
import { RetryForm } from './RetryForm';

export const generateMetadata = localizedTitle('agent.settings.mail.queue.title');

// "Очередь писем" (FR-ADM-08, ТЗ 13 "Почта"; план W9, задача 1, решения 1-3): отдельная страница раздела
// "Уведомления и почта", только администратор портала (решение 0019). Вкладки и канал ссылками, листание по ключу.
// Во вкладке ошибок недоставленные письма можно отправить снова (задача 1b, решение 0186).

type Search = {
  tab?: string | string[];
  channel?: string | string[];
  before?: string | string[];
  q?: string | string[];
  template?: string | string[];
  done?: string;
  error?: string;
  count?: string;
  of?: string;
};

// Коды отказа повтора из модуля hdn (решение 0186 и правки после проверки W9). Неизвестный код: общий текст.
const ERRORS = new Set(['forbidden', 'invalid_input', 'stale_session', 'retry_expired', 'retry_fallback_sent']);
// Предел повтора за одно действие, как RETRY_MAX модуля hdn: больше модуль сам отклоняет.
const RETRY_MAX = 50;
const count = (value: string | undefined) => Math.min(Math.max(Number.parseInt(value ?? '0', 10) || 0, 0), RETRY_MAX);

export default async function MailQueuePage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const tq = await getTranslations('agent.settings.mail.queue');
  const params = await searchParams;
  const rawTab = firstParam(params.tab);
  const rawChannel = firstParam(params.channel);
  const tab: QueueTab = (QUEUE_TABS as readonly string[]).includes(rawTab ?? '') ? (rawTab as QueueTab) : 'sent';
  const channel: QueueChannel = (QUEUE_CHANNELS as readonly string[]).includes(rawChannel ?? '') ? (rawChannel as QueueChannel) : 'email';
  const before = firstParam(params.before)?.slice(0, 100);
  // Поиск и отбор по шаблону (план HDN1, часть Д): только во вкладках исходящих. Получателей по имени или адресу находит
  // hdu под актором сотрудника; адрес пользователя на экран не выходит.
  const q = tab === 'inbound' ? '' : (firstParam(params.q) ?? '').trim().slice(0, 200);
  const rawTemplate = firstParam(params.template);
  const template = tab !== 'inbound' && (MAIL_TEMPLATES as readonly string[]).includes(rawTemplate ?? '') ? rawTemplate : undefined;
  const locale = await getLocale();
  const done = firstParam(params.done) === 'retried' ? { count: count(firstParam(params.count)), of: count(firstParam(params.of)) } : null;
  const rawError = firstParam(params.error);
  const error = rawError ? (ERRORS.has(rawError) ? rawError : 'other') : null;

  const [counts, nav, page] = await Promise.all([
    mailQueueCounts(staff, { channel }),
    settingsNav('mail'),
    tab === 'inbound'
      ? listInboundReview(staff, { before })
      : (async () => listOutbox(staff, { tab, channel, before, ...(q ? { q, userIds: await findUserIds(staff, q) } : {}), ...(template ? { template } : {}) }))(),
  ]);
  const ticketIds = page.rows.flatMap((row) => (row.ticketId ? [row.ticketId] : []));
  const userIds = page.rows.flatMap((row) => ('recipientUserId' in row && row.recipientUserId ? [row.recipientUserId] : []));
  const [numbers, names] = await Promise.all([ticketNumbersForStaff(staff, [...new Set(ticketIds)]), namesOf(staff.actor, userIds)]);

  // Повтор только во вкладке ошибок и только для писем, которые сервис не принял (решение 0186).
  const retryable = tab === 'failed' && page.rows.some((row) => 'retryable' in row && row.retryable);

  // Поиск держится при листании и смене канала; смена вкладки его сбрасывает.
  const href = (changes: { tab?: QueueTab; channel?: QueueChannel; before?: string }) => {
    const next = { tab, channel, ...changes };
    const query = new URLSearchParams();
    if (next.tab !== 'sent') query.set('tab', next.tab);
    if (next.channel !== 'email' && next.tab !== 'inbound') query.set('channel', next.channel);
    if (!changes.tab && q) query.set('q', q);
    if (!changes.tab && template) query.set('template', template);
    if (changes.before) query.set('before', changes.before);
    const text = query.toString();
    return `/agent/settings/mail/queue${text ? `?${text}` : ''}`;
  };

  return (
    <>
      <PageHeader
        title={tq('title')}
        action={<Link href={MAIL} className={buttonVariants({ variant: 'secondary' })}>{tq('back')}</Link>}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: t('settings.mail.title'), href: '/agent/settings/mail' },
          { label: tq('title') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {/* Итог повтора получает фокус (FocusNotice); ноль вернувшихся писем не успех, а нейтральное сообщение. */}
        {done && (
          <FocusNotice>
            {done.count === 0 ? (
              <Alert tone="info">{tq('done.none')}</Alert>
            ) : (
              <Alert tone="success">{done.of > done.count ? tq('done.partial', { count: done.count, total: done.of }) : tq('done.retried', { count: done.count })}</Alert>
            )}
          </FocusNotice>
        )}
        {error && (
          <FocusNotice>
            <Alert tone="danger">
              {tq(`errors.${error}`)}
              {error === 'stale_session' && (
                <>
                  {' '}
                  <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/mail/queue?tab=failed`)}`} className="font-semibold underline">
                    {tq('reauth')}
                  </a>
                </>
              )}
            </Alert>
          </FocusNotice>
        )}
        {/* На узком экране вкладки переносятся на вторую строку, а не обрезаются у края. */}
        <nav aria-label={tq('tabsLabel')} className="flex flex-wrap gap-1 border-b border-border">
          {QUEUE_TABS.map((key) => (
            <Link key={key} href={href({ tab: key })} aria-current={tab === key ? 'page' : undefined} className={tabClass(tab === key)}>
              {tq('tabCount', { label: tq(`tabs.${key}`), count: counts[key] })}
            </Link>
          ))}
        </nav>
        <Card className="flex min-w-0 flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-secondary-foreground">{tq('countsNote')}</p>
            {tab !== 'inbound' && (
              <nav aria-label={tq('channelLabel')} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-secondary-foreground">{tq('channelLabel')}:</span>
                {QUEUE_CHANNELS.map((key) => (
                  <Link
                    key={key}
                    href={href({ channel: key })}
                    aria-current={channel === key ? 'page' : undefined}
                    className={buttonVariants({ variant: channel === key ? 'primary' : 'secondary', size: 'small' })}
                  >
                    {tq(`channels.${key}`)}
                  </Link>
                ))}
              </nav>
            )}
          </div>
          {tab !== 'inbound' && (
            <form method="get" role="search" aria-label={tq('search.label')} className="flex flex-wrap items-end gap-3" data-queue-search="">
              {tab !== 'sent' && <input type="hidden" name="tab" value={tab} />}
              {channel !== 'email' && <input type="hidden" name="channel" value={channel} />}
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                <Label htmlFor="queue-q">{tq('search.q')}</Label>
                <Input id="queue-q" name="q" type="search" maxLength={200} defaultValue={q} placeholder={tq('search.placeholder')} />
              </div>
              <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                <Label htmlFor="queue-template">{tq('search.template')}</Label>
                <Select id="queue-template" name="template" defaultValue={template ?? ''}>
                  <option value="">{tq('search.anyTemplate')}</option>
                  {MAIL_TEMPLATES.map((value) => (
                    <option key={value} value={value}>
                      {tq(`templates.${value}`)}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitButton className="h-field">{tq('search.apply')}</SubmitButton>
              {(q || template) && (
                <Link href={href({ tab })} className={buttonVariants({ variant: 'ghost', size: 'small' })}>
                  {tq('search.reset')}
                </Link>
              )}
            </form>
          )}
          <p className="text-sm text-secondary-foreground">{tq(`hint.${tab}`)}</p>
        </Card>
        {tab !== 'inbound' && (q || template) && page.rows.length === 0 ? (
          <Alert tone="info">{tq('search.nothing')}</Alert>
        ) : tab === 'inbound' ? (
          <InboundTable rows={page.rows as Awaited<ReturnType<typeof listInboundReview>>['rows']} numbers={numbers} />
        ) : (
          <OutboxTable key={href({}) + (before ?? '')} rows={page.rows as Awaited<ReturnType<typeof listOutbox>>['rows']} lookup={{ names, numbers }} tab={tab} selectable={retryable} />
        )}
        {retryable && (
          <RetryForm key={href({}) + (before ?? '')} fields={{ channel, q, template: template ?? '', before: before ?? '' }}
            action={retryAction}
            labels={{
              intro: tq('retryIntro'),
              open: tq('retry'),
              titles: Array.from({ length: RETRY_MAX + 1 }, (_, n) => tq('confirmTitle', { count: n })),
              text: tq('confirmText'),
              selected: tq('selected'),
              none: tq('errors.invalid_input'),
              confirm: tq('confirm'),
              sending: tq('sending'),
              cancel: tq('cancel'),
              close: tq('close'),
            }}
          />
        )}

        {(before || page.next) && (
          <nav aria-label={tq('pagingLabel')} className="flex flex-wrap gap-2">
            {before && (
              <Link href={href({})} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                {tq('first')}
              </Link>
            )}
            {page.next && (
              <Link href={href({ before: page.next })} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                {tq('next')}
              </Link>
            )}
          </nav>
        )}
      </SettingsLayout>
    </>
  );
}
