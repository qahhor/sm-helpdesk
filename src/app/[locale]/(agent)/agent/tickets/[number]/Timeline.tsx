import { LockKeyhole } from 'lucide-react';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { type AgentFileView, type AgentTicketView, type AgentTimelineEntry, earlierLink, queueReturnHref, TIMELINE_PAGE } from '@/modules/hdt/api';
import { ChannelIcon } from './ChannelIcon';
import { Link } from '@/i18n/navigation';
import { Markdown } from '@/ui/components/markdown';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AgentMark } from '@/ui/components/AgentMark';
import { cn } from '@/ui/cn';
import { FlagAiAnswer } from './FlagAiAnswer';
import { translateMessageAction } from './ai-actions';
import type { TicketPageSearch } from './loader';
import { chatHref, chatLocation } from '../../chats/inbox';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { priorityText } from '@/ui/ticket-status';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { RefreshWhilePending } from '@/ui/components/RefreshWhilePending';
import type { TranscriptState } from '@/modules/hdh/api/recordings';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

/** Цвет состояния доставки в канал (CH-17): в очереди, отправлено, доставлено, прочитано, ошибка. */
const DELIVERY_TONE: Record<string, 'gray' | 'blue' | 'green' | 'teal' | 'danger'> = { queued: 'gray', sent: 'blue', delivered: 'green', read: 'teal', failed: 'danger' };

// Переписка и история обращения у сотрудника (FR-AG-04, UX-A-14, UX-A-15): описание, сообщения с заметками,
// события, файлы. Серверный компонент, скриптов не добавляет. Вынесен из страницы (аудит 23.11.2026, находка A8).

type Props = {
  ticket: AgentTicketView;
  /** Контекст списка, из которого открыто обращение, сохраняется при раскрытии истории. */
  from: TicketPageSearch;
  /** Может ли сотрудник отметить ответ помощника неверным (FR-AI-16): ведёт обращения. */
  canFlag?: boolean;
  /** Машинные переводы сообщений клиента (FR-AG-11): по идентификатору сообщения; canTranslate: кнопка "Перевести". */
  translations?: { canTranslate: boolean; byMessage: Map<string, { status: 'pending' | 'ready' | 'failed'; text: string | null }> };
  /** Ссылка "Расшифровка" у голосовых вложений (веха C7, CH-30): расшифровка включена, сотрудник линии. */
  voiceTranscripts?: boolean;
  /** Состояния расшифровок голосовых вложений (VC1-1): по идентификатору вложения. */
  voiceStates?: Map<string, TranscriptState>;
  /** Текст сотрудника до машинного перевода на язык клиента по сообщению (CMP1-1, часть В): только сотрудникам. */
  originals?: Map<string, { body: string }>;
};

const EVENT =
  "flex items-center gap-3 text-xs text-muted-foreground before:h-px before:min-w-4 before:flex-1 before:bg-border before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']";

// Сторона сообщения определяется источником, а не именем. Заметка всегда выделена отдельно.
function ThreadMessage({ name, author, internal = false, id, children }: {
  name: string;
  author: string;
  internal?: boolean;
  id?: string;
  children: ReactNode;
}) {
  const outgoing = !internal && (author === 'staff' || author === 'agent' || author === 'ai');
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  return (
    <div className={cn('flex min-w-0 items-end gap-2', outgoing && 'flex-row-reverse')} data-side={internal ? 'note' : author}>
      {!internal && (
        <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-chip text-xs font-semibold',
          outgoing ? 'bg-primary text-primary-foreground' : 'bg-background text-secondary-foreground')}>
          {initials}
        </span>
      )}
      <article
        id={id}
        data-internal={internal ? '' : undefined}
        className={cn(
          'flex min-w-0 scroll-mt-header flex-col gap-1.5 rounded-card px-3 py-2.5 text-sm leading-relaxed wrap-anywhere',
          internal ? 'flex-1 bg-warning-bg tablet:mx-10' : 'tablet:max-w-5/6',
          !internal && (outgoing ? 'rounded-ee-bubble-tail bg-selected' : 'rounded-es-bubble-tail bg-background'),
        )}
      >
        {children}
      </article>
    </div>
  );
}

export async function TicketTimeline({ ticket, from, canFlag = false, translations, voiceTranscripts = false, voiceStates, originals }: Props) {
  const href = from.inbox === 'chats' && !from.queue ? chatHref(chatLocation(from), ticket.number) : queueReturnHref(from);
  const older = new URLSearchParams(href.split('?')[1]);
  older.set('shown', String(ticket.shown + TIMELINE_PAGE));
  const t = await getTranslations('agent');
  const d = await getDates();
  const when = (date: Date) => d.dateTime(date);
  const timestamp = (date: Date) => (
    <time dateTime={date.toISOString()} title={when(date)} className="text-xs tabular-nums text-secondary-foreground">
      {d.time(date)}
    </time>
  );
  const statusName = (status: unknown) => (typeof status === 'string' && t.has(`queues.statuses.${status}`) ? t(`queues.statuses.${status}`) : String(status ?? ''));

  const files = (list: AgentFileView[]) =>
    list.length > 0 && (
      <ul className="flex flex-wrap gap-3" aria-label={t('ticket.files')}>
        {list.map((file) => (
          <li key={file.attachmentId} className="flex max-w-full flex-col gap-1 text-sm">
            {file.canOpen ? (
              <>
                <span className="flex flex-wrap items-center gap-2">
                  <a href={`/api/attachments/${file.attachmentId}`} className="break-all text-link underline-offset-2 hover:underline">
                    {file.fileName}
                  </a>
                  {file.canPreview && (
                    <a
                      href={`/api/attachments/${file.attachmentId}?inline=1`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-link underline-offset-2 hover:underline"
                    >
                      {t('ticket.preview')}
                    </a>
                  )}
                  {voiceTranscripts && file.mime.startsWith('audio/') && (
                    <Link href={`/agent/calls/voice/${file.attachmentId}`} className="text-xs text-link underline-offset-2 hover:underline" data-voice-transcript="">
                      {t(`ticket.voiceStates.${voiceStates?.get(file.attachmentId) ?? 'none'}`)}
                    </Link>
                  )}
                </span>
                {/* Плеер голосового (VC1-1, решение 0441): файл по проверке прав и ссылке хранилища на 60 секунд, без предзагрузки. */}
                {file.mime.startsWith('audio/') && (
                  <audio controls preload="none" src={`/api/attachments/${file.attachmentId}?inline=1`} className="max-w-full" aria-label={t('ticket.voicePlayer', { name: file.fileName })} data-voice-player="">
                    <track kind="captions" />
                  </audio>
                )}
              </>
            ) : (
              <span className="break-all" data-scan={file.scanStatus}>
                {file.fileName} <span className="text-muted-foreground">({t(`ticket.scan.${file.scanStatus}`)})</span>
              </span>
            )}
            {file.isInternal && <span className="text-xs text-muted-foreground">{t('ticket.internalFile')}</span>}
          </li>
        ))}
      </ul>
    );

  const eventText = (entry: Extract<AgentTimelineEntry, { type: 'event' }>): string => {
    const p = entry.payload;
    const actor = entry.actorName ?? t('ticket.system');
    switch (entry.kind) {
      case 'status':
        return t('ticket.events.status', { actor, from: statusName(p.from), to: statusName(p.to) });
      case 'priority':
        // Подтверждение приоритета без смены значения (проверка интерфейса, U17): не "P2 > P2", а "P2 подтверждён".
        if (p.from !== undefined && p.from === p.to) return t('ticket.events.priorityConfirmed', { actor, to: priorityText(String(p.to ?? '')), reason: String(p.reason ?? '') });
        return t('ticket.events.priority', { actor, from: priorityText(String(p.from ?? '')), to: priorityText(String(p.to ?? '')), reason: String(p.reason ?? '') });
      case 'assignee':
        return p.toName ? t('ticket.events.assignee', { actor, to: String(p.toName) }) : t('ticket.events.unassigned', { actor });
      case 'queue':
        // Передача в продажи и из продаж (EXT1-5, решение 0348): с пояснением.
        if (p.from !== undefined && p.to === 'sales') return t('ticket.events.toSales', { actor, explanation: String(p.explanation ?? '') });
        if (p.from === 'sales') return t('ticket.events.fromSales', { actor, explanation: String(p.explanation ?? '') });
        if (p.from !== undefined && p.to === 'l1') return t('ticket.events.returned', { actor, explanation: String(p.explanation ?? '') });
        if (p.from !== undefined)
          return t('ticket.events.transferred', {
            actor,
            reason: t.has(`ticket.transfer.reasons.${String(p.reason)}`) ? t(`ticket.transfer.reasons.${String(p.reason)}`) : String(p.reason ?? ''),
            checked: String(p.checked ?? ''),
            needed: String(p.needed ?? ''),
          });
        return t('ticket.events.queue', { actor, to: t.has(`ticket.lines.${String(p.to)}`) ? t(`ticket.lines.${String(p.to)}`) : String(p.to ?? '') });
      case 'merge':
        return typeof p.from === 'number' ? t('ticket.events.mergedFrom', { actor, number: formatTicketRef(p.from) }) : t('ticket.events.merge', { actor });
      case 'tag':
        return t(p.action === 'removed' ? 'ticket.events.tagRemoved' : 'ticket.events.tagAdded', { actor, name: String(p.name ?? '') });
      case 'rule': {
        // Срабатывание правила автоматизации (FR-AUTO-09): название правила и что оно сделало, с прежним и новым значением.
        const label = (action: string, value: unknown): string => {
          if (value === null || value === undefined) return '';
          const text = String(value);
          if (action === 'set_status') return statusName(text);
          if (action === 'set_priority') return priorityText(text);
          if (action === 'set_queue') return t.has(`ticket.lines.${text}`) ? t(`ticket.lines.${text}`) : text;
          if (action === 'snooze') return Number.isNaN(Date.parse(text)) ? text : when(new Date(text));
          return text;
        };
        const done = (Array.isArray(p.actions) ? p.actions : []).flatMap((item): string[] => {
          if (item === null || typeof item !== 'object') return [];
          const { action, ok, from, to, unchanged } = item as { action?: unknown; ok?: unknown; from?: unknown; to?: unknown; unchanged?: unknown };
          if (typeof action !== 'string' || !t.has(`ticket.ruleActions.${action}`)) return [];
          if (ok !== true) return [t('ticket.ruleActionFailed', { name: t(`ticket.ruleActionNames.${action}`) })];
          if (unchanged === true) return [`${t(`ticket.ruleActionNames.${action}`)}: ${t('ticket.ruleActions.unchanged')}`];
          // У макроса ответ по шаблону не отправлен, а вставлен в поле ответа: своя подпись.
          const key = p.macro === true && t.has(`ticket.macroActions.${action}`) ? `ticket.macroActions.${action}` : `ticket.ruleActions.${action}`;
          return [t(key, { from: label(action, from), to: label(action, to) }).trim()];
        });
        // Запуск макроса сотрудником (FR-AG-15): та же запись, но с именем сотрудника.
        if (p.macro === true) return t('ticket.events.macro', { actor, name: String(p.ruleName ?? ''), actions: done.join('; ') });
        return t('ticket.events.rule', { name: String(p.ruleName ?? ''), actions: done.join('; ') });
      }
      case 'dev_task': {
        // Задача разработки (FR-DEV): привязана, отвязана, закрыта. Клиент этих записей не видит.
        const ref = String(p.ref ?? '');
        if (p.action === 'closed')
          return t('ticket.events.devTaskClosed', { ref, status: t.has(`ticket.devTask.statuses.${String(p.status)}`) ? t(`ticket.devTask.statuses.${String(p.status)}`) : String(p.status ?? '') });
        return t(p.action === 'unlinked' ? 'ticket.events.devTaskUnlinked' : 'ticket.events.devTaskLinked', { actor, ref });
      }
      case 'known_problem':
        // Привязка к известной проблеме и отвязка (план M5c, решение 9). Клиент этих записей не видит.
        return t(p.action === 'unlinked' ? 'ticket.events.problemUnlinked' : 'ticket.events.problemLinked', { actor, ref: `KP-${Number(p.problemNumber) || ''}` });
      case 'ai_handoff':
        // Передача помощником сотруднику (план M5b, задача 7): причина из перечня FR-AI-14.
        return t('ticket.events.ai_handoff', { reason: t.has(`ticket.aiReasons.${String(p.reason)}`) ? t(`ticket.aiReasons.${String(p.reason)}`) : '' });
      case 'call':
      case 'missed_call': {
        // Звонок (веха C6, CH-47, CH-48): направление и длительность разговора; номера телефона в истории нет.
        if (entry.kind === 'missed_call') return t('ticket.events.missedCall');
        const seconds = typeof p.durationS === 'number' ? p.durationS : null;
        const base = t(p.direction === 'out' ? 'ticket.events.callOut' : 'ticket.events.callIn', { actor });
        if (seconds === null) return base;
        return `${base}, ${seconds < 60 ? t('ticket.events.callSeconds', { seconds }) : t('ticket.events.callLength', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })}`;
      }
      case 'due':
        return t('ticket.events.due', { kind: t.has(`ticket.dueKinds.${String(p.kind)}`) ? t(`ticket.dueKinds.${String(p.kind)}`) : '' });
      default:
        return t.has(`ticket.events.${entry.kind}`) ? t(`ticket.events.${entry.kind}`, { actor }) : `${actor}: ${entry.kind}`;
    }
  };

  type Row = { at: Date; key: string; node: ReactNode; message: boolean };
  const rows: Row[] = [
    {
      at: ticket.createdOn,
      key: 'description',
      message: true,
      node: (
        <ThreadMessage name={ticket.author.name ?? t('ticket.client')} author="client">
          <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
            <span className="font-semibold">{ticket.author.name ?? t('ticket.client')}</span>
            {timestamp(ticket.createdOn)}
          </p>
          <Markdown text={ticket.description} />
          {files(ticket.attachments)}
        </ThreadMessage>
      ),
    },
    ...ticket.timeline.map((entry): Row => ({
      at: entry.createdOn,
      key: entry.id,
      message: entry.type === 'message',
      node:
        entry.type === 'message' ? (
          <ThreadMessage
            id={`message-${entry.id}`}
            author={entry.authorType}
            name={entry.authorName ?? t(`ticket.authors.${entry.authorType}`)}
            internal={entry.isInternal}
          >
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary-foreground">
              {entry.isInternal && <span className="inline-flex items-center gap-1 font-semibold text-foreground"><LockKeyhole className="size-3.5" aria-hidden />{t('ticket.note')}</span>}
              {entry.isAuto && <StatusLabel tone="gray">{t('ticket.auto')}</StatusLabel>}
              {entry.authorType === 'agent' && <AgentMark label={t('aiStaff.mark')} />}
              {entry.agentNoteKind === 'handoff_memo' && <StatusLabel tone="gray">{t('aiStaff.memoTitle')}</StatusLabel>}
              {entry.agentNoteKind === 'code_analysis' && <StatusLabel tone="gray">{t('aiStaff.codeAnalysis')}</StatusLabel>}
              <span className="font-semibold text-foreground">{entry.authorName ?? t(`ticket.authors.${entry.authorType}`)}</span>
              {timestamp(entry.createdOn)}
              {entry.isNew && <StatusLabel tone="blue">{t('ticket.new')}</StatusLabel>}
              {entry.undelivered && <StatusLabel tone="danger">{t('ticket.undelivered')}</StatusLabel>}
              {/* Значок канала (CH-53) и состояние доставки ответа в канал (CH-17). */}
              {entry.channel && <ChannelIcon kind={entry.channel} name={t(`ticket.channelIcon.${entry.channel}`)} label={t('ticket.channelIcon.label', { channel: t(`ticket.channelIcon.${entry.channel}`) })} />}
              {entry.delivery && (
                <span data-delivery={entry.delivery.status}>
                  <StatusLabel tone={DELIVERY_TONE[entry.delivery.status] ?? 'gray'}>
                    {t('ticket.delivery.state', {
                      channel: t(`ticket.delivery.channels.${entry.delivery.channel}`),
                      state: t(`ticket.delivery.states.${entry.delivery.status}`),
                    })}
                  </StatusLabel>
                </span>
              )}
            </p>
            {entry.delivery?.status === 'failed' && <p className="text-sm text-secondary-foreground">{t('ticket.delivery.failedHint')}</p>}
            {/* Текст AI-сотрудника обычным текстом: без разметки и активных ссылок (решение 22 плана M8b). */}
            {entry.authorType === 'agent' ? <p className="whitespace-pre-wrap break-words" data-agent-text="">{entry.body}</p> : <Markdown text={entry.body} />}
            {/* Ответ ушёл клиенту машинным переводом (CMP1-1, часть В): текст сотрудника до перевода, клиенту не виден. */}
            {originals?.has(entry.id) && (
              <details className="text-sm" data-original={entry.id}>
                <DisclosureSummary className="text-link">{t('ticket.replyTranslation.original')}</DisclosureSummary>
                <p className="mt-1 whitespace-pre-wrap break-words text-secondary-foreground">{originals.get(entry.id)!.body}</p>
              </details>
            )}
            {files(entry.attachments)}
            {entry.authorType === 'client' && !entry.isInternal && translations && (() => {
              const found = translations.byMessage.get(entry.id);
              if (found?.status === 'ready' && found.text)
                return (
                  <section className="flex flex-col gap-1 rounded-control border border-border bg-card-soft p-2 text-sm" data-translation={entry.id}>
                    <p className="flex flex-wrap items-center gap-2">
                      <StatusLabel tone="gray">{t('ticket.translate.machine')}</StatusLabel>
                      <span className="text-xs text-secondary-foreground">{t('ticket.translate.hint')}</span>
                    </p>
                    <p className="whitespace-pre-wrap break-words">{found.text}</p>
                  </section>
                );
              if (found?.status === 'pending')
                return (
                  <p className="text-sm text-secondary-foreground" data-translation-pending role="status">
                    {t('ticket.translate.pending')}
                    <RefreshWhilePending />
                  </p>
                );
              if (!translations.canTranslate) return null;
              return (
                <form action={translateMessageAction}>
                  <input type="hidden" name="number" value={ticket.number} />
                  <input type="hidden" name="messageId" value={entry.id} />
                  {found?.status === 'failed' && <span className="me-2 text-sm text-secondary-foreground">{t('ticket.translate.failed')}</span>}
                  <SubmitButton variant="ghost" size={null} className="font-normal text-link underline-offset-2 hover:bg-transparent hover:underline">
                    {t('ticket.translate.button')}
                  </SubmitButton>
                </form>
              );
            })()}
            {canFlag && entry.authorType === 'ai' && (entry.aiKind === 'answer' || entry.aiKind === 'clarify') && <FlagAiAnswer number={ticket.number} messageId={entry.id} />}
          </ThreadMessage>
        ) : (
          <p className={EVENT} data-event={entry.kind}>
            <span className="min-w-0 text-center">
              {eventText(entry).trim()} · {timestamp(entry.createdOn)}
            </span>
            {entry.isNew && <StatusLabel tone="blue">{t('ticket.new')}</StatusLabel>}
          </p>
        ),
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  // Переход к реплике, даже если после неё есть служебные записи о статусе или назначении.
  const latest = rows.findLast((row) => row.message);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 px-2 py-3 tablet:px-4" data-timeline="">
        {earlierLink(ticket.shown, ticket.hasEarlier) === 'limit' && <p className="text-sm text-muted-foreground">{t('ticket.earlierLimit', { count: ticket.shown })}</p>}
        {earlierLink(ticket.shown, ticket.hasEarlier) === 'link' && (
          // История читается частями (аудит 23.11.2026, находка P11): ссылка добавляет ещё 50 записей.
          <Link
            href={`${ticketPath(ticket.number)}?${older}`}
            className="self-start text-sm text-link underline-offset-2 hover:underline"
          >
            {t('ticket.showEarlier')}
          </Link>
        )}
        {rows.map((row, index) => (
          <div key={row.key} id={row === latest ? 'latest-message' : undefined} className="scroll-mt-header">
            {(index === 0 || d.dayOffset(rows[index - 1].at) !== d.dayOffset(row.at)) && (
              <div className="mb-3 text-center text-xs font-medium text-muted-foreground">
                <time dateTime={row.at.toISOString()} title={when(row.at)}>{d.date(row.at)}</time>
              </div>
            )}
            {row.node}
          </div>
        ))}
    </div>
  );
}
