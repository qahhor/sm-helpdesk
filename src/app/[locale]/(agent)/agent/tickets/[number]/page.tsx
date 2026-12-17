import type { Metadata } from 'next';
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
import { ALLOWED_FILE_EXTENSIONS, DEVELOPMENT_ROLES, allowedStaffTransitions, MAX_FILES_PER_MESSAGE, orgTicketPulse, queueReturnHref, STAFF_RESOLUTION_TYPES } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { PageHeader } from '@/ui/components/PageHeader';
import { acceptOf } from '@/ui/ticket-status';
import type { ArticlePickerLabels } from './ArticlePicker';
import { Composer } from './Composer';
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
import { TicketTimeline } from './Timeline';
import { canTakeTicket } from './ticket-layout';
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

  const left = slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue, ticket.sla.clock);
  const slaRunning = ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince;
  const role = staff.actor.staffRole;
  // Шаблоны на языке обращения одним массивом для поля ответа и палитры команд: один и тот же объект React передаёт
  // в браузер один раз, а не дважды (план HDR1, Г; разбор hdr-improve, М2).
  const pickerTemplates = templates.map((template) => ({ shortcut: template.shortcut, title: template.title, ...renderTemplate(template, ticket.locale), isEnabled: true as const }));
  const transitions = allowedStaffTransitions(ticket.status, role, { merged: ticket.mergedInto !== null });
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
      <PageHeader
        title={
          <>
            <TicketRef number={ticket.number} link={false} className="me-2" />
            {ticket.title}
          </>
        }
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: queueReturnHref(search) }, { label }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<TicketHeaderActions data={data} role={role} canTake={canTake} canCall={canCall} transitions={transitions} statusName={statusName} when={when} />}
        meta={
          <>
            <TicketStatusLabel status={ticket.status} label={statusName(ticket.status)} />
            <PriorityBadge priority={ticket.priority} />
            {!ticket.priorityConfirmed && <span className="text-muted-foreground">{t('ticket.priorityUnconfirmed')}</span>}
            {slaRunning && <SlaBadge phase={ticket.sla.phase} label={t(`queues.sla.${left.key}`, { value: left.value })} wasBreached={ticket.sla.wasBreached ? t('queues.sla.wasBreached') : undefined} />}
            <span data-assignee="">{t('ticket.assignee', { name: ticket.assignee?.name ?? t('queues.unassigned') })}</span>
            <span>{t(`ticket.types.${ticket.type}`)}</span>
            <span>{t(`ticket.lines.${ticket.line}`)}</span>
          </>
        }
      />
      {/* grid-cols-1: на телефоне колонка не шире окна, даже если содержимое боковой колонки длиннее (план M9, решение 24). */}
      <div className="grid grid-cols-1 gap-4 laptop:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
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
          {/* Обновление без перезагрузки (веха C0, ТЗ 19.9): новое сообщение, смена статуса, доставка в канал. Ключ свой, не
              тот же, что у поля ответа: при двух одинаковых ключах в одной колонке React после каждого перечитывания
              создавал обновление заново, оно снова спрашивало "изменилось ли" и снова перечитывало страницу (U1-3). */}
          <LiveRefresh key={`live-${ticket.version}`} url={ticketStreamUrl(ticket.number)} since={ticket.version} labels={{ fresh: t('ticket.live.fresh'), refresh: t('ticket.live.refresh') }} />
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
              }}
            />
          )}
          {canWrite && (
            // Ниже 1024 px поле ответа прилипает к низу экрана, пока видна переписка: дежурный отвечает с телефона без
            // прокрутки к концу страницы (ТЗ UX-S-11; холст, метки М6 и М9; план CMP1-2, шаг 2b). Элементы страницы
            // прокручиваются над полем, а не под него (решение 0575, пункт 17).
            <ComposerDock className="max-laptop:sticky max-laptop:bottom-0 max-laptop:z-sticky max-laptop:rounded-card max-laptop:shadow-card">
              <Composer
                key={`composer-${ticket.version}`}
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
                    ['invalid_input', 'forbidden', 'not_found', 'transition_refused', 'file_unavailable', 'merged', 'channel_unavailable', 'translation_unreviewed', 'resolution_required', 'other'].map((code) => [code, t(`ticket.composer.errors.${code}`)]),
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
        {/* min-w-0 у обеих колонок: иначе на 360 колонка сетки берёт ширину содержимого правой колонки (решение 0126). */}
        <TicketSidebar staff={staff} data={data} pulse={pulse} callback={callback} when={when} />
      </div>
    </TicketNoticeProvider>
  );
}
