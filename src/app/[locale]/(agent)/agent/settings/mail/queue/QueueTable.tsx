import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import type { InboundQueueRow, OutboxQueueRow, QueueReason } from '@/modules/hdn/api/mail-queue';
import { Card, CardContent } from '@/ui/components/card';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';

// Таблицы экрана "Очередь писем" (план W9, задача 1, решение 2). Тема, адрес и причина выводятся как текст: разметка
// из письма не исполняется. Текста письма, заголовков и ссылки на исходное письмо в данных строки нет.

const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground';
const cell = 'px-3 py-2 align-top';
const link = 'text-link underline-offset-2 hover:underline';

const STATUS_TONES: Record<OutboxQueueRow['status'], StatusTone> = { queued: 'orange', sent: 'blue', delivered: 'green', failed: 'danger', skipped: 'gray' };
const KIND_TONES: Record<InboundQueueRow['kind'], StatusTone> = { review: 'orange', rate_limited: 'purple', spam: 'gray', stale: 'danger' };

type Lookup = { names: Map<string, string>; numbers: Map<string, number> };

async function texts() {
  return { t: await getTranslations('agent.settings.mail.queue'), locale: (await getLocale()) as Locale };
}

function Empty({ text }: { text: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-secondary-foreground">{text}</p>
      </CardContent>
    </Card>
  );
}

function TicketLink({ ticketId, numbers, none }: { ticketId: string | null; numbers: Map<string, number>; none: string }) {
  const number = ticketId ? numbers.get(ticketId) : undefined;
  return number ? (
    <Link href={`/agent/tickets/${number}`} className={link}>
      SUP-{number}
    </Link>
  ) : (
    <>{none}</>
  );
}

export async function OutboxTable({ rows, lookup, tab, selectable }: { rows: OutboxQueueRow[]; lookup: Lookup; tab: 'sent' | 'failed'; selectable?: boolean }) {
  const { t, locale } = await texts();
  if (rows.length === 0) return <Empty text={t(`empty.${tab}`)} />;
  const reason = (value: QueueReason | null) =>
    value ? [value.code ? t(`reasons.${value.code}`) : null, value.detail || null].filter(Boolean).join(': ') : t('none');
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            {selectable && <th scope="col" className={head}>{t('columns.select')}</th>}
            <th scope="col" className={head}>{t('columns.time')}</th>
            <th scope="col" className={head}>{t('columns.template')}</th>
            <th scope="col" className={head}>{t('columns.recipient')}</th>
            <th scope="col" className={head}>{t('columns.ticket')}</th>
            <th scope="col" className={head}>{t('columns.status')}</th>
            <th scope="col" className={head}>{t('columns.attempts')}</th>
            <th scope="col" className={head}>{t('columns.reason')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const time = formatDateTime(row.createdOn, locale);
            return (
              <tr key={row.outboxId} className="border-b border-border last:border-b-0">
                {selectable && (
                  <td className={cell}>
                    {row.status === 'failed' && (
                      <input type="checkbox" name="ids" value={row.outboxId} form="mail-queue-retry" aria-label={t('selectRow', { time })} className="size-4 accent-primary" />
                    )}
                  </td>
                )}
                <td className={`${cell} whitespace-nowrap`}>{time}</td>
                <td className={`${cell} font-mono text-xs`}>{row.template}</td>
                <td className={`${cell} wrap-anywhere`}>
                  {row.recipientKind === 'oncall' ? (
                    <>
                      {t('oncall')}
                      {row.recipient && <span className="block text-xs text-secondary-foreground">{row.recipient}</span>}
                    </>
                  ) : (
                    (row.recipientUserId && lookup.names.get(row.recipientUserId)) || t('unknownUser')
                  )}
                </td>
                <td className={`${cell} whitespace-nowrap`}>
                  <TicketLink ticketId={row.ticketId} numbers={lookup.numbers} none={t('none')} />
                </td>
                <td className={cell}>
                  <StatusLabel tone={STATUS_TONES[row.status]}>{t(`statuses.${row.status}`)}</StatusLabel>
                </td>
                <td className={cell}>{row.attempts}</td>
                <td className={`${cell} wrap-anywhere`}>{reason(row.reason)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

export async function InboundTable({ rows, numbers }: { rows: InboundQueueRow[]; numbers: Map<string, number> }) {
  const { t, locale } = await texts();
  if (rows.length === 0) return <Empty text={t('empty.inbound')} />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={head}>{t('columns.time')}</th>
            <th scope="col" className={head}>{t('columns.from')}</th>
            <th scope="col" className={head}>{t('columns.subject')}</th>
            <th scope="col" className={head}>{t('columns.kind')}</th>
            <th scope="col" className={head}>{t('columns.ticket')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.inboundId} className="border-b border-border last:border-b-0">
              <td className={`${cell} whitespace-nowrap`}>{formatDateTime(row.receivedOn, locale)}</td>
              <td className={`${cell} wrap-anywhere`}>{row.fromAddress}</td>
              <td className={`${cell} wrap-anywhere`}>{row.subject || t('none')}</td>
              <td className={cell}>
                <StatusLabel tone={KIND_TONES[row.kind]}>{t(`kinds.${row.kind}`)}</StatusLabel>
              </td>
              <td className={`${cell} whitespace-nowrap`}>
                <TicketLink ticketId={row.ticketId} numbers={numbers} none={t('none')} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
