import type { Metadata } from 'next';
import { ContactPanel } from '../../contacts/ContactPanel';
import { Suspense } from 'react';
import { ArrowDownToLine, ArrowLeft, CircleUserRound, Clock3 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { DialogRail } from '../../queues/DialogList';
import { ChatPanel } from '../../chats/ChatPanel';
import { ChatJump } from '../../chats/ChatJump';
import { canGoLive } from '@/modules/hdt/api/availability';
import { chatHref, chatLocation } from '../../chats/inbox';
import { queueKeysFor, readQueueLocation } from '@/modules/hdt/api';
import { callbackNumberOf, canCallFromTicket } from '@/modules/hdh/api/calls';
import { mediaAccess, voiceTranscriptStates } from '@/modules/hdh/api/recordings';
import { CallMediaBlock } from './CallMediaBlock';
import { cookies } from 'next/headers';
import { NoticeCookieClear } from './NoticeCookieClear';
import { EarlyNotice, TicketNoticeProvider } from './TicketActionForm';
import { parseTicketNotice, TICKET_NOTICE_COOKIE, withTicketNotice } from './notice-cookie';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { ARTICLE_TYPES } from '@/modules/hdk/api/constants';
import { renderTemplate } from '@/modules/hdr/api';
import { templateValuesOf } from '@/modules/hdt/api';
import { ALLOWED_FILE_EXTENSIONS, DEVELOPMENT_ROLES, allowedStaffTransitions, MAX_FILES_PER_MESSAGE, orgTicketPulse, queueReturnHref, STAFF_RESOLUTION_TYPES } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { WorkButton } from '../../queues/WorkButton';
import { PageHeader } from '@/ui/components/PageHeader';
import { cn } from '@/ui/cn';
import { acceptOf, priorityText } from '@/ui/ticket-status';
import type { ArticlePickerLabels } from './ArticlePicker';
import { Composer } from './Composer';
import { mentionPeople } from './composer-mentions';
import { ComposerDock } from './ComposerDock';
import { MacroMenu } from './MacroMenu';
import { LiveRefresh } from '@/ui/realtime/LiveRefresh';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { SeenMark } from './SeenMark';
import { loadTicketPage, readAgentTicket, type TicketPageSearch } from './loader';
import { TicketHeaderActions } from './TicketHeaderActions';
import { TicketKeys } from './TicketKeys';
import { TicketNotices, TicketStateStrip } from './TicketNotices';
import { TicketSidebar } from './TicketSidebar';
import { TriageStrip } from './TriageStrip';
import { TeamPanel } from './TeamPanel';
import { TicketTimeline } from './Timeline';
import { assigneeChoice, canTakeTicket } from './ticket-layout';
import { guideAnchor } from '../../playbooks/catalog';
import { RegulationBlock } from './RegulationBlock';
import { TicketGuideScope, TicketPlaybook } from './TicketPlaybook';
import { FieldJump } from './TicketWorkspace';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Обращение у сотрудника (раздел 8.4 "Обращение у агента", FR-AG-04, FR-AG-05, UX-A-14, UX-A-15).
// Шапка из двух строк с действиями (план U1, решение 5; решение 0300): номер и тема, под ними статус, приоритет,
// срок и исполнитель. Слева полоса состояния, переписка с заметками и историей и поле ответа, справа четыре раздела
// "Сведения", "Подсказки", "Связи", "Разработка" (UX8, Р-2). Новое с прошлого визита отмечено.
// Итоги над перепиской в TicketNotices.tsx, правая колонка в TicketSidebar.tsx (план HDT1, К10).

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

type TicketProps = { params: Promise<{ number: string }>; searchParams: Promise<TicketPageSearch> };

export async function generateMetadata({ params, searchParams }: TicketProps): Promise<Metadata> {
  const staff = await requireStaffActor();
  const ticket = await readAgentTicket(staff, safeDecode((await params).number), (await searchParams).shown);
  const t = await getTranslations();
  const title = ticket ? formatTicketRef(ticket.number) : t('agent.queues.title');
  return { title: `${title} | ${t('common.appName')}` };
}

export default async function AgentTicketPage({ params, searchParams }: TicketProps) {
  const staff = await requireStaffActor();
  // Итог действия на этой же странице приходит в cookie, а не в адресе (план UX8, решение П4).
  const notice = parseTicketNotice((await cookies()).get(TICKET_NOTICE_COOKIE)?.value);
  const search = withTicketNotice(await searchParams, notice);
  const t = await getTranslations('agent');
  const tc = await getTranslations('client.tickets');
  const data = await loadTicketPage(staff, safeDecode((await params).number), search, await getLocale());
  if (!data) notFound();
  const { ticket, canWrite, modules, draft, templates, macros, channels, translations: translated, originals, fromQueue, fromSort } = data;
  // Независимые чтения страницы одним Promise.all (план IMP2, решение 5): звонок из обращения (веха C6), номер для
  // перезвона по звонку обращения (CH-48, SC7: целиком, только сотруднику линии), записи и расшифровка (веха C7:
  // ссылка "Расшифровка" у голосовых вложений и блок звонков с записью; настройки под кешем запроса, их читает и макет).
  // Состояния расшифровок голосовых для плеера в ленте (VC1-1, решение 0441). Счётчики организации для блока "Клиент"
  // (холст, метка М8; решение 0389 п. 26): у гостя "Неопознанных" организации нет.
  const [d, uiLocale, canCall, callback, media, voiceStates, pulse] = await Promise.all([
    getDates(),
    getLocale(),
    canWrite ? canCallFromTicket(staff) : false,
    callbackNumberOf(staff, ticket.number),
    mediaAccess(staff),
    voiceTranscriptStates(
      staff,
      ticket.attachments.filter((a) => a.mime.startsWith('audio/') && a.canOpen).map((a) => a.attachmentId),
    ),
    ticket.org ? orgTicketPulse(staff, ticket.org.orgId) : null,
  ]);
  const translations = {
    canTranslate: translated.aiAllowed && canWrite,
    byMessage: new Map(translated.items.filter((i) => i.locale === uiLocale).map((i) => [i.messageId, { status: i.status, text: i.text }])),
  };
  const when = (date: Date) => d.dateTime(date);
  const label = formatTicketRef(ticket.number);
  const statusName = (status: unknown) => (typeof status === 'string' && t.has(`queues.statuses.${status}`) ? t(`queues.statuses.${status}`) : String(status ?? ''));

  const book = data.playbook;
  const guide = book && {
    items: book.items,
    labels: {
      progress: t('playbooks.workspace.progress'), complete: t('playbooks.workspace.complete'), reset: t('playbooks.workspace.reset'),
      open: t('playbooks.quick'), help: t('playbooks.quickHint'), catalog: t('ticket.transfer.playbooksLink'), close: t('ticket.transfer.close'),
    },
    heading: book.kind === 'regulation' ? t('ticket.regulation.heading', { title: book.title }) : t('ticket.transfer.playbook', {
      scope: [book.moduleId ? data.modules.find((m) => m.moduleId === book.moduleId)?.name ?? t('playbooks.workspace.archived')
        : t('ticket.transfer.anyModule'), t(`ticket.types.${ticket.type}`)].join(' / '),
    }),
    catalogHref: '/agent/playbooks#' + (book.kind === 'playbook' ? 'playbook-' + book.playbookId : guideAnchor(book.moduleId, ticket.type)),
    regulation: book.kind === 'regulation' ? (
      <RegulationBlock number={book.number} locale={book.locale} labels={{ open: t('ticket.regulation.open'), noItems: book.items.length === 0 ? t('ticket.regulation.noItems') : null }} />
    ) : null,
  };

  const left = slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue, ticket.sla.clock);
  const slaRunning = ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince;
  const role = staff.actor.staffRole;
  const location = readQueueLocation(search);
  const chats = search.inbox === 'chats' && search.queue === undefined && canGoLive(role) ? chatLocation(search) : null;
  const dialogs = Boolean(chats) || (location.dialogs && search.queue === location.queue && queueKeysFor(role).includes(location.queue));
  const back = chats ? chatHref(chats) : queueReturnHref(search);
  const contact = ticket.author.name || ticket.org?.name || t('chats.visitor');
  // Шаблоны на языке обращения одним массивом для поля ответа и палитры команд: один и тот же объект React передаёт
  // в браузер один раз, а не дважды (план HDR1, Г; разбор hdr-improve, М2).
  const templateValues = templateValuesOf({ clientName: ticket.author.name, number: ticket.number, title: ticket.title, staffName: staff.user.name, orgName: ticket.org?.name ?? null });
  const pickerTemplates = templates.map((template) => ({ shortcut: template.shortcut, title: template.title, ...renderTemplate(template, ticket.locale, templateValues), isEnabled: true as const }));
  const transitions = allowedStaffTransitions(ticket.status, role, { merged: ticket.mergedInto !== null });
  const canAssign = assigneeChoice({ canWrite, line: ticket.line, role, assignable: data.assignable, developmentRoles: DEVELOPMENT_ROLES }).editable;
  const assigneeName = ticket.assignee?.name ?? t('queues.unassigned');
  const priority = <PriorityBadge priority={ticket.priority} className={ticket.priority === 'p1' ? '[&>span]:bg-destructive-bg' : undefined} />;
  const canTake = canTakeTicket({ canWrite, me: staff.user.id, assigneeId: ticket.assignee?.id ?? null, line: ticket.line, role, developmentRoles: DEVELOPMENT_ROLES });

  return (
    // Ранний итог "Взять себе" и смены статуса по ответу действия (план IMP2, решение 4): до перечитывания страницы.
    <TicketNoticeProvider
      noticeId={notice?.id ?? null}
      labels={{
        done: { taken: t('ticket.controls.done.taken'), status: t('ticket.controls.done.status') },
        errors: t.raw('ticket.controls.errors') as Record<string, string>,
        someone: t('ticket.controls.someone'),
        pending: {
          status: t.raw('ticket.controls.pending.status') as string,
          undo: t('ticket.controls.pending.undo'),
          now: t('ticket.controls.pending.now'),
          undone: t('ticket.controls.pending.undone'),
        },
        statuses: Object.fromEntries(transitions.map((to) => [to, statusName(to)])),
      }}
    >
      <div data-dialog-workspace={dialogs ? '' : undefined} className={dialogs ? 'flex min-w-0 items-start gap-4' : 'contents'}>
      {chats ? (
        <Suspense fallback={<div aria-hidden className="hidden w-72 shrink-0 laptop:block wide:w-80" />}>
          <ChatPanel staff={staff} location={chats} current={ticket.number} />
        </Suspense>
      ) : dialogs && (
        <Suspense fallback={<div aria-hidden className="hidden laptop:block laptop:w-64 laptop:shrink-0 wide:w-72" />}>
          <DialogRail staff={staff} location={location} current={ticket.number} />
        </Suspense>
      )}
      <div className={cn(dialogs ? 'flex min-w-0 flex-1 flex-col gap-1 laptop:gap-3' : 'contents', chats && '@container/chat')}>
      {dialogs && (
        <div className={cn('flex flex-wrap items-center gap-1 text-sm font-semibold text-link', chats ? '@3xl/chat:hidden' : 'wide:hidden')}>
          <Link href={back} className="inline-flex min-h-11 items-center gap-2 laptop:hidden">
            <ArrowLeft aria-hidden className="size-4" />
            {chats ? t('chats.inbox.back') : t('queues.view.back')}
          </Link>
          <a href="#dialog-details" className="inline-flex min-h-11 items-center hover:underline max-laptop:ms-auto" aria-label={t('ticket.details')}>
            <span className="laptop:hidden">{t('ticket.sections.details')}</span>
            <span className="max-laptop:hidden">{t('ticket.details')}</span>
          </a>
          <a href="#latest-message" title={t('queues.view.latest')} aria-label={t('queues.view.latest')} className="inline-flex size-11 items-center justify-center rounded-control hover:bg-selected">
            <ArrowDownToLine className="size-4" aria-hidden />
          </a>
        </div>
      )}
      <TicketGuideScope guide={guide} key={JSON.stringify([ticket.number, guide?.catalogHref, guide?.items])}>
        <PageHeader
          title={chats ? (
            <span className="flex items-center gap-3">
              <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-chip bg-selected font-semibold text-selected-foreground uppercase">
                {Array.from(contact)[0]}
              </span>
              <span className="min-w-0">
                <span className="block truncate" title={contact}>{contact}</span>
                <span className="block truncate text-sm font-medium text-secondary-foreground" title={ticket.title}>{label} · {ticket.title}</span>
              </span>
            </span>
          ) : (
            <>
              <TicketRef number={ticket.number} link={false} className="me-2 inline-flex rounded-control bg-selected px-2 py-1 align-middle text-sm font-semibold text-selected-foreground" />
              {ticket.title}
            </>
          )}
          breadcrumbs={chats ? [] : [{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: back }, { label }]}
          breadcrumbsLabel={t('breadcrumbs')}
          action={<TicketHeaderActions data={data} role={role} canTake={canTake} canCall={canCall} transitions={transitions} statusName={statusName} when={when} />}
          meta={
            <>
              <TicketStatusLabel status={ticket.status} label={statusName(ticket.status)} />
              {canWrite && !chats ? (
                <FieldJump target="ctl-priority" label={t('ticket.workspace.priority', { value: priorityText(ticket.priority) })}>
                  {priority}
                  {!ticket.priorityConfirmed && <span className="text-xs text-secondary-foreground" title={t('ticket.priorityUnconfirmed')}>{t('ticket.workspace.verify')}</span>}
                </FieldJump>
              ) : priority}
              {slaRunning && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-secondary-foreground">
                  <Clock3 aria-hidden className="size-3.5" />{t('ticket.slaTitle')}
                  <SlaBadge phase={ticket.sla.phase} label={t(`queues.sla.${left.key}`, { value: left.value })} wasBreached={ticket.sla.wasBreached ? t('queues.sla.wasBreached') : undefined} />
                </span>
              )}
              {canAssign && !chats ? (
                <FieldJump target="ctl-assignee" label={t('ticket.workspace.assignee', { value: assigneeName })}>
                  <CircleUserRound aria-hidden className="size-4 shrink-0 text-link" />
                  <span data-assignee="" className="truncate text-xs"><span className="sr-only">{t('ticket.controls.assignee')} </span>{assigneeName}</span>
                </FieldJump>
              ) : <span className={chats ? 'max-tablet:sr-only' : undefined} data-assignee="">{t('ticket.assignee', { name: assigneeName })}</span>}
              <span className="sr-only">{t(`ticket.types.${ticket.type}`)} · {t(`ticket.lines.${ticket.line}`)}</span>
              {guide && <TicketPlaybook />}
              <WorkButton user={staff.user.id} current={ticket.number} />
              {canWrite && <TeamPanel key={ticket.number} number={ticket.number} writable={ticket.status !== 'closed' && !ticket.mergedInto}
                labels={{ ...t.raw('zc3'), loading: t('ticket.history.loading'), close: t('queues.preview.close') }} />}
              {!ticket.priorityConfirmed && (!canWrite || chats) && <span className={cn('text-muted-foreground', chats && 'max-tablet:sr-only')}>{t('ticket.priorityUnconfirmed')}</span>}
            </>
          }
        />
      </TicketGuideScope>
      {/* grid-cols-1: на телефоне колонка не шире окна, даже если содержимое боковой колонки длиннее (план M9, решение 24). */}
      <div className={cn('grid grid-cols-1 gap-4', chats ? '@3xl/chat:grid-cols-3' : dialogs ? 'wide:grid-cols-3' : 'laptop:grid-cols-3')}>
        <div id={dialogs ? 'dialog-thread' : undefined} className={cn('flex min-w-0 flex-col gap-2.5', dialogs && 'scroll-mt-header gap-2 laptop:gap-4', chats ? '@3xl/chat:col-span-2' : dialogs ? 'wide:col-span-2' : 'laptop:col-span-2')}>
          {/* Итог действия: одно сообщение на месте прежних строк над перепиской. Отметка показа notice.id
              пересоздаёт сообщение, чтобы второй одинаковый итог подряд снова получил фокус. */}
          {notice && <NoticeCookieClear id={notice.id} />}
          <EarlyNotice />
          <TicketNotices staff={staff} data={data} search={search} notice={notice} when={when} />
          <TicketStateStrip ticket={ticket} when={when} />
          {/* Полоса разбора Теза над перепиской (холст, метка М4; решение 0389 п.31): без Suspense, иначе она появлялась бы
              после переписки и сдвигала её. Чтение то же, что у блока AI (ticketTriage, один раз за запрос). */}
          {canWrite && <TriageStrip staff={staff} facts={ticket.facts} modules={modules} />}
          <TicketKeys
            number={ticket.number}
            me={staff.user.id}
            canWrite={canWrite}
            canTake={canTake}
            transitions={transitions.map((to) => ({ to, label: statusName(to) }))}
            templates={pickerTemplates}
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
          {ticket.org && <ContactPanel staff={staff} orgId={ticket.org.orgId} ticketId={ticket.ticketId} collapseScript={Boolean(chats)} />}
          {/* Обновление без перезагрузки (веха C0, ТЗ 19.9): новое сообщение, смена статуса, доставка в канал. Ключ свой, не
              тот же, что у поля ответа: при двух одинаковых ключах в одной колонке React после каждого перечитывания
              создавал обновление заново, оно снова спрашивало "изменилось ли" и снова перечитывало страницу (U1-3). */}
          <LiveRefresh key={`live-${ticket.version}`} url={ticketStreamUrl(ticket.number)} since={ticket.version} labels={{ fresh: t('ticket.live.fresh'), refresh: t('ticket.live.refresh') }} />
          <div id="ticket-conversation" data-conversation="" className="flex min-w-0 flex-1 scroll-mt-header flex-col gap-2 rounded-card border border-border bg-card laptop:min-h-96">
          <TicketTimeline ticket={ticket} from={search} canFlag={canWrite} translations={translations} voiceTranscripts={media.transcription} voiceStates={voiceStates} originals={originals} />
          {/* Записи и расшифровки звонков обращения (веха C7): только при включённых настройках. */}
          {(media.recording || media.transcription) && <CallMediaBlock staff={staff} ticketId={ticket.ticketId} />}
          {canWrite && macros.length > 0 && (
            <MacroMenu
              number={ticket.number}
              version={ticket.version}
              // Сводка действий второй строкой пункта (HDW1, Б5): те же подписи действий, что в списке макросов.
              macros={macros.map((macro) => ({
                macroId: macro.macroId,
                name: macro.name,
                confirm: macro.confirm,
                summary: macro.actions.map((action) => (t.has(`settings.macros.actions.${action}`) ? t(`settings.macros.actions.${action}`) : t.has(`settings.rules.actions.${action}`) ? t(`settings.rules.actions.${action}`) : action)).join(', '),
              }))}
              labels={{
                open: t('ticket.macros.open'),
                list: t('ticket.macros.list'),
                busy: t('ticket.macros.busy'),
                failed: t('ticket.macros.failed'),
                confirmClose: t('ticket.macros.confirmClose', { name: '{name}' }),
                confirmQueue: t('ticket.macros.confirmQueue', { name: '{name}' }),
                confirmRun: t('ticket.macros.confirmRun'),
                confirmCancel: t('ticket.macros.confirmCancel'),
                filter: t('ticket.macros.filter'),
                filterEmpty: t('ticket.macros.filterEmpty'),
                check: t('ticket.macros.check'),
              }}
            />
          )}
          {canWrite && (
            // Пока видна переписка, редактор остаётся под рукой. Слишком высокое поле возвращается в поток.
            <ComposerDock className="sticky bottom-0 z-sticky rounded-b-card bg-card p-2 pt-1 tablet:p-3 tablet:pt-1">
              {chats && <ChatJump key={ticket.number} label={t('queues.view.latest')} history={Boolean(search.shown)} />}
              <Composer
                key={`composer-${ticket.version}`}
                number={ticket.number}
                version={ticket.version}
                draft={draft ? { body: draft.body, internal: draft.internal, mentionPicks: draft.mentionPicks } : null}
                mentions={{
                  people: mentionPeople(data.directory.map(({ userId, name, role, isLead }) => ({
                    userId, name, detail: [t(`settings.staff.roles.${role}`), isLead && t('settings.staff.lead')].filter(Boolean).join(' · '),
                  })), staff.actor.userId),
                  list: t('ticket.composer.mentions.list'),
                  empty: t('ticket.composer.mentions.empty'),
                  sound: t('ticket.composer.mentions.sound'),
                }}
                accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
                maxFiles={MAX_FILES_PER_MESSAGE}
                chat={chats ? {
                  write: t('chats.workspace.write'), files: t('chats.workspace.files'), more: t('chats.workspace.more'),
                  leave: t('chats.workspace.leave'), uploadError: t('chats.workspace.uploadError'),
                } : undefined}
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
                templates={pickerTemplates}
                // Перевод ответа на язык клиента (CMP1-1, часть В; решение 0350): язык обращения не язык сотрудника и
                // AI-обработка организации включена.
                translate={
                  translations.canTranslate && ticket.locale !== uiLocale && ['ru', 'uz', 'en'].includes(ticket.locale)
                    ? {
                        button: t('ticket.replyTranslation.button', { language: t(`ticket.replyTranslation.languages.${ticket.locale}`) }),
                        busy: t('ticket.replyTranslation.busy'),
                        field: t('ticket.replyTranslation.field'),
                        hint: t('ticket.replyTranslation.hint'),
                        reviewed: t('ticket.replyTranslation.reviewed'),
                        stale: t('ticket.replyTranslation.stale'),
                        remove: t('ticket.replyTranslation.remove'),
                        timeout: t('ticket.replyTranslation.timeout'),
                      }
                    : undefined
                }
                // Вставка статьи или решения по "?" (план GAP1, пункт CR-4; решение 0520): поиск на языке обращения.
                articles={{
                  locale: ticket.locale,
                  labels: {
                    ...(Object.fromEntries(
                      ['open', 'title', 'search', 'hint', 'busy', 'empty', 'list', 'preview', 'otherLanguage', 'insertLink', 'fromSolution', 'keys', 'close'].map((key) => [key, t(`ticket.composer.articles.${key}`)]),
                    ) as Omit<ArticlePickerLabels, 'types'>),
                    types: Object.fromEntries(ARTICLE_TYPES.map((type) => [type, t(`kb.types.${type}`)])),
                  },
                }}
                // "Отправить и решить" и "На вторую линию" у поля ответа (холст; решение 0389 п.32): те же права и переходы,
                // что у "Решено" и "Передать" в шапке.
                resolve={
                  transitions.includes('resolved')
                    ? {
                        resolutions: STAFF_RESOLUTION_TYPES.map((type) => ({ value: type, label: t(`ticket.controls.resolutions.${type}`) })),
                        labels: {
                          open: t('ticket.composer.resolve.open'),
                          title: t('ticket.composer.resolve.title'),
                          text: t('ticket.composer.resolve.text'),
                          resolution: t('ticket.controls.resolution'),
                          resolutionHint: t('ticket.controls.resolutionHint'),
                          version: t('ticket.controls.version'),
                          submit: t('ticket.composer.resolve.submit'),
                          cancel: t('ticket.composer.confirm.cancel'),
                          close: t('ticket.composer.confirm.close'),
                        },
                      }
                    : undefined
                }
                transfer={data.canTransfer ? t('ticket.composer.transfer') : undefined}
                labels={{
                  templates: {
                    open: t('ticket.composer.templates.open'),
                    list: t('ticket.composer.templates.list'),
                    empty: t('ticket.composer.templates.empty'),
                    fallback: t('ticket.composer.templates.fallback'),
                    untranslated: t('ticket.composer.templates.untranslated'),
                  },
                  form: t('ticket.composer.form'),
                  channel: { field: t('ticket.composer.channel.field'), portalOnly: t('ticket.composer.channel.portalOnly'), portalAlways: t('ticket.composer.channel.portalAlways') },
                  mode: t('ticket.composer.mode'),
                  review: {
                    title: t('ticket.workspace.transferTitle'),
                    text: t('ticket.workspace.transferText'),
                    accept: t('ticket.workspace.accept'),
                    cancel: t('ticket.workspace.stay'),
                    close: t('ticket.composer.confirm.close'),
                    files: t('ticket.workspace.files'),
                    recipient: t('ticket.workspace.receipt', { name: contact }),
                  },
                  modeReply: t('ticket.composer.modeReply'),
                  modeNote: t('ticket.composer.modeNote'),
                  sendOptions: t('ticket.composer.sendOptions'),
                  noteOptions: t('ticket.composer.noteOptions'),
                  replyPlaceholder: t('ticket.composer.replyPlaceholder'),
                  notePlaceholder: t('ticket.composer.notePlaceholder'),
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
                  draftFailed: t('ticket.composer.draftFailed'),
                  keySend: t('ticket.composer.keySend'),
                  // Ответ клиенту отозвать нельзя: подтверждение (план U2, шаг U2-4г; решение 0384). Кроме живого чата
                  // сайта: там ответы идут репликами разговора, окно на каждую замедлило бы ответ посетителю.
                  confirm: ticket.source === 'chat' ? null : {
                    title: ticket.author.name ? t('ticket.composer.confirm.title', { name: ticket.author.name }) : t('ticket.composer.confirm.titleNoName'),
                    text: t('ticket.composer.confirm.text'),
                    send: t('ticket.composer.confirm.send'),
                    cancel: t('ticket.composer.confirm.cancel'),
                    close: t('ticket.composer.confirm.close'),
                  },
                  keyNote: t('ticket.composer.keyNote'),
                  size: { expand: t('ticket.composer.size.expand'), collapse: t('ticket.composer.size.collapse') },
                  more: t('ticket.composer.more'),
                  errors: Object.fromEntries(
                    ['invalid_input', 'mention_changed', 'forbidden', 'not_found', 'transition_refused', 'file_unavailable', 'merged', 'channel_unavailable', 'translation_unreviewed', 'resolution_required', 'other'].map((code) => [code, t(`ticket.composer.errors.${code}`)]),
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
            </ComposerDock>
          )}
          </div>
        </div>
        {/* min-w-0 у обеих колонок: иначе на 360 колонка сетки берёт ширину содержимого правой колонки (решение 0126). */}
        <div id={dialogs ? 'dialog-details' : undefined} className={dialogs ? 'min-w-0 scroll-mt-header' : 'contents'}>
          {dialogs && <a href="#dialog-thread" className={cn('inline-flex min-h-11 items-center text-sm font-semibold text-link hover:underline', chats ? '@3xl/chat:hidden' : 'wide:hidden')}>{t('queues.view.skip')}</a>}
          <TicketSidebar staff={staff} data={data} pulse={pulse} callback={callback} when={when} />
        </div>
      </div>
      </div>
      </div>
    </TicketNoticeProvider>
  );
}
