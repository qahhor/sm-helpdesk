'use client';

import { FindInView } from '@/ui/components/FindInView';
import { Paperclip } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { FilePicker } from '@/ui/components/file-picker';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { ChatBar, ChatGameLayout, ChatGameSlot, useChatTyping } from '@/ui/chat/ChatBar';
import { gameMessages } from '@/ui/chat/wait-game/offer';
import { waitGameLabels } from '@/ui/chat/wait-game/labels';
import { latestOnly } from '@/ui/realtime/latest';
import { useLive } from '@/ui/realtime/live';
import { checkChangedSince } from '@/ui/realtime/poll-check';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { handOverUnsent, UnsentNotice, useUnsent } from '@/ui/chat/unsent';
import { browserDrafts, clearDraft, draftKey, loadDraft, saveDraft } from '@/ui/drafts';
import { formatCalendar, formatDateTime } from '@/i18n/format';
import type { RichNode } from '@/lib/rich-text';
import { useDeviceTimeZone } from '@/ui/shell/TimeZoneCookie';
import { RichText } from './RichText';
import { fill, useWidget } from './session';
import { type TezAi, TezMessage, tezFeedbackKey } from './TezMessage';
import { TezAnnouncer } from '@/ui/ticket/TezAnnouncer';
import { TezThinkingCard } from '@/ui/ticket/TezMessageView';
import { cn } from '@/ui/cn';
import { groupPositions } from '@/ui/message-groups';
import { MessageBubble } from '@/ui/components/MessageBubble';
import { WIDGET_RATE_REASONS } from './rate-reasons';
import { unsentWidgetLabels } from './unsent-labels';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { PageTitle } from '@/ui/components/typography';

// Обращение в виджете (план M6, задача 6; решение 13): переписка, ответ с файлами, вложения и подтверждение решения.
// Остальное (подписки, видимость, оценка с причиной, повторное открытие) по ссылке "Открыть в портале" в новой
// вкладке с обычным входом. Данные только клиентской проекции (GET /api/embed/tickets/{номер}); ответ сотрудника
// подписан "Поддержка Smartup" без имени. Ответ AI-помощника (автор ai) рисуется видом Теза с кнопками (волна 7, T1;
// FR-AI-08): клиент видит, что ответил AI, а не сотрудник. Ответ в чате при сбое связи (веха C7, поток Д) остаётся в
// поле с пометкой "не отправлено" и уходит сам с тем же ключом клиента; файлы ответа только в памяти страницы.

// UX6, К9 (решение 0319): срок ответа поддержки, даты сообщений, текст с форматированием деревом от сервера и
// черновик ответа на устройстве, как в кабинете. Время в поясе устройства (решение 0313).

type Attachment = { attachmentId: string; fileName: string; size: number; scanStatus: string; isImage: boolean; isPdf: boolean };
type Message = {
  messageId: string;
  authorType: 'client' | 'support' | 'ai';
  authorName: string | null;
  isMine: boolean;
  isAuto: boolean;
  body: string;
  rich?: RichNode[] | null;
  createdOn: string;
  attachments: Attachment[];
  ai?: TezAi;
};
type Ticket = {
  number: number;
  title: string;
  description: string;
  descriptionRich?: RichNode[] | null;
  status: string;
  createdOn: string;
  turn: 'client' | 'support' | 'none';
  attachments: Attachment[];
  messages: Message[];
  can: { reply: boolean; confirm: boolean; rate?: boolean };
  nextReply?: { kind: 'first_response' | 'resolution'; at: string; late: boolean } | null;
  timeZone: string;
  /** Тез готовит первый ответ (решение 23; HDA2, У4): виджет показывает "Тез ищет решение" и перечитывает обращение. */
  aiThinking?: boolean;
};

/** Опрос, пока Тез готовит первый ответ вне чата (HDA2, У4): как запасной опрос страницы обращения портала. */
const THINKING_POLL_MS = 5_000;

/** Текст деревом, если сервер его прислал, иначе как есть. */
const Body = ({ text, rich }: { text: string; rich?: RichNode[] | null }) =>
  rich ? <RichText nodes={rich} /> : <p className="whitespace-pre-wrap break-words">{text}</p>;

/** chat: экран вкладки "Чат" (веха C3): обновление по сигналам потока, полоса чата, "клиент печатает". */
export function TicketView({ number, accept, maxFiles, chat = false }: { number: number; accept: string; maxFiles: number; chat?: boolean }) {
  const w = useWidget();
  // Срок ответа в полосе чата в поясе устройства клиента, как время сообщений (решение 0313).
  const device = useDeviceTimeZone();
  const l = w.labels;
  const [ticket, setTicket] = useState<Ticket | null | 'missing'>(null);
  // Черновик ответа на устройстве (UX6, К9): панель можно закрыть, текст останется. В чате текст держит очередь
  // "не отправлено". Читается при создании состояния: форма ответа появляется только после загрузки обращения в
  // браузере, расхождения с разметкой сервера нет.
  const replyDraft = !chat && w.draftScope ? draftKey(w.draftScope, `widget-reply-${number}`) : null;
  const [body, setBody] = useState(() => (replyDraft && typeof window !== 'undefined' ? (loadDraft(browserDrafts(), replyDraft)?.body ?? '') : ''));
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  // Кнопка под ответом Теза, ответ на которую уходит (HDA2, Д9): отправка видна только у неё.
  const [pendingFeedback, setPendingFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  // Язык текста решения в ответе помощника: язык страницы виджета.
  const path = `/api/embed/tickets/${number}?locale=${encodeURIComponent(w.locale)}`;
  // Время открытия экрана: с него поток и запасной опрос ищут изменения, пришедшие во время первой загрузки.
  const [openedAt] = useState(() => new Date().toISOString());
  const locale = w.locale === 'uz' || w.locale === 'en' ? w.locale : 'ru';
  useEffect(() => {
    if (!replyDraft) return;
    if (body.trim() === '') clearDraft(browserDrafts(), replyDraft);
    else saveDraft(browserDrafts(), replyDraft, { body });
  }, [replyDraft, body]);
  // Запросы состояния могут вернуться не по порядку: показывается ответ только самого позднего (проверка 07.12.2026).
  const [order] = useState(latestOnly);

  useEffect(() => {
    let live = true;
    const token = order.begin();
    w.request(path)
      .then(async (response) => (response.ok ? ((await response.json()) as Ticket) : ('missing' as const)))
      .catch(() => 'missing' as const)
      .then((loaded) => live && order.current(token) && setTicket(loaded));
    return () => {
      live = false;
    };
    // Обращение загружается при открытии экрана.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number]);

  // Чат (C3, CH-41, CH-42): по сигналу потока обращение перечитывается; поток по токену в заголовке, не в адресе, и
  // заголовок берётся заново при каждом открытии (токен виджета продлевается). Без потока опрос раз в 5 секунд
  // сначала спрашивает "изменилось ли" и перечитывает только при изменении (решение 0280).
  const loadedAt = useRef(openedAt);
  const reload = useCallback(() => {
    const at = new Date().toISOString();
    const token = order.begin();
    void w
      .request(path)
      .then(async (response) => (response.ok ? ((await response.json()) as Ticket) : null))
      .then((loaded) => {
        // Устаревший ответ (после него уже начат более поздний запрос) свежее состояние не перезаписывает.
        if (!loaded || !order.current(token)) return;
        loadedAt.current = at;
        setTicket(loaded);
      })
      .catch(() => undefined);
  }, [w, path, order]);
  const chatRequest = useCallback(
    (target: string, init?: RequestInit) => w.request(target, {
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
      accept: new Headers(init?.headers).get('accept'),
      signal: init?.signal,
    }),
    [w],
  );
  const checking = useRef(false);
  useLive(chat ? ticketStreamUrl(number) : null, (signal) => {
    if (signal === 'changed' || signal === 'resync') return reload();
    if (signal !== 'poll' || checking.current) return;
    checking.current = true;
    void checkChangedSince(ticketStreamUrl(number), loadedAt.current, (url) => w.request(url))
      .then((check) => check?.changed && reload())
      .finally(() => {
        checking.current = false;
      });
  }, openedAt, chatRequest);
  const typing = useChatTyping(chatRequest, chat);
  const replyFiles = useRef<string[]>([]);
  const queue = useUnsent({
    scope: w.draftScope ? `${w.draftScope}:chat-${number}` : null,
    enabled: chat,
    send: async ({ key, body: text }) => {
      const token = order.begin();
      const response = await w.request(path, { body: { action: 'reply', body: text, attachmentIds: replyFiles.current, clientKey: key } }).catch(() => null);
      const outcome = await responseOutcome(response);
      if (outcome.kind === 'sent' && response) {
        const saved = (await response.json()) as Ticket;
        if (order.current(token)) setTicket(saved);
      }
      return outcome;
    },
    onSent: (message) => {
      replyFiles.current = [];
      setAttachmentIds([]);
      setPickerKey((k) => k + 1);
      setBody((current) => (current === message.body ? '' : current));
    },
    onRestore: (text) => setBody((current) => (current.trim() === '' ? text : current)),
  });
  const refusedCode = chat && queue.state.refused ? queue.state.refused.code : undefined;
  const shownError = error ?? (refusedCode !== undefined ? ((refusedCode ? l[`errors.${refusedCode}`] : undefined) ?? l['report.errors.failed'] ?? '') : null);

  const act = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const token = order.begin();
    const response = await w.request(path, { body: payload }).catch(() => null);
    setBusy(false);
    if (!response) return setError(l['panel.offline'] ?? '');
    if (response.ok) {
      const saved = (await response.json()) as Ticket;
      // После действия уже начато перечитывание: его ответ свежее, ответ действия состояние не перезаписывает.
      if (order.current(token)) setTicket(saved);
      setBody('');
      setAttachmentIds([]);
      setPickerKey((k) => k + 1);
      return;
    }
    const code = ((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? '';
    setError(l[`errors.${code}`] ?? l['report.errors.failed'] ?? '');
  };

  // Файл: ссылка хранилища на 60 секунд по токену виджета, открывается в новой вкладке. Картинку и PDF браузер
  // показывает сам, без скачивания (CR-8, решение 0525); остальное скачивается.
  const openFile = async (attachment: Attachment) => {
    const inline = attachment.isImage || attachment.isPdf ? '?inline=1' : '';
    const response = await w.request(`/api/attachments/${attachment.attachmentId}${inline}`).catch(() => null);
    const url = response?.ok ? ((await response.json()) as { url?: string }).url : undefined;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const files = (list: Attachment[]) =>
    list.length > 0 && (
      <ul className="flex flex-col gap-1">
        {list.map((a) => (
          <li key={a.attachmentId} className="flex items-center gap-2 text-sm">
            <Paperclip className="size-4 shrink-0 text-secondary-foreground" aria-hidden />
            {a.scanStatus === 'clean' ? (
              <button type="button" className="break-all text-link underline-offset-2 hover:underline" onClick={() => void openFile(a)}>
                {a.fileName}
              </button>
            ) : (
              <span className="break-all">
                {a.fileName} ({l[`page.scan.${a.scanStatus}`] ?? a.scanStatus})
              </span>
            )}
          </li>
        ))}
      </ul>
    );

  const back = (
    <Button variant="ghost" size="small" className="self-start" onClick={w.nav.tickets}>
      {l['tickets.back']}
    </Button>
  );
  // Поле ответа и кнопка отправки: в чате одной строкой с кнопкой файла (решение 0389 п.17), в обращении столбцом.
  const replyField = (
    <Textarea
      id="widget-reply"
      className={chat ? 'min-h-control max-h-40' : undefined}
      rows={chat ? 1 : undefined}
      value={body}
      maxLength={20000}
      placeholder={l['page.replyPlaceholder']}
      aria-describedby={chat && unsentVisible(queue.state) ? 'widget-reply-unsent' : undefined}
      onChange={(event) => {
        setBody(event.target.value);
        typing();
        if (queue.state.unsent && event.target.value !== queue.state.unsent.body) queue.drop();
      }}
    />
  );
  const sendButton = (
    <Button type="submit" disabled={busy || uploading || body.trim() === '' || queue.state.phase === 'sending'}>
      {l['page.send']}
    </Button>
  );

  // Чат: новое сообщение видно над закреплённым полем ответа (план U2, шаг U2-8; находка Н1 решения 0402).
  const lines = ticket && ticket !== 'missing' ? ticket.messages.length : 0;
  useEffect(() => {
    if (chat && lines > 0) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [chat, lines]);
  // Пока Тез готовит первый ответ, обращение вне чата перечитывается раз в 5 секунд (HDA2, У4): иначе клиент до минуты
  // смотрит на заявку без ответа. Сервер снимает отметку через 70 секунд или с первым ответом, и опрос кончается. В
  // чате обращение перечитывает поток событий.
  const thinking = ticket !== null && ticket !== 'missing' && ticket.aiThinking === true;
  useEffect(() => {
    if (!thinking || chat) return;
    const timer = window.setInterval(reload, THINKING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [thinking, chat, reload]);
  if (ticket === null) return <p role="status" className="text-secondary-foreground">{l['panel.waiting']}</p>;
  if (ticket === 'missing')
    return (
      <section className="flex flex-col gap-3">
        {back}
        <Alert>{l['tickets.notFound']}</Alert>
      </section>
    );

  // Группы сообщений одного автора (план GAP1, CR-7; решение 0524): Тез и автоматические ответы группу прерывают.
  const groups = groupPositions(
    ticket.messages.map((m) => ({ author: (m.authorType === 'ai' && m.ai) || m.isAuto ? null : m.isMine ? 'me' : `${m.authorType}:${m.authorName ?? ''}`, at: m.createdOn })),
  );
  const lastAi = ticket.messages.filter((m) => m.authorType === 'ai').at(-1);

  return (
    <article className="flex flex-col gap-4" data-testid="widget-ticket">
      <ChatGameLayout gameMessages={chat ? gameMessages(ticket.messages) : []} replyFieldId="widget-reply">
      {back}
      <header className="flex flex-col gap-1">
        <p className="text-sm text-secondary-foreground">{formatTicketRef(ticket.number)}</p>
        <PageTitle className="break-words">{ticket.title}</PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <TicketStatusLabel status={ticket.status} label={l[`statuses.${ticket.status}`] ?? ''} />
          <span className="text-sm text-secondary-foreground">{l[`page.turn.${ticket.turn}`]}</span>
        </div>
        {ticket.nextReply && (
          <p className="text-sm" data-next-reply={ticket.nextReply.kind}>
            {ticket.nextReply.late
              ? l[`page.nextReply.late_${ticket.nextReply.kind}`]
              : fill(l[`page.nextReply.${ticket.nextReply.kind}`] ?? '', { when: formatCalendar(new Date(ticket.nextReply.at), locale, new Date(), device) })}
          </p>
        )}
      </header>
      {chat && ticket.status !== 'closed' && (
        <ChatBar
          number={ticket.number}
          locale={locale}
          timeZone={device}
          request={chatRequest}
          streamRequest={chatRequest}
          labels={{
            aiWithStaff: l['chat.aiWithStaff'] ?? '',
            aiDue: l['chat.aiDue'] ?? '',
            waitingStaff: l['chat.waitingStaff'] ?? '',
            staffInChat: l['chat.staffInChat'] ?? '',
            staffDue: l['chat.staffDue'] ?? '',
            async: l['chat.async'] ?? '',
            typing: l['chat.typing'] ?? '',
            // Мини-игра при ожидании ответа (план GAME1): в виджете Smartup и в /m/report.
            game: waitGameLabels((key) => l[`chat.game.${key}`]),
          }}
        />
      )}
      <div className="flex flex-col gap-1">
        <p className="text-sm text-secondary-foreground">{formatDateTime(new Date(ticket.createdOn), locale, device)}</p>
        <Body text={ticket.description} rich={ticket.descriptionRich} />
      </div>
      {files(ticket.attachments)}

      {/* В чате переписка - живая область role="log" (C3): она стоит всегда, первое сообщение появляется уже внутри неё. */}
      {ticket.messages.length > 0 && <FindInView adjacent />}
      {(ticket.messages.length > 0 || chat) && (
        <section className="flex flex-col gap-3" aria-label={l['page.history']} {...(chat ? { role: 'log', 'aria-live': 'polite' as const } : {})}>
          {ticket.messages.map((m, index) =>
            // Вид Теза только у сообщения с автором ai и данными ответа: из данных проекции, а не из текста.
            m.authorType === 'ai' && m.ai ? (
              <TezMessage
                key={m.messageId}
                messageId={m.messageId}
                ai={m.ai}
                createdOn={m.createdOn}
                busy={busy}
                pending={pendingFeedback}
                onFeedback={(feedback) => {
                  setPendingFeedback(tezFeedbackKey(feedback));
                  void act({ action: 'ai_feedback', ...feedback }).finally(() => setPendingFeedback(null));
                }}
              />
            ) : (
            // Пузыри, как в кабинете (холст, метка В6; план U2, шаг U2-7д): своё справа, поддержка и коллеги слева.
            <div
              key={m.messageId}
              data-author={m.authorType}
              className={cn('flex flex-col', m.isMine ? 'items-end' : 'items-start', chat && 'motion-safe:animate-message-in', (groups[index] === 'middle' || groups[index] === 'last') && '-mt-2')}
            >
              <MessageBubble
                own={m.isMine}
                position={groups[index]}
                meta={
                  <>
                    <span className="font-semibold text-foreground">
                      {m.isMine ? l['page.you'] : m.authorType === 'support' ? l['page.support'] : (m.authorName ?? l['page.colleague'])}
                    </span>
                    {m.isAuto && <> · {l['page.autoReply']}</>}, {formatDateTime(new Date(m.createdOn), locale, device)}
                  </>
                }
              >
                <Body text={m.body} rich={m.rich} />
                {files(m.attachments)}
              </MessageBubble>
            </div>
            ),
          )}
        </section>
      )}
      {ticket.aiThinking && <TezThinkingCard labels={{ title: l['tez.thinking'] ?? '', hint: l['tez.thinkingHint'] ?? '' }} />}
      {/* Ответ Теза приходит без перехода: о нём сообщает постоянная невидимая область (HDA2, У3). В чате новое сообщение
          читает живая область переписки, вторая область повторила бы его. */}
      {!chat && (
        <TezAnnouncer
          last={lastAi ? { id: lastAi.messageId, kind: lastAi.ai?.kind ?? null } : null}
          labels={{ answered: l['tez.live.answered'] ?? '', handedOff: l['tez.live.handedOff'] ?? '', ack: l['tez.ack.title'] ?? '' }}
        />
      )}

      {shownError && <Alert tone="danger">{shownError}</Alert>}
      {ticket.can.rate && <WidgetRate busy={busy} labels={l} onRate={(score, reason) => void act({ action: 'rate', score, ...(reason ? { reason } : {}) })} />}
      {ticket.can.confirm && (
        <Button disabled={busy} onClick={() => void act({ action: 'confirm' })}>
          {l['page.confirm']}
        </Button>
      )}
      {ticket.can.reply && (
        <div className={chat ? 'sticky bottom-0 z-sticky -mx-4 flex max-h-sheet flex-col gap-2 border-t border-border bg-card px-4 py-3' : 'contents'}>
          {chat && <ChatGameSlot />}
          <form
            className="flex shrink-0 flex-col gap-2"
            data-chat-composer={chat ? '' : undefined}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (body.trim() === '') return;
              if (!chat) {
                void act({ action: 'reply', body, attachmentIds });
                return;
              }
              if (queue.state.phase === 'sending' || uploading) return;
              replyFiles.current = attachmentIds;
              queue.submit(body);
            }}
          >
            <Label htmlFor="widget-reply" className={chat ? 'sr-only' : undefined}>
              {l['page.reply']}
            </Label>
            {!chat && replyField}
            <FilePicker
              key={pickerKey}
              accept={accept}
              maxFiles={maxFiles}
              labels={{
                add: l['files.add'] ?? '',
                hint: l['files.hint'] ?? '',
                remove: l['files.remove'] ?? '',
                uploading: l['files.uploading'] ?? '',
                ready: l['files.ready'] ?? '',
                failed: l['files.failed'] ?? '',
                errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, l[`errors.${code}`] ?? ''])),
              }}
              onBusyChange={setUploading}
              onReadyChange={setAttachmentIds}
              uploadRequest={w.request}
              row={
                chat
                  ? (attach) => (
                      <div className="flex items-end gap-2">
                        {attach}
                        {replyField}
                        {sendButton}
                      </div>
                    )
                  : undefined
              }
            />
            {chat && (
              <UnsentNotice
                id="widget-reply-unsent"
                state={queue.state}
                labels={unsentWidgetLabels(l)}
                onRetry={queue.retry}
                onResume={queue.resume}
                fallback={
                  // Текст уходит в черновик вкладки "Сообщить", очередь снимается (проверка C7, И2).
                  <button
                    type="button"
                    className="text-link underline underline-offset-2"
                    onClick={() => {
                      handOverUnsent(queue, w.draftScope ? draftKey(w.draftScope, 'widget-report') : null);
                      w.nav.report();
                    }}
                  >
                    {l['chat.unsent.newRequest']}
                  </button>
                }
              />
            )}
            {!chat && sendButton}
          </form>
        </div>
      )}
      <a href={w.nav.portalHref(ticketPath(ticket.number, 'client'))} target="_blank" rel="noopener noreferrer" className="text-link underline-offset-2 hover:underline">
        {l['panel.openPortal']}
      </a>
      </ChatGameLayout>
    </article>
  );
}

const SCORES = [1, 2, 3, 4, 5] as const;

/**
 * Оценка закрытого обращения в виджете (план SQ1, шаг SQ1-2, решение 0422): кнопки 1-5, при 1-3 вторым шагом причина
 * кнопками, как в Telegram. Комментарий пишется в кабинете. Ставит оценку общая операция модуля обращений.
 */
function WidgetRate({ busy, labels: l, onRate }: { busy: boolean; labels: Record<string, string>; onRate: (score: number, reason?: string) => void }) {
  const [low, setLow] = useState<number | null>(null);
  return (
    <Card asChild className="flex flex-col gap-2 p-3">
    <section data-testid="widget-rate" aria-labelledby="widget-rate-title">
      <h3 id="widget-rate-title" className="text-sm font-semibold">
        {low === null ? l['page.rate.title'] : l['page.rate.reason']}
      </h3>
      <div className="flex flex-wrap gap-2">
        {low === null
          ? SCORES.map((score) => (
              <Button key={score} type="button" size="small" variant="secondary" disabled={busy} aria-label={l[`page.rate.scores.${score}`]} onClick={() => (score <= 3 ? setLow(score) : onRate(score))}>
                {score}
              </Button>
            ))
          : WIDGET_RATE_REASONS.map((reason) => (
              <Button key={reason} type="button" size="small" variant="secondary" disabled={busy} onClick={() => onRate(low, reason)}>
                {l[`page.rate.reasons.${reason}`]}
              </Button>
            ))}
      </div>
    </section>
    </Card>
  );
}
