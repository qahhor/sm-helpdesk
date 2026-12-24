import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import type { InboundQueueRow, OutboxQueueRow, QueueReason } from '@/modules/hdn/api/mail-queue';
import { Card, CardContent } from '@/ui/components/card';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { formatTicketRef } from '@/lib/ticket-ref';

// Таблицы экрана "Очередь писем" (план W9, задача 1, решение 2). Тема, адрес и причина выводятся как текст: разметка
// из письма не исполняется, адреса почты в причине скрыты (queueReason). Текста письма, заголовков и ссылки на
// исходное письмо в данных строки нет.

const head = 'bg-card-soft px-3 py-3 text-start text-xs font-medium text-secondary-foreground';
const cell = 'px-3 py-3 align-top wrap-anywhere';
const link = 'text-link underline-offset-2 hover:underline';

const STATUS_TONES: Record<OutboxQueueRow['status'], StatusTone> = { queued: 'orange', sent: 'blue', delivered: 'green', read: 'teal', failed: 'danger', skipped: 'gray', waiting: 'purple' };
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
      {formatTicketRef(number)}
    </Link>
  ) : (
    <>{none}</>
  );
}

/** Подпись и значение в блоке строки узкой карточки. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs font-medium text-secondary-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

// Таблица только в широкой карточке (от 48rem, контейнерный запрос по шкале Tailwind): в более узкой столбцы сжимались
// до слова, и причина уходила за край карточки. В узкой карточке каждая строка очереди выводится отдельным блоком:
// время, статус и причина сверху, остальное ниже. Флажок повтора есть в обоих видах, повторы значений убирает действие.
const wide = 'hidden overflow-x-auto @3xl:block';
const narrow = 'flex flex-col @3xl:hidden';
// Со столбцом "Выбрать" (во вкладке есть письмо для повтора) таблице нужна карточка шире: на окне 1280 причина уходила
// за правый край (решение 0227, пункт 10). Такая таблица показывается от 64rem, до этого строки идут блоками с
// флажком в каждой (решение 0228, пункт 3).
const wideSelectable = 'hidden overflow-x-auto @5xl:block';
const narrowSelectable = 'flex flex-col @5xl:hidden';
const entry = 'flex flex-col gap-2 border-b border-border px-3 py-3 text-sm last:border-b-0';

export async function OutboxTable({ rows, lookup, tab, selectable }: { rows: OutboxQueueRow[]; lookup: Lookup; tab: 'sent' | 'failed'; selectable?: boolean }) {
  const { t, locale } = await texts();
  if (rows.length === 0) return <Empty text={t(`empty.${tab}`)} />;
  const reason = (value: QueueReason | null) =>
    value ? [value.code ? t(`reasons.${value.code}`, { status: value.status ?? 0 }) : null, value.detail || null].filter(Boolean).join(': ') : t('none');
  const showReason = tab === 'failed' || rows.some(row => row.reason);
  const view = rows.map((row) => {
    const time = formatDateTime(row.createdOn, locale);
    const name = row.recipientKind === 'oncall' ? row.recipient || t('oncall') : (row.recipientUserId && lookup.names.get(row.recipientUserId)) || t('unknownUser');
    const box = () =>
      selectable && row.retryable ? (
        <input
          type="checkbox"
          name="ids"
          value={row.outboxId}
          form="mail-queue-retry"
          aria-label={t('selectRow', { template: row.template, recipient: name, time })}
          className="size-5 accent-primary"
        />
      ) : null;
    const recipient =
      row.recipientKind === 'oncall' ? (
        <>
          {t('oncall')}
          {row.recipient && <span className="block wrap-anywhere text-xs text-secondary-foreground">{row.recipient}</span>}
        </>
      ) : (
        name
      );
    const label = t.has(`templates.${row.template}`) ? t(`templates.${row.template}`) : row.template;
    const status = row.reason?.code === 'delayed' && row.status === 'sent'
      ? <StatusLabel tone="orange" className="whitespace-normal">{t('reasons.delayed')}</StatusLabel>
      : <StatusLabel tone={STATUS_TONES[row.status]} className="whitespace-normal">{t(`statuses.${row.status}`)}</StatusLabel>;
    return { row, time, box, recipient, text: reason(row.reason), label, status };
  });
  return (
    <Card className="@container">
      <ul className={selectable ? narrowSelectable : narrow}>
        {view.map(({ row, time, box, recipient, text, label, status }) => (
          <li key={row.outboxId} data-queue-entry className={entry}>
            <div className="flex flex-wrap items-center gap-2">
              {box()}
              <span className="font-medium">{time}</span>
              {status}
            </div>
            {row.reason && <p data-queue-reason className="wrap-anywhere">
              <span className="text-secondary-foreground">{t('columns.reason')}: </span>
              {text}
            </p>}
            <dl className="grid grid-cols-2 gap-2">
              <Field label={t('columns.recipient')}>{recipient}</Field>
              <Field label={t('columns.ticket')}>
                <TicketLink ticketId={row.ticketId} numbers={lookup.numbers} none={t('none')} />
              </Field>
              <Field label={t('columns.template')}>
                <span title={row.template}>{label}</span>
              </Field>
              <Field label={t('columns.attempts')}>{row.attempts}</Field>
            </dl>
          </li>
        ))}
      </ul>
      <div className={selectable ? wideSelectable : wide}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              {selectable && <th scope="col" className={head}>{t('columns.select')}</th>}
              <th scope="col" className={head}>{t('columns.template')} / {t('columns.time')}</th>
              <th scope="col" className={head}>{t('columns.recipient')}</th>
              <th scope="col" className={head}>{t('columns.ticket')}</th>
              <th scope="col" className={head}>{t('columns.status')}</th>
              {showReason && <th scope="col" className={head}>{t('columns.reason')}</th>}
            </tr>
          </thead>
          <tbody>
            {view.map(({ row, time, box, recipient, text, label, status }) => (
              <tr key={row.outboxId} data-queue-entry className="border-b border-border last:border-b-0 hover:bg-card-soft">
                {selectable && <td className={cell}>{box()}</td>}
                <td className={cell}>
                  <span className="font-medium" title={row.template}>{label}</span>
                  <span className="mt-1 block text-xs tabular-nums text-secondary-foreground">{time}</span>
                </td>
                <td className={`${cell} min-w-32 wrap-anywhere`}>{recipient}</td>
                <td className={`${cell} whitespace-nowrap`}>
                  <TicketLink ticketId={row.ticketId} numbers={lookup.numbers} none={t('none')} />
                </td>
                <td className={cell}>
                  {status}
                  <span className="mt-1 block text-xs text-secondary-foreground">{t('columns.attempts')} {row.attempts}</span>
                </td>
                {showReason && <td data-queue-reason className={`${cell} min-w-64 wrap-anywhere`}>
                  {text}
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export async function InboundTable({ rows, numbers }: { rows: InboundQueueRow[]; numbers: Map<string, number> }) {
  const { t, locale } = await texts();
  if (rows.length === 0) return <Empty text={t('empty.inbound')} />;
  return (
    <Card className="@container">
      <ul className={narrow}>
        {rows.map((row) => (
          <li key={row.inboundId} data-queue-entry className={entry}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{formatDateTime(row.receivedOn, locale)}</span>
              <StatusLabel tone={KIND_TONES[row.kind]}>{t(`kinds.${row.kind}`)}</StatusLabel>
            </div>
            <dl className="grid grid-cols-1 gap-2">
              <Field label={t('columns.subject')}>{row.subject || t('none')}</Field>
              <Field label={t('columns.from')}>{row.fromAddress}</Field>
              <Field label={t('columns.ticket')}>
                <TicketLink ticketId={row.ticketId} numbers={numbers} none={t('none')} />
              </Field>
            </dl>
          </li>
        ))}
      </ul>
      <div className={wide}>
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
              <tr key={row.inboundId} data-queue-entry className="border-b border-border last:border-b-0 hover:bg-card-soft">
                <td className={cell}>{formatDateTime(row.receivedOn, locale)}</td>
                <td className={`${cell} min-w-32 wrap-anywhere`}>{row.fromAddress}</td>
                <td className={`${cell} min-w-64 wrap-anywhere`}>{row.subject || t('none')}</td>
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
      </div>
    </Card>
  );
}
