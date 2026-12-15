import type { Metadata } from 'next';
import { callbackNumberOf, canCallFromTicket } from '@/modules/hdh/api/calls';
import { mediaAccess, voiceTranscriptStates } from '@/modules/hdh/api/recordings';
import { CallMediaBlock } from './CallMediaBlock';
import { Fragment, type ReactNode, Suspense } from 'react';
import { cookies } from 'next/headers';
import { NoticeCookieClear } from './NoticeCookieClear';
import { EarlyNotice, TicketNoticeProvider } from './TicketActionForm';
import { parseTicketNotice, TICKET_NOTICE_COOKIE, withTicketNotice } from './notice-cookie';
import { notFound } from 'next/navigation';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { ARTICLE_TYPES } from '@/modules/hdk/api/constants';
import { renderTemplate } from '@/modules/hdr/api';
import { ALLOWED_FILE_EXTENSIONS, DEVELOPMENT_ROLES, allowedStaffTransitions, MAX_FILES_PER_MESSAGE, ORG_PULSE_DAYS, orgTicketPulse, PRIORITIES, queueReturnHref, STAFF_RESOLUTION_TYPES, TICKET_TYPES } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { firstResponseLine, SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { CollapsibleSection } from '@/ui/components/CollapsibleSection';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { InfoList } from '@/ui/components/InfoList';
import { Skeleton } from '@/ui/components/skeleton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { acceptOf, priorityText } from '@/ui/ticket-status';
import { assignAction, closeOnRequestAction, moduleAction, priorityAction, typeAction } from './actions';
import { AiBlock } from './AiBlock';
import { AutoSaveSelect, type FieldLabels } from './AutoSaveSelect';
import type { ArticlePickerLabels } from './ArticlePicker';
import { Composer } from './Composer';
import { DevTaskBlock } from './DevTaskBlock';
import { MacroMenu } from './MacroMenu';
import { PresenceBar } from './PresenceBar';
import { PriorityField } from './PriorityField';
import { LiveRefresh } from '@/ui/realtime/LiveRefresh';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { SeenMark } from './SeenMark';
import { SideBlock } from './SideBlock';
import { KnownProblemBlock } from './KnownProblemBlock';
import { KnowledgeMark, KnowledgeMarkReminder } from './KnowledgeMark';
import { CodeKnowledgeBlock } from './CodeKnowledgeBlock';
import { SolutionBlock } from './SolutionBlock';
import { RelatedSolutions } from './RelatedSolutions';
import { SummaryBlock } from './SummaryBlock';
import { SimilarTickets } from './SimilarTickets';
import { loadTicketPage, readAgentTicket, type TicketPageSearch } from './loader';
import { TicketHeaderActions } from './TicketHeaderActions';
import { TicketKeys } from './TicketKeys';
import { TicketTags } from './TicketTags';
import { TriageBar } from './TriageBar';
import { TriageStrip } from './TriageStrip';
import { TicketTimeline } from './Timeline';
import { assigneeChoice, canTakeTicket, SIDE_SECTIONS, type SideBlockId, sideSectionKey, ticketContextLines } from './ticket-layout';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketRef } from '@/ui/components/TicketRef';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { problemErrorLabel } from '../../queues/bulk-labels';

// Обращение у сотрудника (раздел 8.4 "Обращение у агента", FR-AG-04, FR-AG-05, UX-A-14, UX-A-15).
// Шапка из двух строк с действиями (план U1, решение 5; решение 0300): номер и тема, под ними статус, приоритет,
// срок и исполнитель. Слева полоса состояния, переписка с заметками и историей и поле ответа, справа четыре раздела
// "Сведения", "Подсказки", "Связи", "Разработка" (UX8, Р-2). Новое с прошлого визита отмечено.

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

/** Итоги "Позвонить" (веха C6) из адреса: только известные коды. */
const CALL_RESULTS = new Set(['started', 'pbx_off', 'call_unavailable', 'no_extension', 'no_number', 'call_failed', 'not_found', 'already_bound']);
/** Отказы полей, которые показываются у самого поля (сохранение без "Применить"). */
const FIELD_ERRORS = ['forbidden', 'changed', 'reason_required', 'invalid_input', 'not_found', 'rate_limited', 'transition_refused', 'other'] as const;

export default async function AgentTicketPage({ params, searchParams }: TicketProps) {
  const staff = await requireStaffActor();
  // Итог действия на этой же странице приходит в cookie, а не в адресе (план UX8, решение П4).
  const notice = parseTicketNotice((await cookies()).get(TICKET_NOTICE_COOKIE)?.value);
  const search = withTicketNotice(await searchParams, notice);
  const t = await getTranslations('agent');
  const tc = await getTranslations('client.tickets');
  const format = await getFormatter();
  const data = await loadTicketPage(staff, safeDecode((await params).number), search, await getLocale());
  if (!data) notFound();
  const { ticket, canWrite, assignable, modules, draft, templates, knownTags, macros, devTask, canDevelop, canHandOver, channels, translations: translated, originals, devMode, fromQueue, fromSort, done, error, changed } = data;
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

  const slaLine = (due: Date | null) => (due ? when(due) : t('ticket.noDeadline'));
  const left = slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue, ticket.sla.clock);
  const firstLine = firstResponseLine(ticket.sla);
  const slaRunning = ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince;
  const markable = canWrite && ticket.status !== 'closed' && ticket.mergedInto === null;
  const role = staff.actor.staffRole;
  // Шаблоны на языке обращения одним массивом для поля ответа и палитры команд: один и тот же объект React передаёт
  // в браузер один раз, а не дважды (план HDR1, Г; разбор hdr-improve, М2).
  const pickerTemplates = templates.map((template) => ({ shortcut: template.shortcut, title: template.title, ...renderTemplate(template, ticket.locale), isEnabled: true as const }));
  const transitions = allowedStaffTransitions(ticket.status, role, { merged: ticket.mergedInto !== null });
  const canTake = canTakeTicket({ canWrite, me: staff.user.id, assigneeId: ticket.assignee?.id ?? null, line: ticket.line, role, developmentRoles: DEVELOPMENT_ROLES });
  const assigneeField = assigneeChoice({ canWrite, line: ticket.line, role, assignable, developmentRoles: DEVELOPMENT_ROLES });
  const fieldLabels: FieldLabels = {
    save: t('ticket.controls.save'),
    saving: t('ticket.controls.saving'),
    saved: t('ticket.controls.saved'),
    errors: Object.fromEntries(FIELD_ERRORS.map((code) => [code, t(`ticket.controls.errors.${code}`, { holder: ticket.assignee?.name ?? t('ticket.controls.someone') })])),
  };

  // Блоки правой колонки; разделы и их порядок задаёт SIDE_SECTIONS (ticket-layout.ts). Блоки, которые ждут поиска
  // и AI, идут под Suspense: переписка и действия видны, не дожидаясь их (решение 0291, П4).
  const pending = <Skeleton className="h-24 w-full" />;
  const blocks: Record<SideBlockId, ReactNode> = {
    client: (
      <SideBlock title={t('ticket.clientTitle')} className="gap-1">
        {/* Организация ссылкой на её карточку: история клиента в одно нажатие (аудит 06.12.2026, Р-7). */}
        {ticket.org ? (
          <Link href={`/agent/organizations/${ticket.org.orgId}`} className="font-semibold text-link underline-offset-2 hover:underline">
            {ticket.org.name}
          </Link>
        ) : null}
        {/* Счётчики организации плитками (холст, метка М8): открытые, оценка (только со срезом по организациям) и за 30 дней. */}
        {pulse && (
          <dl className="my-1 grid grid-cols-3 gap-2" data-testid="ticket-client-pulse">
            {[
              { key: 'open', label: t('ticket.pulse.open'), value: format.number(pulse.open) },
              ...(pulse.csatAverage !== null ? [{ key: 'rating', label: t('ticket.pulse.rating'), value: format.number(pulse.csatAverage, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }] : []),
              { key: 'recent', label: t('ticket.pulse.recent', { days: ORG_PULSE_DAYS }), value: format.number(pulse.recent) },
            ].map((item) => (
              <div key={item.key} className="flex flex-col gap-0.5 rounded-control bg-card-soft px-2 py-1.5" data-pulse={item.key}>
                <dt className="text-caption text-muted-foreground">{item.label}</dt>
                <dd className="font-semibold">{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {/* Сведения парами "название: значение" (InfoList, решение 0306): пустые строки не показываются. */}
        <InfoList
          items={[
            { label: t('ticket.info.inn'), value: ticket.org?.inn ?? null },
            { label: t('ticket.info.server'), value: ticket.org?.serverName ?? null },
            { label: t('ticket.info.smartupVersion'), value: ticket.org?.smartupVersion ?? null },
            { label: t('ticket.info.category'), value: ticket.org?.category ?? null },
            {
              label: t('ticket.info.author'),
              value: ticket.author.name ? (
                <>
                  {ticket.author.name}
                  {ticket.author.email && <span className="block break-all text-muted-foreground">{ticket.author.email}</span>}
                </>
              ) : (
                ticket.author.email
              ),
            },
            { label: t('ticket.info.callback'), value: callback ? <span data-callback-number="">{callback}</span> : null },
          ]}
        />
        {/* Единая история клиента (веха C7; CH-07, CH-52; ТЗ 19.14): карточка автора с его каналами, обращениями и
            звонками. У гостя "Неопознанных" она тоже есть (план C7, решение 12). */}
        <Link
          href={`/agent/organizations/${ticket.orgId}/members/${ticket.author.id}`}
          className="mt-2 self-start font-medium text-link underline-offset-2 hover:underline"
          data-testid="ticket-all-channels"
        >
          {t('clientCard.allChannelsLink')}
        </Link>
      </SideBlock>
    ),
    sla: (
      <SideBlock title={t('ticket.slaTitle')} className="gap-1">
        <InfoList
          items={[
            {
              label: t('ticket.info.firstResponse'),
              value:
                firstLine !== 'due' && ticket.sla.firstRespondedOn ? (
                  <span data-first-response={firstLine}>{t(`ticket.${firstLine}`, { time: when(ticket.sla.firstRespondedOn) })}</span>
                ) : (
                  slaLine(ticket.sla.firstResponseDueOn)
                ),
            },
            { label: t('ticket.info.resolution'), value: ticket.sla.pausedSince ? t('ticket.paused') : slaLine(ticket.sla.resolutionDueOn) },
          ]}
        />
        {slaRunning && <SlaBadge phase={ticket.sla.phase} label={t(`queues.sla.${left.key}`, { value: left.value })} wasBreached={ticket.sla.wasBreached ? t('queues.sla.wasBreached') : undefined} />}
      </SideBlock>
    ),
    // Контекст по макету 8.4 (UX8, Р-2): только чтение, из уже прочитанного обращения, без запросов. Поля из Smartup
    // (виджет, план M6) не подписаны, поэтому только текстом (решение 11). Модуль Hub меняется в "Работе".
    context: (() => {
      const lines = ticketContextLines({ context: ticket.context, errorSignature: ticket.facts.errorSignature });
      return (
        <SideBlock title={t('ticket.contextTitle')} className="gap-1" data-ticket-context="">
          {lines.length === 0 ? (
            <p className="text-muted-foreground">{t('ticket.contextEmpty')}</p>
          ) : (
            <InfoList
              items={lines.map(([field, value]) => ({
                label: t(`ticket.contextLabels.${field}`),
                value: (
                  <span className="break-words" data-context={field}>
                    {value}
                  </span>
                ),
              }))}
            />
          )}
        </SideBlock>
      );
    })(),
    work: (
      <SideBlock title={t('ticket.workTitle')} className="gap-3">
        {canWrite ? (
          // Поля без "Применить" (план U1, решение 5): изменение уходит само, без скриптов обычной формой.
          <div className="flex flex-col gap-3">
            {assigneeField.editable ? (
              <AutoSaveSelect
                field="assignee"
                name="assigneeId"
                id="ctl-assignee"
                label={t('ticket.controls.assignee')}
                number={ticket.number}
                seen={ticket.version}
                value={ticket.assignee?.id ?? ''}
                options={[
                  { value: '', label: t('queues.unassigned') },
                  ...assigneeField.options.map((s) => ({ value: s.userId, label: s.name })),
                  // Прежний исполнитель вне списка (обращение передали на вторую линию раньше правила MR1) остаётся
                  // видимым значением поля, пока его не сменят.
                  ...(ticket.assignee && !assigneeField.options.some((s) => s.userId === ticket.assignee?.id)
                    ? [{ value: ticket.assignee.id, label: ticket.assignee.name ?? t('ticket.controls.someone') }]
                    : []),
                ]}
                fallbackAction={assignAction}
                labels={fieldLabels}
              />
            ) : null}
            <PriorityField
              number={ticket.number}
              seen={ticket.version}
              current={ticket.priority}
              confirmed={ticket.priorityConfirmed}
              options={PRIORITIES.map((p) => ({ value: p, label: priorityText(p) }))}
              fallbackAction={priorityAction}
              labels={{
                ...fieldLabels,
                priority: t('ticket.controls.priority'),
                reason: t('ticket.controls.reason'),
                reasonHint: t('ticket.controls.reasonHint'),
                change: t('ticket.controls.changePriority'),
                confirm: t('ticket.controls.confirmPriority'),
                cancel: t('ticket.controls.cancel'),
              }}
            />
            {/* Тип и модуль рядом от 1280 px, как поля блока "Обращение" на холсте (метка М7, план U2, шаг U2-11б). */}
            <div className="flex flex-col gap-3 desktop:grid desktop:grid-cols-2 [&>form]:min-w-0">
              <AutoSaveSelect
                field="type"
                name="type"
                id="ctl-type"
                label={t('ticket.controls.type')}
                number={ticket.number}
                seen={ticket.version}
                value={ticket.type}
                options={TICKET_TYPES.map((type) => ({ value: type, label: t(`ticket.types.${type}`) }))}
                fallbackAction={typeAction}
                labels={fieldLabels}
              />
              {modules.length > 0 && (
                <AutoSaveSelect
                  field="module"
                  name="moduleId"
                  id="ctl-module"
                  label={t('ticket.controls.module')}
                  number={ticket.number}
                  seen={ticket.version}
                  value={ticket.moduleId ?? ''}
                  options={[{ value: '', label: t('ticket.controls.noModule') }, ...modules.map((m) => ({ value: m.moduleId, label: m.name }))]}
                  fallbackAction={moduleAction}
                  labels={fieldLabels}
                />
              )}
            </div>
          </div>
        ) : null}
        <InfoList
          items={[
            { label: t('ticket.info.assignee'), value: assigneeField.editable ? null : (ticket.assignee?.name ?? t('queues.unassigned')) },
            { label: t('ticket.info.line'), value: t(`ticket.lines.${ticket.line}`) },
            {
              label: t('ticket.info.mergedInto'),
              value: ticket.mergedInto ? (
                <Link href={ticketPath(ticket.mergedInto.number)} className="text-link underline-offset-2 hover:underline" data-merged="">
                  {formatTicketRef(ticket.mergedInto.number)}
                </Link>
              ) : null,
            },
            { label: t('ticket.info.pickupDue'), value: ticket.pickup ? <span data-pickup="">{when(ticket.pickup.dueOn)}</span> : null },
            { label: t('ticket.info.source'), value: t(`ticket.sources.${ticket.source}`) },
          ]}
        />
      </SideBlock>
    ),
    // Боковые блоки берут сведения обращения, уже прочитанные загрузчиком (ticket.facts), и обращение не перечитывают
    // (аудит удобства 06.12.2026, П3; решение 0319). Свои данные каждый блок читает под актором сотрудника.
    ai: (
      <Suspense fallback={pending}>
        <AiBlock staff={staff} facts={ticket.facts} modules={canWrite ? modules : null} canWrite={canWrite} />
      </Suspense>
    ),
    // Сводка переписки (веха CMP1-1, часть Б; решение 0350): только тому, кто ведёт обращения.
    summary: canWrite ? (
      <Suspense fallback={pending}>
        <SummaryBlock staff={staff} ticketId={ticket.facts.ticketId} number={ticket.facts.number} />
      </Suspense>
    ) : null,
    relatedSolutions: (
      <Suspense fallback={pending}>
        <RelatedSolutions staff={staff} facts={ticket.facts} canWrite={canWrite} />
      </Suspense>
    ),
    similar: (
      <Suspense fallback={pending}>
        <SimilarTickets staff={staff} facts={ticket.facts} />
      </Suspense>
    ),
    knownProblem: (
      <Suspense fallback={pending}>
        <KnownProblemBlock staff={staff} facts={ticket.facts} canLink={canWrite && ticket.status !== 'closed' && ticket.mergedInto === null} />
      </Suspense>
    ),
    codeKnowledge: (
      <Suspense fallback={pending}>
        <CodeKnowledgeBlock staff={staff} facts={ticket.facts} />
      </Suspense>
    ),
    tags: <TicketTags number={ticket.number} tags={ticket.tags} known={knownTags} canWrite={canWrite} />,
    devTask: <DevTaskBlock number={ticket.number} devTask={devTask} canManage={canDevelop} canHandOver={canHandOver} mode={devMode} />,
    solution: (
      <Suspense fallback={pending}>
        <SolutionBlock staff={staff} ticketId={ticket.ticketId} number={ticket.number} status={ticket.status} />
      </Suspense>
    ),
    knowledgeMark: (
      <Suspense fallback={pending}>
        <KnowledgeMark staff={staff} facts={ticket.facts} canMark={markable} />
      </Suspense>
    ),
  };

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
          {data.triage && <TriageBar triage={data.triage} search={search} />}
          {search.call && CALL_RESULTS.has(search.call) && <Alert tone={search.call === 'started' ? 'success' : 'danger'}>{t(`calls.result.${search.call}`)}</Alert>}
          {done === 'status' || done === 'sent_resolved' ? (
            // Смена статуса (и "Отправить и решить"): фокус на сообщение, под ним напоминание об отметке знаний (решение 0184).
            <FocusNotice key={notice?.id}>
              <div className="flex flex-col gap-2">
                <Alert tone="success">{t(`ticket.controls.done.${done}`)}</Alert>
                <KnowledgeMarkReminder staff={staff} facts={ticket.facts} canMark={markable} />
              </div>
            </FocusNotice>
          ) : (
            done && <Alert key={notice?.id} tone="success">{t(`ticket.controls.done.${done}`)}</Alert>
          )}
          {/* Клиент попросил закрыть (решение 0317): статус прежний, закрытие разрешёнными переходами одной кнопкой. */}
          {ticket.closeRequestedOn && ticket.status !== 'closed' && (
            <div data-close-request="" className="flex flex-col gap-2 rounded-card border border-border bg-card-soft p-3 tablet:flex-row tablet:items-center tablet:justify-between">
              <p className="text-sm">{t('ticket.closeRequest.text', { time: when(ticket.closeRequestedOn) })}</p>
              {canWrite && (
                <form action={closeOnRequestAction}>
                  <input type="hidden" name="number" value={ticket.number} />
                  <input type="hidden" name="seen" value={ticket.version} />
                  <SubmitButton variant="secondary">
                    {t('ticket.closeRequest.close')}
                  </SubmitButton>
                </form>
              )}
            </div>
          )}
          {error && (
            <Alert key={notice?.id} tone="danger">
              {error.startsWith('problem_')
                ? problemErrorLabel(t, error.slice('problem_'.length))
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
          {/* Полоса состояния (план U1, решение 5): отложение, канал отправителя, прошлый визит и кто ещё здесь одной
              строкой вместо нескольких строк над перепиской. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground" data-ticket-strip="">
            {ticket.snoozedUntil && <span>{t('ticket.snoozed', { time: when(ticket.snoozedUntil) })}</span>}
            {ticket.snoozeReturned && <StatusLabel tone="orange">{t('ticket.snoozeReturned')}</StatusLabel>}
            {ticket.senderUnconfirmed && (
              // Обращение из мессенджера от опознанного по номеру (веха C1, CH-15): совпал номер, личность не подтверждена.
              <StatusLabel tone="orange">{t(!ticket.guestSender && ['telegram', 'whatsapp'].includes(ticket.source) ? 'ticket.phoneMatched' : 'ticket.senderUnconfirmed')}</StatusLabel>
            )}
            {ticket.guestSender && ticket.senderUnconfirmed && <span className="text-secondary-foreground">{t('ticket.senderUnconfirmedHint')}</span>}
            {ticket.changedSince && <span>{t('ticket.lastVisit', { time: when(ticket.changedSince) })}</span>}
            <PresenceBar
              number={ticket.number}
              live={ticket.mode === 'live'}
              labels={{ viewing: t.raw('ticket.presence.viewing') as string, typing: t.raw('ticket.presence.typing') as string, live: t('chats.live'), clientTyping: t('chats.typing') }}
            />
          </div>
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
            <MacroMenu number={ticket.number} version={ticket.version} macros={macros} labels={{ open: t('ticket.macros.open'), list: t('ticket.macros.list'), busy: t('ticket.macros.busy'), failed: t('ticket.macros.failed') }} />
          )}
          {canWrite && (
            // Ниже 1024 px поле ответа прилипает к низу экрана, пока видна переписка: дежурный отвечает с телефона без
            // прокрутки к концу страницы (ТЗ UX-S-11; холст, метки М6 и М9; план CMP1-2, шаг 2b).
            <div data-composer-dock="" className="max-laptop:sticky max-laptop:bottom-0 max-laptop:z-sticky max-laptop:rounded-card max-laptop:shadow-card">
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
            </div>
          )}
        </div>
        {/* min-w-0 у обеих колонок: иначе на 360 колонка сетки берёт ширину содержимого правой колонки (решение 0126). */}
        {/*
          Четыре раздела со сворачиванием (план U1, решение 5; решение 0300) по макету 8.4 (UX8, Р-2): "Сведения"
          (клиент, сроки, контекст, работа, сводка переписки), "Подсказки" (похожие, связанные решения, Тез, известная проблема), "Связи"
          (теги, решение, отметка знаний), "Разработка" (задача разработки, знания из кода). Свёрнутое запоминается
          на устройстве.
        */}
        <aside className="flex min-w-0 flex-col gap-4" aria-label={t('ticket.details')}>
          {SIDE_SECTIONS.map((section) => (
            <CollapsibleSection key={section.id} id={section.id} title={t(`ticket.sections.${section.id}`)} defaultOpen={section.defaultOpen} storageKey={sideSectionKey(section.id)}>
              {section.blocks.map((id) => (
                <Fragment key={id}>{blocks[id]}</Fragment>
              ))}
              {/* Все подсказки пусты: одна строка вместо пустого раздела. Видна, только когда в разделе нет других блоков. */}
              {section.id === 'hints' && <p className="hidden text-sm text-muted-foreground only:block">{t('ticket.sections.hintsEmpty')}</p>}
            </CollapsibleSection>
          ))}
        </aside>
      </div>
    </TicketNoticeProvider>
  );
}
