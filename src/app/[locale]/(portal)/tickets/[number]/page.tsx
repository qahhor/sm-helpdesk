import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache, type ReactNode, Suspense } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import {
  ALLOWED_FILE_EXTENSIONS,
  type AttachmentView,
  clientScanLabel,
  CSAT_REASONS,
  findTicketInOtherOrganizations,
  getTicket,
  MAX_FILES_PER_MESSAGE,
  parseNumber,
  TIMELINE_PAGE,
  earlierLink,
} from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { getClientDates } from '@/i18n/dates';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Button, buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { CopyButton } from '@/ui/components/copy-button';
import { DraftCleaner } from '@/ui/components/draft-cleaner';
import { InfoList } from '@/ui/components/InfoList';
import { Markdown } from '@/ui/components/markdown';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { acceptOf } from '../status';
import { switchToTicketAction } from './actions';
import { AiMessage } from './AiMessage';
import { AiThinking } from './AiThinking';
import { TezAnnouncer } from '@/ui/ticket/TezAnnouncer';
import { LiveRefresh } from '@/ui/realtime/LiveRefresh';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { KnownProblemBlock } from './KnownProblemBlock';
import { ReplyForm } from './ReplyForm';
import { ChatGameLayout, ChatGameSlot } from '@/ui/chat/ChatBar';
import { gameMessages } from '@/ui/chat/wait-game/offer';
import { PortalChatBar } from '@/ui/chat/PortalChatBar';
import { waitGameLabels } from '@/ui/chat/wait-game/labels';
import { unsentLabels } from '@/ui/chat/unsent-labels';
import { MessageBubble, TimelineEvent } from '@/ui/components/MessageBubble';
import { AttachmentPreview } from './AttachmentPreview';
import { cn } from '@/ui/cn';
import { type GroupPosition, groupPositions } from '@/ui/message-groups';
import { StatusLine } from './StatusLine';
import { TicketActions } from './TicketActions';
import { TezMark } from '@/ui/brand/TezMark';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { offHoursText } from '../../expect-view';
import { CONTINUE_CHANNELS, continueChannels } from '@/modules/hdh/api/continue';
import { NoticesRead } from './NoticesRead';

// Страница обращения (ТЗ 8.3, FR-TK-07, FR-TK-17): номер копируется одним нажатием, линейка состояния и чей ход,
// переписка в Markdown, файлы с миниатюрами, история статусов в ленте, действия по правам. Невидимое клиенту
// обращение не отличается от несуществующего: страница "не найдено".

/** Номер из адреса. Испорченная последовательность %XX даёт null, а не исключение (ошибку 500). */
function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

type Attachment = Pick<AttachmentView, 'attachmentId' | 'fileName' | 'scanStatus' | 'rejectReason' | 'isImage' | 'isPdf'>;

type TicketProps = {
  params: Promise<{ number: string }>;
  searchParams: Promise<{ done?: string; error?: string; created?: string; shown?: string; continue?: string }>;
};

// Метаданные читают тот же результат в пределах запроса и не раскрывают недоступные обращения.
const readTicket = cache((client: Awaited<ReturnType<typeof requireClientActor>>, raw: string, shown: string | undefined) =>
  getTicket(client, raw, { shown }),
);

export async function generateMetadata({ params, searchParams }: TicketProps): Promise<Metadata> {
  const client = await requireClientActor();
  const raw = safeDecode((await params).number);
  const ticket = raw === null ? null : await readTicket(client, raw, (await searchParams).shown);
  const t = await getTranslations();
  const title = ticket ? formatTicketRef(ticket.number) : t('client.nav.tickets');
  return { title: `${title} | ${t('common.appName')}` };
}

export default async function TicketPage({ params, searchParams }: TicketProps) {
  const client = await requireClientActor();
  const raw = safeDecode((await params).number);
  // Испорченная последовательность %XX в адресе: такого обращения нет.
  if (raw === null) notFound();
  const query = await searchParams;
  const ticket = await readTicket(client, raw, query.shown);
  const t = await getTranslations('client.tickets');
  const tt = await getTranslations('client.tez');
  const tc = await getTranslations('client.chat');
  const locale = (await getLocale()) as Locale;
  if (!ticket) {
    // Обращение другой своей организации: подсказка и переход вместо "не найдено" (UX-C-06).
    const elsewhere = await findTicketInOtherOrganizations(client, raw);
    if (!elsewhere) notFound();
    const label = formatTicketRef(parseNumber(raw) ?? 0);
    return (
      <>
        <PageTitle>{label}</PageTitle>
        <Alert>{t('page.otherOrg.text', { number: label, org: elsewhere.orgName })}</Alert>
        <form action={switchToTicketAction}>
          <input type="hidden" name="orgId" value={elsewhere.orgId} />
          <input type="hidden" name="number" value={label} />
          <Button type="submit">{t('page.otherOrg.switch', { org: elsewhere.orgName })}</Button>
        </form>
      </>
    );
  }
  const { done, error, created } = query;
  const offHours = created === '1' ? await offHoursText(client) : null;
  const d = await getClientDates();
  const when = (date: Date) => d.dateTime(date);
  /**
   * Срок в поясе клиента, как время сообщений: "сегодня, 16:30", "завтра, 09:00" или дата со временем (раздел 8.3;
   * решение 0313). Срок считается по календарю поддержки (FR-SLA-08), меняется только показ момента.
   */
  const deadline = (at: Date) => d.calendar(at);
  const status = (value: string) => t(`statuses.${value}`);
  const label = formatTicketRef(ticket.number);
  const fileErrors = Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, t(`errors.${code}`)]));

  const previewLabels = { download: t('page.preview.download'), close: t('page.preview.close') };
  const files = (list: Attachment[]) =>
    list.length > 0 && (
      <ul className="flex flex-wrap gap-3" aria-label={t('page.files')}>
        {list.map((file) => (
          <li key={file.attachmentId} className="flex max-w-full flex-col gap-1 text-sm">
            {file.scanStatus === 'clean' && file.isImage ? (
              // Картинка открывается в окне поверх страницы (CR-8, решение 0525).
              <AttachmentPreview attachmentId={file.attachmentId} fileName={file.fileName} labels={previewLabels} />
            ) : file.scanStatus === 'clean' ? (
              <span className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">
                <a href={`/api/attachments/${file.attachmentId}`} className="break-all text-link underline-offset-2 hover:underline">
                  {file.fileName}
                </a>
                {/* PDF во встроенном просмотрщике браузера на новой вкладке, без скачивания (CR-8, решение 0525). */}
                {file.isPdf && (
                  <a href={`/api/attachments/${file.attachmentId}?inline=1`} target="_blank" rel="noopener noreferrer" data-pdf-open="" className="text-link underline underline-offset-2">
                    {t('page.preview.openPdf')}
                  </a>
                )}
              </span>
            ) : (
              <span className="break-all" data-scan={file.scanStatus}>
                {file.fileName} <span className="text-muted-foreground">({t(`page.scan.${clientScanLabel(file)}`)})</span>
              </span>
            )}
          </li>
        ))}
      </ul>
    );

  // author и position: группы сообщений одного автора (план GAP1, CR-7; решение 0524); null у Теза, событий и пометок.
  type Entry = { at: Date; key: string; author: string | null; node: (position: GroupPosition) => ReactNode };
  const lastAi = ticket.messages.filter((m) => m.authorType === 'ai').at(-1);
  const lastAiId = lastAi?.messageId ?? null;
  // Последняя запись, которую видит клиент: поток после открытия сообщит, если появилось что-то новее (веха C0).
  const renderedAt = new Date(Math.max(ticket.createdOn.getTime(), ...ticket.messages.map((m) => m.createdOn.getTime()), ...ticket.events.map((e) => e.createdOn.getTime()))).toISOString();
  const authorOf = (m: { isMine: boolean; authorType: string; authorName: string | null }) =>
    m.isMine ? t('page.you') : m.authorType === 'client' ? (m.authorName ?? t('page.colleague')) : t('page.support');
  const entries: Entry[] = [
    {
      at: ticket.createdOn,
      key: 'description',
      author: ticket.isMine ? 'me' : `client:${ticket.author.name ?? ''}`,
      node: (position: GroupPosition) => (
        <MessageBubble
          own={ticket.isMine}
          position={position}
          meta={
            <>
              <span className="font-semibold text-foreground">{ticket.isMine ? t('page.you') : (ticket.author.name ?? t('page.colleague'))}</span>, {when(ticket.createdOn)}
            </>
          }
        >
          <Markdown text={ticket.description} />
          {files(ticket.attachments)}
        </MessageBubble>
      ),
    },
    ...ticket.messages.map((m) => ({
      at: m.createdOn,
      key: m.messageId,
      author: m.authorType === 'ai' || m.isAuto || m.isProblemUpdate ? null : m.isMine ? 'me' : `${m.authorType}:${m.authorName ?? ''}`,
      // Вид Теза только у сообщения с типом автора ai (FR-AI-08, пункт 9 проверки на AI-инъекции): подпись, знак и
      // кнопки рисуются из ссылок сообщения, а не из текста. Текст клиента такого вида не получает никогда.
      node: (position: GroupPosition) => m.authorType === 'ai' && m.aiPayload ? (
        <AiMessage
          client={client}
          number={ticket.number}
          messageId={m.messageId}
          payload={m.aiPayload}
          createdOn={m.createdOn}
          actionable={m.messageId === lastAiId && ticket.aiState === 'active' && ticket.status === 'waiting_customer'}
          canResolve={ticket.isMine || client.actor.orgRole === 'client_admin'}
        />
      ) : (
        <MessageBubble
          own={m.isMine}
          position={position}
          meta={
            <>
              <span className="font-semibold text-foreground">{authorOf(m)}</span>, {when(m.createdOn)}
              {/* Ответ правила автоматизации помечен как автоматический (FR-AUTO-11). */}
              {m.isAuto && (
                <>
                  {' '}
                  <StatusLabel tone="gray">{t('page.autoReply')}</StatusLabel>
                </>
              )}
              {m.isProblemUpdate && (
                <>
                  {' '}
                  <StatusLabel tone="orange">{t('page.problemUpdate')}</StatusLabel>
                </>
              )}
            </>
          }
        >
          <Markdown text={m.body} />
          {files(m.attachments)}
        </MessageBubble>
      ),
    })),
    ...ticket.events
      .filter((e) => e.kind !== 'created')
      .map((e, index) => {
        const text =
          e.kind === 'status'
            ? t('page.events.status', { from: status(String(e.payload.from)), to: status(String(e.payload.to)) })
            : e.kind === 'visibility' || e.kind === 'rated'
              ? t(`page.events.${e.kind}`)
              : e.kind === 'merge'
                ? // Номер основного только если основное видно клиенту (решение 4 плана M3).
                  ticket.mergedInto
                  ? t('page.events.mergedInto', { number: formatTicketRef(ticket.mergedInto.number) })
                  : t('page.events.merged')
                : null;
        return {
          at: e.createdOn,
          key: `event-${index}`,
          author: null,
          node: () => text && (
            <TimelineEvent>
              {text}, {when(e.createdOn)}
            </TimelineEvent>
          ),
        };
      }),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const groups = groupPositions(entries);

  // Действия клиента: основные под перепиской, "Следить" и "Сделать личным" в колонке "Сведения".
  const ticketActions = {
    number: ticket.number,
    status: ticket.status,
    visibility: ticket.visibility,
    watching: ticket.watching,
    closeRequested: ticket.closeRequested,
    can: ticket.can,
    labels: {
      confirm: t('page.confirm'),
      reopen: t('page.reopen'),
      reopenHint: t('page.reopenHint'),
      reopenHintClosed: t('page.reopenHintClosed'),
      reopenClosed: t('page.reopenClosed'),
      createNew: t('page.createNew'),
      toOrg: t('page.toOrg'),
      toPrivate: t('page.toPrivate'),
      watch: t('page.watch'),
      unwatch: t('page.unwatch'),
      rateTitle: t('page.rate.title'),
      rateScore: t('page.rate.score'),
      rateReason: t('page.rate.reason'),
      rateReasonHint: t('page.rate.reasonHint'),
      rateComment: t('page.rate.comment'),
      rateSubmit: t('page.rate.submit'),
      scores: ['1', '2', '3', '4', '5'].map((value) => ({ value, label: t(`page.rate.scores.${value}`) })),
      reasons: CSAT_REASONS.map((value) => ({ value, label: t(`page.rate.reasons.${value}`) })),
      rateErrors: Object.fromEntries(['score', 'reason', 'invalid_input', 'already_rated', 'rate_limited', 'transition_refused', 'forbidden'].map((code) => [code, t(`errors.${code}`)])),
      closeRequest: {
        open: t('page.closeRequest.open'),
        title: t('page.closeRequest.title'),
        text: t('page.closeRequest.text'),
        reason: t('page.closeRequest.reason'),
        submit: t('page.closeRequest.submit'),
        cancel: t('page.closeRequest.cancel'),
        close: t('page.closeRequest.close'),
      },
      closeRequested: t('page.closeRequest.pending'),
      privateConfirm: {
        title: t('page.privateConfirm.title'),
        text: t('page.privateConfirm.text'),
        cancel: t('page.privateConfirm.cancel'),
        close: t('page.privateConfirm.close'),
      },
      reopenDialog: {
        title: t('page.reopenDialog.title'),
        text: t('page.reopenDialog.text'),
        reason: t('page.reopenDialog.reason'),
        submit: t('page.reopenDialog.submit'),
        cancel: t('page.reopenDialog.cancel'),
        close: t('page.reopenDialog.close'),
      },
    },
  };
  return (
    <>
      <NoticesRead number={ticket.number} />
      <Link href="/tickets" className="inline-flex min-h-control items-center self-start text-sm text-link underline-offset-2 hover:underline">
        {t('new.back')}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-secondary-foreground">{label}</span>
          <CopyButton text={label} label={t('page.copy', { number: label })} copiedLabel={t('page.copied')} />
        </div>
        <PageTitle className="break-words">{ticket.title}</PageTitle>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <TicketStatusLabel status={ticket.status} label={status(ticket.status)} />
          <span>{t(`types.${ticket.type}`)}</span>
          <span className="text-muted-foreground">{ticket.visibility === 'org' ? t('page.visibleOrg') : t('page.visiblePrivate')}</span>
        </div>
        {ticket.nextReply && (
          <p className="text-sm" data-next-reply={ticket.nextReply.kind} data-next-reply-late={ticket.nextReply.late ? '' : undefined}>
            {ticket.nextReply.late
              ? t(`page.nextReply.late_${ticket.nextReply.kind}`)
              : t(`page.nextReply.${ticket.nextReply.kind}`, { when: deadline(ticket.nextReply.at) })}
          </p>
        )}
        {ticket.createdByStaff && <p className="text-sm text-muted-foreground">{t('page.createdByStaff')}</p>}
        {ticket.merged && (
          <p className="text-sm" data-merged>
            {ticket.mergedInto ? (
              <Link href={ticketPath(ticket.mergedInto.number, 'client')} className="text-link underline underline-offset-2">
                {t('page.mergedLink', { number: formatTicketRef(ticket.mergedInto.number) })}
              </Link>
            ) : (
              t('page.mergedHidden')
            )}
          </p>
        )}
        {ticket.relatedNumber && (
          <Link href={ticketPath(ticket.relatedNumber, 'client')} className="self-start text-sm text-link underline underline-offset-2">
            {t('page.related', { number: formatTicketRef(ticket.relatedNumber) })}
          </Link>
        )}
      </div>

      {(created === '1' || done === 'replied') && (
        <DraftCleaner
          userId={client.actor.userId}
          scopes={done === 'replied' ? [`reply-${ticket.number}`] : [ticket.relatedNumber ? `new-ticket-${ticket.relatedNumber}` : 'new-ticket']}
        />
      )}
      {/* Подтверждение создания с Тезом (таблица состояний 8.13; проверка интерфейса, U23). Значок, а не крупный Тез:
          на странице может идти его же анимация подготовки ответа, а крупный Тез на экране один (UX-B-04). */}
      {created === '1' && (
        <div role="status" className="flex items-center gap-3 rounded-card border border-success bg-success-bg p-3" data-testid="ticket-created">
          <TezMark size={40} />
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t('page.createdNote', { number: label })}</p>
            {/* Вне рабочего времени: когда ответит сотрудник (UX-C-04; решение 0302). */}
            {offHours && (
              <p className="text-sm" data-testid="off-hours">
                {offHours}
              </p>
            )}
          </div>
        </div>
      )}
      {/* Итог получает фокус, отметка уходит из адреса (HDT2, И18): перечитывание не повторяет итог. */}
      {((done && t.has(`page.done.${done}`)) || error) && (
        <FocusNotice className="flex flex-col gap-2" dropParams={['done', 'error']}>
          {done && t.has(`page.done.${done}`) && <Alert tone="success">{t(`page.done.${done}`)}</Alert>}
          {error && <Alert tone="danger">{t.has(`errors.${error}`) ? t(`errors.${error}`) : t('errors.invalid_input')}</Alert>}
        </FocusNotice>
      )}

      <KnownProblemBlock client={client} number={ticket.number} />

      {/* От 1024 px переписка слева, "Сведения" справа колонкой 320 px, как на холсте (метка Т5; сверка 14.12, решение
          0389 п. 25). Ниже 1024 px колонка уходит под форму ответа. */}
      <div data-wide className="grid grid-cols-1 items-start gap-6 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-ticket-side)] laptop:gap-x-8">
        <div className="flex min-w-0 flex-col gap-6">
          <StatusLine
            status={ticket.status}
            labels={{
              label: t('page.steps.label'),
              created: t('page.steps.created'),
              work: t('page.steps.work'),
              resolved: t('page.steps.resolved'),
              current: t('page.steps.current'),
              turn: t(`page.turn.${ticket.turn}`),
            }}
          />

          <ChatGameLayout gameMessages={ticket.chat ? gameMessages(ticket.messages) : []} replyFieldId="field-body">
          {/* Границы Suspense вокруг чата и живого обновления (решение 0470, п. 8): у них нет серверных действий и своих
              запросов, сервер рисует их сразу в первом ответе, а браузер оживляет каждую отдельной задачей. Действия и форма
              ответа вне границ: их серверные действия с параметрами сервер шифрует асинхронно, и в границе они пришли бы
              отдельной частью ответа после подвала (CLS 0,106 в замере треда RD1). */}
          {/* Онлайн-чат (веха C3, CH-39, CH-41): кто отвечает или срок ответа, "Поддержка Smartup печатает". */}
          {ticket.chat && ticket.status !== 'closed' && (
            <Suspense>
              <PortalChatBar
                number={ticket.number}
                locale={locale}
                timeZone={d.timeZone}
                labels={{
                  aiWithStaff: tc('aiWithStaff'),
                  aiDue: tc.raw('aiDue') as string,
                  waitingStaff: tc('waitingStaff'),
                  staffInChat: tc('staffInChat'),
                  staffDue: tc.raw('staffDue') as string,
                  async: tc('async'),
                  typing: tc('typing'),
                  // Мини-игра при ожидании ответа (план GAME1): строки без форматирования, подстановки заполняет браузер.
                  game: waitGameLabels((key) => tc.raw(`game.${key}`)),
                }}
              />
            </Suspense>
          )}

          <Card>
            <CardContent className="flex flex-col gap-5 pt-4">
              <h2 className="sr-only">{t('page.history')}</h2>
              {earlierLink(ticket.shown, ticket.hasEarlier) === 'link' && (
                <Link href={`${ticketPath(ticket.number, 'client')}?shown=${ticket.shown + TIMELINE_PAGE}`} className="inline-flex min-h-control items-center self-start text-sm text-link underline-offset-2 hover:underline">
                  {t('page.showEarlier')}
                </Link>
              )}
              {earlierLink(ticket.shown, ticket.hasEarlier) === 'limit' && <p className="text-sm text-muted-foreground">{t('page.earlierLimit', { count: ticket.shown })}</p>}
              {entries.map((entry, index) => (
                <div key={entry.key} className={cn('flex flex-col', (groups[index] === 'middle' || groups[index] === 'last') && '-mt-4')}>
                  {entry.node(groups[index]!)}
                </div>
              ))}
              {ticket.aiThinking && <AiThinking labels={{ title: tt('thinking'), hint: tt('thinkingHint') }} />}
              {/* Ответ Теза приходит без перехода: о нём сообщает постоянная невидимая область (HDA2, У3). */}
              <TezAnnouncer
                last={lastAi ? { id: lastAi.messageId, kind: lastAi.aiPayload?.kind ?? null } : null}
                labels={{ answered: tt('live.answered'), handedOff: tt('live.handedOff'), ack: tt('ack.title') }}
              />
              {/* Ответ сотрудника или помощника появляется без обновления страницы (веха C0, ТЗ 19.9). */}
              <Suspense>
                <LiveRefresh url={ticketStreamUrl(ticket.number)} since={renderedAt} labels={{ fresh: t('page.live.fresh'), refresh: t('page.live.refresh') }} />
              </Suspense>
            </CardContent>
          </Card>

          {ticket.csat && <p className="text-sm">{t('page.rate.done', { score: ticket.csat.score })}</p>}

          <TicketActions part="main" {...ticketActions} />

          {ticket.chat && ticket.can.reply && <ChatGameSlot />}
          </ChatGameLayout>
          {ticket.can.reply && (
            <ReplyForm
              userId={client.actor.userId}
              number={ticket.number}
              chat={ticket.chat && ticket.mode === 'live'}
              sent={done === 'replied'}
              accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
              maxFiles={MAX_FILES_PER_MESSAGE}
              labels={{
                reply: t('page.reply'),
                placeholder: t('page.replyPlaceholder'),
                send: t('page.send'),
                sending: t('page.sending'),
                busy: t('files.busy'),
                errors: Object.fromEntries(
                  ['invalid_input', 'rate_limited', 'too_many_files', 'transition_refused', 'file_unavailable', 'upload', 'forbidden', 'not_found', 'too_large', 'unauthenticated'].map((code) => [code, t(`errors.${code}`)]),
                ),
                // Пометка "не отправлено" живого чата (веха C7, поток Д).
                unsent: unsentLabels(tc),
                files: {
                  add: t('files.add'),
                  hint: t('files.hint'),
                  remove: t.raw('files.remove') as string,
                  uploading: t.raw('files.uploading') as string,
                  ready: t('files.ready'),
                  failed: t('files.failed'),
                  errors: fileErrors,
                },
              }}
            />
          )}

          {ticket.can.continueIn && <ContinueIn number={ticket.number} locale={locale} error={query.continue} />}
        </div>
        <aside aria-labelledby="ticket-facts" data-testid="ticket-facts">
          <Card>
            <CardContent className="flex flex-col gap-3 pt-4">
              <SectionTitle id="ticket-facts">{t('page.facts.title')}</SectionTitle>
              <InfoList
                items={[
                  { label: t('page.facts.created'), value: when(ticket.createdOn) },
                  { label: t('page.facts.type'), value: t(`types.${ticket.type}`) },
                  { label: t('page.facts.impact'), value: t(`impacts.${ticket.impact}`) },
                  { label: t('page.facts.visibility'), value: t(`visibilities.${ticket.visibility}`) },
                  { label: t('page.facts.due'), value: ticket.nextReply && !ticket.nextReply.late ? deadline(ticket.nextReply.at) : null },
                ]}
              />
              <TicketActions part="side" {...ticketActions} />
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}

const CONTINUE_ERRORS = new Set(['not_found', 'closed', 'unavailable', 'rate_limited']);

/**
 * "Продолжить в Telegram или WhatsApp" (CR-12, решение 0526): только каналы, которые подключены. Переход идёт через
 * обработчик continue: код привязки создаётся по нажатию, бот связывает обращение с диалогом.
 */
async function ContinueIn({ number, locale, error }: { number: number; locale: Locale; error: string | undefined }) {
  const channels = await continueChannels();
  if (channels.length === 0) return null;
  const t = await getTranslations('client.tickets.page.continue');
  const base = `/${locale}${ticketPath(number, 'client')}/continue`;
  return (
    <section id="continue" aria-labelledby="continue-title" data-continue className="flex flex-col gap-2 text-sm">
      <h2 id="continue-title" className="font-medium">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('text')}</p>
      {error && CONTINUE_ERRORS.has(error) && <Alert tone="danger">{t(`errors.${error as 'closed'}`)}</Alert>}
      <div className="flex flex-wrap gap-2">
        {CONTINUE_CHANNELS.filter((via) => channels.includes(via)).map((via) => (
          <a key={via} href={`${base}?via=${via}`} target="_blank" rel="noopener" data-continue-via={via} className={buttonVariants({ variant: 'secondary' })}>
            {t(via)}
          </a>
        ))}
      </div>
    </section>
  );
}
