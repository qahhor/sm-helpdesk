import type { Metadata } from 'next';
import { callFromTicketAction } from '../../calls/actions';
import { callbackNumberOf, canCallFromTicket } from '@/modules/hdh/api/calls';
import { mediaAccess } from '@/modules/hdh/api/recordings';
import { CallMediaBlock } from './CallMediaBlock';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { renderTemplate } from '@/modules/hdr/api';
import { ALLOWED_FILE_EXTENSIONS, DEVELOPMENT_ROLES, allowedStaffTransitions, MAX_FILES_PER_MESSAGE, queueReturnHref, TRANSFER_REASONS } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { Skeleton } from '@/ui/components/skeleton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { acceptOf } from '@/ui/ticket-status';
import { inviteSenderAction } from './actions';
import { AiBlock } from './AiBlock';
import { Composer } from './Composer';
import { DevTaskBlock } from './DevTaskBlock';
import { MacroMenu } from './MacroMenu';
import { MergeDialog } from './MergeDialog';
import { PresenceBar } from './PresenceBar';
import { LiveRefresh } from '@/ui/realtime/LiveRefresh';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { SeenMark } from './SeenMark';
import { ReturnDialog } from './ReturnDialog';
import { TicketControls } from './TicketControls';
import { KnownProblemBlock } from './KnownProblemBlock';
import { KnowledgeMark, KnowledgeMarkReminder } from './KnowledgeMark';
import { CodeKnowledgeBlock } from './CodeKnowledgeBlock';
import { SolutionBlock } from './SolutionBlock';
import { RelatedSolutions } from './RelatedSolutions';
import { SimilarTickets } from './SimilarTickets';
import { loadTicketPage, readAgentTicket, type TicketPageSearch } from './loader';
import { TicketKeys } from './TicketKeys';
import { TicketTags } from './TicketTags';
import { TicketTimeline } from './Timeline';
import { RegulationBlock } from './RegulationBlock';
import { TransferDialog } from './TransferDialog';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Обращение у сотрудника (раздел 8.4 "Обращение у агента", FR-AG-04, FR-AG-05, UX-A-14, UX-A-15).
// Слева переписка с заметками и историей, справа клиент, сроки, контекст. Новое с прошлого визита отмечено.

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}


/** Поля контекста из Smartup в порядке показа. Только строки: остальное в колонке не показывается. */
const CONTEXT_FIELDS = ['moduleCode', 'screen', 'version', 'platform', 'errorCode', 'errorText'] as const;
function contextLines(context: unknown): [(typeof CONTEXT_FIELDS)[number], string][] {
  if (typeof context !== 'object' || context === null) return [];
  const source = context as Record<string, unknown>;
  return CONTEXT_FIELDS.flatMap((field) => {
    const value = source[field];
    return typeof value === 'string' && value.trim() !== '' ? [[field, value] as [(typeof CONTEXT_FIELDS)[number], string]] : [];
  });
}

type TicketProps = { params: Promise<{ number: string }>; searchParams: Promise<TicketPageSearch> };

export async function generateMetadata({ params, searchParams }: TicketProps): Promise<Metadata> {
  const staff = await requireStaffActor();
  const ticket = await readAgentTicket(staff, safeDecode((await params).number), (await searchParams).shown);
  const t = await getTranslations();
  const title = ticket ? formatTicketRef(ticket.number) : t('agent.queues.title');
  return { title: `${title} | ${t('common.appName')}` };
}

/** Итоги "Позвонить" (веха C6) из адреса: только известные коды. */
const CALL_RESULTS = new Set(['started', 'pbx_off', 'call_unavailable', 'no_extension', 'no_number', 'call_failed', 'not_found', 'already_bound']);

export default async function AgentTicketPage({ params, searchParams }: TicketProps) {
  const staff = await requireStaffActor();
  const search = await searchParams;
  const t = await getTranslations('agent');
  const tc = await getTranslations('client.tickets');
  const data = await loadTicketPage(staff, safeDecode((await params).number), search, await getLocale());
  if (!data) notFound();
  const { ticket, canWrite, assignable, modules, draft, templates, knownTags, macros, canTransfer, canReturn, playbook, devTask, canDevelop, canHandOver, channels, translations: translated, devMode, fromQueue, fromSort, done, error, changed } = data;
  const playbookScope = playbook
    ? `${playbook.moduleId ? (modules.find((m) => m.moduleId === playbook.moduleId)?.name ?? '') : t('ticket.transfer.anyModule')} / ${t(`ticket.types.${ticket.type}`)}`
    : null;
  const d = await getDates();
  const uiLocale = await getLocale();
  const translations = {
    canTranslate: translated.aiAllowed && canWrite,
    byMessage: new Map(translated.items.filter((i) => i.locale === uiLocale).map((i) => [i.messageId, { status: i.status, text: i.text }])),
  };
  const when = (date: Date) => d.dateTime(date);
  const label = formatTicketRef(ticket.number);
  const statusName = (status: unknown) => (typeof status === 'string' && t.has(`queues.statuses.${status}`) ? t(`queues.statuses.${status}`) : String(status ?? ''));

  const slaLine = (due: Date | null) => (due ? when(due) : t('ticket.noDeadline'));
  const left = slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue);
  const markable = canWrite && ticket.status !== 'closed' && ticket.mergedInto === null;
  const canCall = canWrite && (await canCallFromTicket(staff));
  // Номер для перезвона по звонку обращения (CH-48, SC7): целиком, только сотруднику линии.
  const callback = await callbackNumberOf(staff, ticket.number);
  // Записи и расшифровка (веха C7): ссылка "Расшифровка" у голосовых вложений и блок звонков с записью.
  const media = await mediaAccess(staff);

  return (
    <>
      <PageHeader
        title={`${label}  ${ticket.title}`}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: queueReturnHref(search) }, { label }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      {/* grid-cols-1: на телефоне колонка не шире окна, даже если содержимое боковой колонки длиннее (план M9, решение 24). */}
      <div className="grid grid-cols-1 gap-4 laptop:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <TicketStatusLabel status={ticket.status} label={statusName(ticket.status)} />
            <span>{t(`ticket.types.${ticket.type}`)}</span>
            <PriorityBadge priority={ticket.priority} />
            {!ticket.priorityConfirmed && <span className="text-muted-foreground">{t('ticket.priorityUnconfirmed')}</span>}
            <span className="text-muted-foreground">{t(`ticket.lines.${ticket.line}`)}</span>
            {ticket.snoozedUntil && <span className="text-muted-foreground">{t('ticket.snoozed', { time: when(ticket.snoozedUntil) })}</span>}
            {ticket.snoozeReturned && <StatusLabel tone="orange">{t('ticket.snoozeReturned')}</StatusLabel>}
            {ticket.senderUnconfirmed && (
              // Обращение из мессенджера от опознанного по номеру (веха C1, CH-15): совпал номер, личность не подтверждена.
              <StatusLabel tone="orange">{t(!ticket.guestSender && ['telegram', 'whatsapp'].includes(ticket.source) ? 'ticket.phoneMatched' : 'ticket.senderUnconfirmed')}</StatusLabel>
            )}
          </div>
          {/* Звонок клиенту одним нажатием (веха C6, CH-51): АТС звонит на внутренний номер сотрудника, затем клиенту. */}
          {canCall && ticket.status !== 'closed' && ticket.mergedInto === null && (
            <form action={callFromTicketAction} className="flex flex-wrap items-center gap-2 text-sm" data-call-from-ticket="">
              <input type="hidden" name="number" value={ticket.number} />
              <Button type="submit" variant="secondary" size="small">
                {t('calls.callClient')}
              </Button>
              <span className="text-muted-foreground">{t('calls.callClientHint')}</span>
            </form>
          )}
          {callback && (
            <p className="text-sm" data-callback-number="">
              {t('calls.callbackNumber', { number: callback })}
            </p>
          )}
          {search.call && CALL_RESULTS.has(search.call) && <Alert tone={search.call === 'started' ? 'success' : 'danger'}>{t(`calls.result.${search.call}`)}</Alert>}
          {ticket.guestSender && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {ticket.senderUnconfirmed && <span className="text-secondary-foreground">{t('ticket.senderUnconfirmedHint')}</span>}
              {canWrite && (
                <form action={inviteSenderAction}>
                  <input type="hidden" name="number" value={ticket.number} />
                  <Button type="submit" variant="secondary" size="small">
                    {t('ticket.inviteSender')}
                  </Button>
                </form>
              )}
            </div>
          )}
          {done === 'status' ? (
            // Смена статуса: фокус на сообщение, под ним напоминание об отметке знаний (решение 0184).
            <FocusNotice>
              <div className="flex flex-col gap-2">
                <Alert tone="success">{t('ticket.controls.done.status')}</Alert>
                <KnowledgeMarkReminder staff={staff} number={ticket.number} canMark={markable} />
              </div>
            </FocusNotice>
          ) : (
            done && <Alert tone="success">{t(`ticket.controls.done.${done}`)}</Alert>
          )}
          {error && (
            <Alert tone="danger">
              {error.startsWith('problem_')
                ? t(`problems.errors.${error.slice('problem_'.length)}`, { kinds: '' })
                : t.has(`ticket.controls.errors.${error}`)
                  ? t(`ticket.controls.errors.${error}`, { holder: ticket.assignee?.name ?? t('ticket.controls.someone') })
                  : t('ticket.controls.errors.other')}
              {error === 'changed' && changed && (
                <ul className="list-disc ps-5">
                  {changed.newMessages > 0 && <li>{t('ticket.composer.changed.messages', { count: changed.newMessages })}</li>}
                  {changed.statusChanged && <li>{t('ticket.composer.changed.status')}</li>}
                  {changed.assigneeChanged && <li>{t('ticket.composer.changed.assignee')}</li>}
                </ul>
              )}
            </Alert>
          )}
          {ticket.changedSince && <p className="text-sm text-muted-foreground">{t('ticket.lastVisit', { time: when(ticket.changedSince) })}</p>}
          <TicketKeys
            number={ticket.number}
            me={staff.user.id}
            canWrite={canWrite}
            canTake={ticket.assignee?.id !== staff.user.id && (ticket.line === 'l1' || (DEVELOPMENT_ROLES as readonly string[]).includes(staff.actor.staffRole))}
            transitions={allowedStaffTransitions(ticket.status, staff.actor.staffRole, { merged: ticket.mergedInto !== null }).map((to) => ({
              to,
              label: statusName(to),
            }))}
            templates={templates.map((template) => ({ shortcut: template.shortcut, title: template.title, ...renderTemplate(template, ticket.locale) }))}
            labels={{
              group: t('keys.commands.group'),
              templates: t('keys.commands.templates'),
              take: t('keys.commands.take'),
              assignMe: t('keys.commands.assignMe'),
              status: t.raw('keys.commands.status') as string,
              template: t.raw('keys.commands.template') as string,
            }}
          />
          <SeenMark ticketId={ticket.ticketId} />
          <PresenceBar
            number={ticket.number}
            live={ticket.mode === 'live'}
            labels={{ viewing: t.raw('ticket.presence.viewing') as string, typing: t.raw('ticket.presence.typing') as string, live: t('chats.live'), clientTyping: t('chats.typing') }}
          />
          {/* Обновление без перезагрузки (веха C0, ТЗ 19.9): новое сообщение, смена статуса, доставка в канал. */}
          <LiveRefresh key={ticket.version} url={ticketStreamUrl(ticket.number)} since={ticket.version} labels={{ fresh: t('ticket.live.fresh'), refresh: t('ticket.live.refresh') }} />
          <TicketTimeline ticket={ticket} from={search} canFlag={canWrite} translations={translations} voiceTranscripts={media.transcription} />
          {/* Записи и расшифровки звонков обращения (веха C7): только при включённых настройках. */}
          {(media.recording || media.transcription) && <CallMediaBlock staff={staff} ticketId={ticket.ticketId} />}
          {canWrite && macros.length > 0 && (
            <MacroMenu number={ticket.number} version={ticket.version} macros={macros} labels={{ open: t('ticket.macros.open'), list: t('ticket.macros.list'), busy: t('ticket.macros.busy'), failed: t('ticket.macros.failed') }} />
          )}
          {canWrite && (
            <Composer
              key={ticket.version}
              number={ticket.number}
              version={ticket.version}
              draft={draft ? { body: draft.body, internal: draft.internal } : null}
              accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
              maxFiles={MAX_FILES_PER_MESSAGE}
              // Шаблон на языке обращения, без перевода русский с отметкой для агента (FR-AG-06).
              queue={fromQueue}
              sort={fromSort}
              channels={{
                defaultThreadId: channels.defaultThreadId,
                options: channels.options.map((option) => ({
                  threadId: option.threadId,
                  // Группа проекта подписана своим названием: ответ всей группе не путается с личным диалогом (проверка C2).
                  label: option.groupTitle !== undefined ? t('ticket.delivery.channels.telegramGroup', { title: option.groupTitle || t('ticket.delivery.channels.untitledGroup') }) : `${t(`ticket.delivery.channels.${option.channel}`)}: ${option.accountName}`,
                  available: option.available,
                  reason: option.reason ? t(`ticket.composer.channelReasons.${option.reason}`) : null,
                  // WhatsApp (веха C5, CH-32): остаток окна или "окно закрыто: шаблон и письмо".
                  ...(option.windowLeftMinutes !== undefined
                    ? {
                        note:
                          option.windowLeftMinutes === null
                            ? t('ticket.composer.window.closed')
                            : t('ticket.composer.window.left', { hours: Math.floor(option.windowLeftMinutes / 60), minutes: option.windowLeftMinutes % 60 }),
                      }
                    : {}),
                })),
              }}
              templates={templates.map((template) => ({ shortcut: template.shortcut, title: template.title, ...renderTemplate(template, ticket.locale), isEnabled: true as const }))}
              labels={{
                templates: {
                  open: t('ticket.composer.templates.open'),
                  list: t('ticket.composer.templates.list'),
                  empty: t('ticket.composer.templates.empty'),
                  fallback: t('ticket.composer.templates.fallback'),
                },
                form: t('ticket.composer.form'),
                channel: { field: t('ticket.composer.channel.field'), portalOnly: t('ticket.composer.channel.portalOnly'), portalAlways: t('ticket.composer.channel.portalAlways') },
                mode: t('ticket.composer.mode'),
                modeReply: t('ticket.composer.modeReply'),
                modeNote: t('ticket.composer.modeNote'),
                replyField: t('ticket.composer.replyField'),
                noteField: t('ticket.composer.noteField'),
                noteHint: t('ticket.composer.noteHint'),
                waitForClient: t('ticket.composer.waitForClient'),
                send: t('ticket.composer.send'),
                saveNote: t('ticket.composer.saveNote'),
                sendNext: t('ticket.composer.sendNext'),
                saveNoteNext: t('ticket.composer.saveNoteNext'),
                busy: tc('files.busy'),
                draftSaved: t('ticket.composer.draftSaved'),
                errors: Object.fromEntries(
                  ['invalid_input', 'forbidden', 'not_found', 'transition_refused', 'file_unavailable', 'merged', 'channel_unavailable', 'other'].map((code) => [code, t(`ticket.composer.errors.${code}`)]),
                ),
                changed: {
                  title: t('ticket.composer.changed.title'),
                  messages: t.raw('ticket.composer.changed.messages') as string,
                  status: t('ticket.composer.changed.status'),
                  assignee: t('ticket.composer.changed.assignee'),
                  show: t('ticket.composer.changed.show'),
                  sendAnyway: t('ticket.composer.changed.sendAnyway'),
                },
                files: {
                  add: tc('files.add'),
                  hint: tc('files.hint'),
                  remove: tc.raw('files.remove') as string,
                  uploading: tc.raw('files.uploading') as string,
                  ready: tc('files.ready'),
                  failed: tc('files.failed'),
                  errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, tc(`errors.${code}`)])),
                },
              }}
            />
          )}
        </div>
        {/* min-w-0 у обеих колонок: иначе на 360 колонка сетки берёт ширину содержимого правой колонки (решение 0126). */}
        {/*
          Порядок по макету 8.4 (аудит удобства 06.12.2026, Р-2; решение 0291): клиент, сроки, действия и работа с
          обращением сверху, подсказки и похожие ниже, редкие блоки в конце. Блоки, которые ждут поиска и AI, идут
          под Suspense: переписка и действия видны, не дожидаясь их (П4).
        */}
        <aside className="flex min-w-0 flex-col gap-4" aria-label={t('ticket.details')}>
          <Card>
            <CardContent className="flex flex-col gap-1 pt-6 text-sm">
              <h2 className="text-xs font-medium text-secondary-foreground">{t('ticket.clientTitle')}</h2>
              {/* Организация ссылкой на её карточку: история клиента в одно нажатие (аудит 06.12.2026, Р-7). */}
              {ticket.org ? (
                <Link href={`/agent/organizations/${ticket.org.orgId}`} className="font-semibold text-link underline-offset-2 hover:underline">
                  {ticket.org.name}
                </Link>
              ) : null}
              {ticket.org?.inn && <p>{t('ticket.inn', { inn: ticket.org.inn })}</p>}
              {ticket.org && <p>{t('ticket.server', { server: ticket.org.serverName })}</p>}
              {ticket.org?.category && <p>{t('ticket.category', { category: ticket.org.category })}</p>}
              <p className="mt-2">{ticket.author.name ?? ''}</p>
              {ticket.author.email && <p className="break-all text-muted-foreground">{ticket.author.email}</p>}
              {/* Единая история клиента (веха C7; CH-07, CH-52; ТЗ 19.14): карточка автора с его каналами, обращениями и
                  звонками. У гостя "Неопознанных" она тоже есть (план C7, решение 12). */}
              <Link
                href={`/agent/organizations/${ticket.orgId}/members/${ticket.author.id}`}
                className="mt-2 self-start font-medium text-link underline-offset-2 hover:underline"
                data-testid="ticket-all-channels"
              >
                {t('clientCard.allChannelsLink')}
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-1 pt-6 text-sm">
              <h2 className="text-xs font-medium text-secondary-foreground">{t('ticket.slaTitle')}</h2>
              <p>{t('ticket.firstResponse', { time: ticket.sla.firstRespondedOn ? t('ticket.done', { time: when(ticket.sla.firstRespondedOn) }) : slaLine(ticket.sla.firstResponseDueOn) })}</p>
              <p>{t('ticket.resolution', { time: ticket.sla.pausedSince ? t('ticket.paused') : slaLine(ticket.sla.resolutionDueOn) })}</p>
              {ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince && (
                <SlaBadge phase={ticket.sla.phase} label={t(`queues.sla.${left.key}`, { value: left.value })} />
              )}
            </CardContent>
          </Card>
          <TicketControls ticket={ticket} me={staff.user.id} role={staff.actor.staffRole} staff={assignable} modules={modules} />
          <Card>
            <CardContent className="flex flex-col gap-1 pt-6 text-sm">
              <h2 className="text-xs font-medium text-secondary-foreground">{t('ticket.workTitle')}</h2>
              <p>{t('ticket.line', { line: t(`ticket.lines.${ticket.line}`) })}</p>
              {ticket.mergedInto && (
                <p data-merged>
                  <Link href={ticketPath(ticket.mergedInto.number)} className="text-link underline-offset-2 hover:underline">
                    {t('ticket.mergedInto', { number: formatTicketRef(ticket.mergedInto.number) })}
                  </Link>
                </p>
              )}
              {ticket.pickup && <p data-pickup>{t('ticket.pickupDue', { time: when(ticket.pickup.dueOn) })}</p>}
              <p>{t('ticket.assignee', { name: ticket.assignee?.name ?? t('queues.unassigned') })}</p>
              <p>{t('ticket.source', { source: t(`ticket.sources.${ticket.source}`) })}</p>
              {staff.actor.staffRole === 'admin' && (
                <Link href={`/agent/settings/audit?object=${ticket.ticketId}&reads=show`} className="text-link underline-offset-2 hover:underline" data-audit-history>
                  {t('ticket.auditHistory')}
                </Link>
              )}
              {/* Контекст из Smartup (виджет, план M6): подсказки не подписаны, поэтому только текстом (решение 11). */}
              {contextLines(ticket.context).map(([field, value]) => (
                <p key={field} className="break-words" data-context={field}>
                  {t(`ticket.context.${field}`, { value })}
                </p>
              ))}
              {canTransfer && (
                <TransferDialog
                  number={ticket.number}
                  reasons={TRANSFER_REASONS.map((value) => ({ value, label: t(`ticket.transfer.reasons.${value}`) }))}
                  items={playbook?.items ?? []}
                  regulation={
                    playbook?.kind === 'regulation' ? (
                      <RegulationBlock number={playbook.number} locale={playbook.locale} labels={{ open: t('ticket.regulation.open'), noItems: playbook.items.length === 0 ? t('ticket.regulation.noItems') : null }} />
                    ) : null
                  }
                  labels={{
                    open: t('ticket.transfer.open'),
                    title: t('ticket.transfer.title'),
                    reason: t('ticket.transfer.reason'),
                    reasonHint: t('ticket.transfer.reasonHint'),
                    playbook: playbook?.kind === 'regulation' ? t('ticket.regulation.heading', { title: playbook.title }) : playbookScope ? t('ticket.transfer.playbook', { scope: playbookScope }) : null,
                    noPlaybook: t('ticket.transfer.noPlaybook'),
                    playbooksLink: t('ticket.transfer.playbooksLink'),
                    checked: t('ticket.transfer.checked'),
                    needed: t('ticket.transfer.needed'),
                    deadline: !ticket.sla.firstRespondedOn && ticket.sla.firstResponseDueOn
                      ? t('ticket.transfer.deadlineReply', { time: when(ticket.sla.firstResponseDueOn) })
                      : ticket.sla.resolutionDueOn
                        ? t('ticket.transfer.deadlineResolution', { time: when(ticket.sla.resolutionDueOn) })
                        : t('ticket.transfer.deadlineNone'),
                    cancel: t('ticket.transfer.cancel'),
                    submit: t('ticket.transfer.submit'),
                    close: t('ticket.transfer.close'),
                    memoTitle: t('aiStaff.memoTitle'),
                    memoMark: t('aiStaff.mark'),
                    memoHint: t('aiStaff.memoHint'),
                  }}
                  agentMemo={ticket.agentMemo?.body ?? null}
                />
              )}
              {canWrite && ticket.status !== 'closed' && (
                <MergeDialog
                  number={ticket.number}
                  labels={{
                    open: t('ticket.merge.open'),
                    title: t('ticket.merge.title'),
                    text: t('ticket.merge.text'),
                    into: t('ticket.merge.into'),
                    cancel: t('ticket.transfer.cancel'),
                    submit: t('ticket.merge.submit'),
                    close: t('ticket.transfer.close'),
                  }}
                />
              )}
              {canReturn && (
                <ReturnDialog
                  number={ticket.number}
                  labels={{
                    open: t('ticket.return.open'),
                    title: t('ticket.return.title'),
                    explanation: t('ticket.return.explanation'),
                    cancel: t('ticket.transfer.cancel'),
                    submit: t('ticket.return.submit'),
                    close: t('ticket.transfer.close'),
                  }}
                />
              )}
            </CardContent>
          </Card>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <AiBlock staff={staff} ticketId={ticket.ticketId} number={ticket.number} locale={ticket.locale} canWrite={canWrite} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <RelatedSolutions staff={staff} ticketId={ticket.ticketId} locale={ticket.locale} canWrite={canWrite} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <SimilarTickets staff={staff} ticketId={ticket.ticketId} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <KnownProblemBlock staff={staff} number={ticket.number} canLink={canWrite && ticket.status !== 'closed' && ticket.mergedInto === null} />
          </Suspense>
          <TicketTags number={ticket.number} tags={ticket.tags} known={knownTags} canWrite={canWrite} />
          <DevTaskBlock number={ticket.number} devTask={devTask} canManage={canDevelop} canHandOver={canHandOver} mode={devMode} />
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <SolutionBlock staff={staff} ticketId={ticket.ticketId} number={ticket.number} status={ticket.status} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <KnowledgeMark staff={staff} number={ticket.number} canMark={markable} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <CodeKnowledgeBlock staff={staff} number={ticket.number} />
          </Suspense>
        </aside>
      </div>
    </>
  );
}
