import { ArrowUp, Building2, Clock3, SlidersHorizontal } from 'lucide-react';
import { Fragment, type ReactNode, Suspense } from 'react';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { callbackNumberOf } from '@/modules/hdh/api/calls';
import { DEVELOPMENT_ROLES, ORG_PULSE_DAYS, type OrgTicketPulse, PRIORITIES, TICKET_TYPES } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { OTHER_TICKETS } from '@/modules/hdt/api/history';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { firstResponseLine, SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { CollapsibleSection } from '@/ui/components/CollapsibleSection';
import { InfoList } from '@/ui/components/InfoList';
import { Skeleton } from '@/ui/components/skeleton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { priorityText } from '@/ui/ticket-status';
import { AiBlock } from './AiBlock';
import { AutoSaveSelect, type FieldLabels } from './AutoSaveSelect';
import { CodeKnowledgeBlock } from './CodeKnowledgeBlock';
import { CustomerHistory } from './CustomerHistory';
import { DevTaskBlock } from './DevTaskBlock';
import { KnownProblemBlock } from './KnownProblemBlock';
import { KnowledgeMark } from './KnowledgeMark';
import type { loadTicketPage } from './loader';
import { PriorityField } from './PriorityField';
import { assignAction } from './status-actions';
import { moduleAction, priorityAction, typeAction } from './property-actions';
import { RelatedSolutions } from './RelatedSolutions';
import { SideBlock } from './SideBlock';
import { SimilarTickets } from './SimilarTickets';
import { SolutionBlock } from './SolutionBlock';
import { SummaryBlock } from './SummaryBlock';
import { assigneeChoice, SIDE_SECTIONS, type SideBlockId, sideSectionKey, ticketContextLines } from './ticket-layout';
import { TicketTags } from './TicketTags';

// Правая колонка обращения у сотрудника (раздел 8.4, UX8, Р-2; вынесена из page.tsx, план HDT1, К10): четыре раздела
// "Сведения", "Подсказки", "Связи", "Разработка" из блоков ниже. Данные те же, что прочитала страница.

type PageData = NonNullable<Awaited<ReturnType<typeof loadTicketPage>>>;

/** Отказы полей, которые показываются у самого поля (сохранение без "Применить"). */
const FIELD_ERRORS = ['forbidden', 'changed', 'reason_required', 'invalid_input', 'not_found', 'rate_limited', 'transition_refused', 'other'] as const;

type Props = {
  staff: StaffContext;
  data: PageData;
  /** Счётчики организации для блока "Клиент"; у гостя "Неопознанных" их нет. */
  pulse: OrgTicketPulse | null;
  /** Номер для перезвона по звонку обращения (CH-48, SC7). */
  callback: Awaited<ReturnType<typeof callbackNumberOf>>;
  when: (date: Date) => string;
};

export async function TicketSidebar({ staff, data, pulse, callback, when }: Props) {
  const t = await getTranslations('agent');
  const format = await getFormatter();
  const { ticket, canWrite, assignable, modules, knownTags, devTask, canDevelop, canHandOver, devMode } = data;
  const slaLine = (due: Date | null) => (due ? when(due) : t('ticket.noDeadline'));
  const left = slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue, ticket.sla.clock);
  const firstLine = firstResponseLine(ticket.sla);
  const slaRunning = ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince;
  const markable = canWrite && ticket.status !== 'closed' && ticket.mergedInto === null;
  const role = staff.actor.staffRole;
  const profile = `/agent/organizations/${ticket.orgId}/members/${ticket.author.id}`;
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
      <SideBlock title={<span className="flex items-center gap-2"><Building2 aria-hidden className="size-4 text-link" />{t('ticket.clientTitle')}</span>} className="gap-1">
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
        {ticket.org && ticket.orgId !== SERVICE_ORG_ID && !ticket.senderUnconfirmed && !ticket.guestSender && (
          <CustomerHistory
            key={`${ticket.number}:${profile}`}
            number={ticket.number}
            profile={profile}
            name={ticket.author.name ?? t('ticket.client')}
            labels={{
              title: t('ticket.history.title'),
              older: t('zc2.older'),
              newer: t('zc2.newer'),
              scope: t('ticket.history.scope', { count: OTHER_TICKETS, org: ticket.org.name }),
              back: t('ticket.history.back'),
              open: t('ticket.history.open'),
              loading: t('ticket.history.loading'),
              empty: t('ticket.history.empty'),
              error: t('ticket.history.error'),
              retry: t('ticket.history.retry'),
              description: t('ticket.history.description'),
              messages: t('ticket.history.messages'),
              earlier: t('ticket.history.earlier'),
              profile: t('clientCard.allChannelsLink'),
              close: t('queues.preview.close'),
            }}
          />
        )}
        <Link
          href={profile}
          className="mt-2 self-start font-medium text-link underline-offset-2 hover:underline laptop:mt-0"
          data-testid="ticket-all-channels"
        >
          {t('clientCard.allChannelsLink')}
        </Link>
      </SideBlock>
    ),
    sla: (
      <SideBlock title={<span className="flex items-center gap-2"><Clock3 aria-hidden className="size-4 text-link" />{t('ticket.slaTitle')}</span>} className="gap-1 laptop:pt-3">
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
        <SideBlock title={t('ticket.contextTitle')} className="gap-1 laptop:pt-3" data-ticket-context="">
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
      <SideBlock title={<span className="flex items-center gap-2"><SlidersHorizontal aria-hidden className="size-4 text-link" />{t('ticket.workTitle')}</span>} className="gap-2">
        <a href="#ticket-conversation" className="inline-flex min-h-control-small items-center gap-1 self-start text-sm font-semibold text-link hover:underline">
          <ArrowUp aria-hidden className="size-4" />{t('ticket.workspace.dialog')}
        </a>
        {canWrite ? (
          // Поля без "Применить" (план U1, решение 5): изменение уходит само, без скриптов обычной формой.
          <div className="flex flex-col gap-3 rounded-control bg-card-soft p-2.5">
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
                  options={[{ value: '', label: t('ticket.controls.noModule') }, ...modules.map((m) => ({ value: m.moduleId, label: m.passive ? t('settings.templates.hiddenModule', { name: m.name }) : m.name }))]}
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
            {
              label: t('ticket.info.pickupDue'),
              value: ticket.pickup ? (
                <span data-pickup="" className="inline-flex flex-wrap items-center gap-1">
                  {when(ticket.pickup.dueOn)}
                  {ticket.pickup.overdue && <StatusLabel tone="danger">{t('ticket.info.pickupOverdue')}</StatusLabel>}
                </span>
              ) : null,
            },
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


  // Четыре раздела со сворачиванием (план U1, решение 5; решение 0300) по макету 8.4 (UX8, Р-2): "Сведения"
  // (клиент, сроки, контекст, работа, сводка переписки), "Подсказки" (похожие, связанные решения, Тез, известная проблема), "Связи"
  // (теги, решение, отметка знаний), "Разработка" (задача разработки, знания из кода). Свёрнутое запоминается
  // на устройстве.
  return (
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
  );
}
