'use client';

import { FindInView } from '@/ui/components/FindInView';
import { type FormEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Locale } from '@/i18n/locales';
import type { VisitorView } from '@/modules/hdh/api/visitor';
import type { VisitorTurn } from '@/modules/hdh/pref';
import { publicArticlePath } from '@/modules/hdk/api/search-paths';
import { ChatBar, type ChatBarLabels, ChatGameLayout, ChatGameSlot, useChatTyping } from '@/ui/chat/ChatBar';
import { gameMessages } from '@/ui/chat/wait-game/offer';
import { UnsentNotice, type UnsentLabels, useUnsent } from '@/ui/chat/unsent';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { AnswerCard, type AnswerCardData, type AnswerCardLabels } from '@/ui/kb/AnswerCard';
import { useBotToken } from '@/ui/kb/bot-token';
import { type KbCard, readAnswerPayload } from '@/ui/kb/search-client';
import { POLL_MS, POLL_TRIES } from '@/ui/kb/search-flow';
import type { SearchResultsLabels } from '@/ui/kb/SearchResults';
import { useLive } from '@/ui/realtime/live';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';
import { ticketStreamUrl } from '@/ui/realtime/urls';
import { VoiceButton, type VoiceLabels } from './VoiceButton';

// Чат на сайте для посетителя без входа (веха C4; ТЗ 19.9 "Сайт", CH-05, CH-37, CH-43, CH-44, CH-54; план C4, решения
// 1-7; решение 0269). Имя, телефон и проверка "не робот", затем разговор с чат-ботом справки: ответ блоками
// опубликованных статей (тот же блок, что в поиске), "Помогло", "Не помогло", "Нужен сотрудник", статьи-варианты, если
// готового ответа нет. После передачи: номер обращения, полоса состояния, ответы сотрудника без обновления страницы.
// Токен посетителя живёт в sessionStorage адреса портала внутри рамки (решение 2): перезагрузка не обрывает чат,
// закрытие вкладки обрывает. В запросы он идёт только заголовком "Authorization: Visitor". Сбой связи (веха C7, поток
// Д): сообщение остаётся в поле с пометкой "не отправлено", лежит в sessionStorage рядом с токеном (без токена его
// не отправить) и уходит само с тем же ключом клиента; ключ на устройстве привязан к отпечатку токена сессии.

export type SiteChatLabels = {
  title: string;
  /** Приветствие по назначению виджета (план EXT1-3): поддержка, продажи, партнёры. */
  intro: string;
  introSales: string;
  introPartners: string;
  /** Срок ответа в шапке, подстановка {minutes} (CR-1). */
  reply: string;
  name: string;
  phone: string;
  phoneHint: string;
  start: string;
  starting: string;
  privacy: string;
  off: string;
  helpLink: string;
  you: string;
  bot: string;
  support: string;
  message: string;
  send: string;
  needStaff: string;
  helped: string;
  notHelped: string;
  thanks: string;
  preparing: string;
  noAnswer: string;
  /** "Возможно, вы о..." над вариантами уточнения (решение 0510): варианты ссылками на статьи. */
  clarify: string;
  /** "откроется в новой вкладке" у ссылок вариантов уточнения (HDK1 У10). */
  newTab?: string;
  options: string;
  limited: string;
  handedOff: string;
  closed: string;
  restart: string;
  loading: string;
  files: string;
  phonePlaceholder: string;
  /** Голосовое после передачи сотруднику (VC1-4, решение 0444). */
  voice: VoiceLabels;
  errors: Record<'bot_check' | 'rate_limited' | 'visitor_blocked' | 'invalid_input' | 'turns_full' | 'session_closed' | 'other', string>;
  unsent: UnsentLabels;
};

const KEY = 'hub:site-chat';
const listeners = new Set<() => void>();
const readToken = (): string | null => {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return memory;
  }
};
// Хранилище недоступно (запрет третьих сторон в рамке): токен живёт только в памяти страницы.
let memory: string | null = null;
function writeToken(token: string | null): void {
  memory = token;
  try {
    if (token) window.sessionStorage.setItem(KEY, token);
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // память страницы уже обновлена
  }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

type Answer = { state: 'waiting' } | { state: 'answered'; data: AnswerCardData } | { state: 'clarify'; options: KbCard[] } | { state: 'none' };
type BotTurn = Extract<VisitorTurn, { kind: 'bot' }>;
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
/** Своё голосовое: тело сообщения - имя файла записи (visitorVoice), посетитель видит подпись, а не имя файла. */
const VOICE_BODY = /^voice-[0-9]{14}\.(?:webm|ogg|m4a)$/;
const ERROR_CODES = ['bot_check', 'rate_limited', 'visitor_blocked', 'invalid_input', 'turns_full', 'session_closed'] as const;

/**
 * Отпечаток токена для ключа на устройстве (FNV-1a, 32 бита): сообщение одной сессии не уйдёт в другую, а сам
 * токен в имени ключа не хранится.
 */
function tokenPrint(token: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

async function errorCode(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === 'string' ? body.code : 'other';
}

// Окно чата по холсту "3 · Чат сайта" (метки Ч1-Ч4; план U2, шаг U2-8): тёмная шапка с Тезом сверху, переписка
// пузырями на фоне страницы, поле ввода закреплено внизу.
const SHELL = 'flex min-h-dvh flex-col';
const BODY = 'flex flex-1 flex-col gap-3 p-4';
const OWN = 'motion-safe:animate-message-in self-end rounded-card rounded-ee-bubble-tail bg-selected min-w-0 max-w-full wrap-anywhere px-4 py-3 text-sm';
const OTHER = 'whitespace-pre-wrap break-words rounded-card rounded-es-bubble-tail bg-card px-4 py-3 shadow-hairline';
const BOT = 'flex flex-col gap-2 rounded-card rounded-es-bubble-tail bg-card px-4 py-3 shadow-hairline';

function ChatHeader({ title, reply }: { title: string; reply: string | null }) {
  return (
    <header className="sticky top-0 z-sticky flex items-center gap-3 bg-header px-4 py-3 text-header-foreground">
      <span className="flex shrink-0 rounded-chip bg-card">
        <TezMark size={32} onDark={false} />
      </span>
      <div className="flex min-w-0 flex-col">
        <h1 id="site-chat-title" className="text-lg font-semibold">
          {title}
        </h1>
        {/* Срок ответа (пункт Crisp CR-1, решение 0389 п.14): только в рабочее время. */}
        {reply ? <p className="text-xs" data-chat-reply="">{reply}</p> : null}
      </div>
    </header>
  );
}

export function SiteChat({
  locale,
  widget,
  botSiteKey,
  timeZone,
  labels,
  answerLabels,
  barLabels,
}: {
  locale: Locale;
  /** Ключ виджета из адреса страницы (план EXT1-3); null: основной чат сайта. */
  widget: string | null;
  botSiteKey: string | undefined;
  timeZone: string;
  labels: SiteChatLabels;
  answerLabels: SearchResultsLabels['answer'];
  barLabels: ChatBarLabels;
}) {
  const token = useSyncExternalStore(subscribe, readToken, () => null);
  const [view, setView] = useState<VisitorView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const [purpose, setPurpose] = useState<'support' | 'sales' | 'partners'>('support');
  const [replyMinutes, setReplyMinutes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [rated, setRated] = useState<Record<string, true>>({});
  const { request: botRequest, setSlot: botSlot } = useBotToken(botSiteKey, locale);
  const polled = useRef(new Set<string>());
  const input = useRef<HTMLTextAreaElement | null>(null);

  const request = useCallback(
    (path: string, init: RequestInit = {}) => fetch(path, { ...init, cache: 'no-store', headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Visitor ${token ?? ''}` } }),
    [token],
  );
  const streamRequest = useCallback((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Visitor ${readToken() ?? ''}`);
    return fetch(url, { ...init, headers });
  }, []);

  // Чтение состояния без побочных действий; применяет его apply (в обработчике ответа, не в теле эффекта).
  type Fetched = { kind: 'view'; view: VisitorView } | { kind: 'gone' } | { kind: 'failed' };
  const fetchView = useCallback(async (): Promise<Fetched> => {
    if (!token) return { kind: 'failed' };
    const response = await request('/api/chat/messages').catch(() => null);
    if (!response) return { kind: 'failed' };
    if (response.status === 404) return { kind: 'gone' };
    return response.ok ? { kind: 'view', view: (await response.json()) as VisitorView } : { kind: 'failed' };
  }, [token, request]);
  const apply = useCallback((fetched: Fetched) => {
    if (fetched.kind === 'view') setView(fetched.view);
    if (fetched.kind === 'gone') {
      // Срок сессии вышел: снова форма начала чата.
      writeToken(null);
      setView(null);
    }
  }, []);
  const load = useCallback(() => fetchView().then(apply), [fetchView, apply]);

  useEffect(() => {
    let alive = true;
    void fetchView().then((fetched) => alive && apply(fetched));
    return () => {
      alive = false;
    };
  }, [fetchView, apply]);

  // Назначение виджета для приветствия; выключенный или неизвестный виджет сразу показывает "чат недоступен".
  useEffect(() => {
    let alive = true;
    void fetch(`/api/chat/visitor-widget${widget ? `?key=${encodeURIComponent(widget)}` : ''}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!alive) return;
        if (response.ok) {
          const body = (await response.json().catch(() => null)) as { purpose?: unknown; replyMinutes?: unknown } | null;
          if (body?.purpose === 'sales' || body?.purpose === 'partners' || body?.purpose === 'support') setPurpose(body.purpose);
          if (typeof body?.replyMinutes === 'number') setReplyMinutes(body.replyMinutes);
        } else if ((await errorCode(response)) === 'site_chat_off') setOff(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [widget]);

  // Ответы бота готовятся в фоне: опрос по токену опроса ответа справки, как в поиске (K4).
  useEffect(() => {
    for (const turn of view?.turns ?? []) {
      if (turn.kind !== 'bot' || turn.status !== 'pending' || !turn.answerId || !turn.pollToken || polled.current.has(turn.answerId)) continue;
      const { answerId, pollToken } = turn;
      polled.current.add(answerId);
      void (async () => {
        for (let i = 0; i < POLL_TRIES; i++) {
          const response = await fetch(`/api/kb/answer?zone=site&answerId=${encodeURIComponent(answerId)}&pollToken=${encodeURIComponent(pollToken)}`, { cache: 'no-store' }).catch(() => null);
          const payload = response?.ok ? readAnswerPayload(await response.json().catch(() => null)) : null;
          if (payload?.status === 'answered') {
            setAnswers((all) => ({ ...all, [answerId]: { state: 'answered', data: { leadId: payload.leadId, blocks: payload.blocks, sources: payload.sources } } }));
            return;
          }
          // Уточнение (решение 0510): варианты ссылками на статьи; новый вопрос посетитель задаёт сам.
          if (payload?.status === 'clarify') {
            setAnswers((all) => ({ ...all, [answerId]: { state: 'clarify', options: payload.options } }));
            return;
          }
          if (payload && payload.status !== 'pending') break;
          if (i === 0) setAnswers((all) => ({ ...all, [answerId]: all[answerId] ?? { state: 'waiting' } }));
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
        setAnswers((all) => ({ ...all, [answerId]: { state: 'none' } }));
      })();
    }
  }, [view]);

  const number = view?.state === 'staff' ? view.number : null;
  useLive(
    number ? ticketStreamUrl(number) : null,
    (signal) => {
      if (signal !== 'presence' && signal !== 'typing') void load();
    },
    null,
    streamRequest,
  );
  const typing = useChatTyping(request, view?.state === 'staff');
  const [text, setText] = useState('');
  const queue = useUnsent({
    scope: token ? `site:${tokenPrint(token)}` : null,
    storage: 'session',
    enabled: Boolean(token),
    send: async ({ key, body }) => {
      const response = await request('/api/chat/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: body, clientKey: key }) }).catch(() => null);
      const outcome = await responseOutcome(response);
      if (outcome.kind !== 'refused') return outcome;
      if (outcome.status === 404) {
        // Срок сессии вышел: снова форма начала чата (проверка C4).
        writeToken(null);
        setView(null);
      } else if (outcome.code === 'session_closed') await load();
      else if (outcome.code === 'site_chat_off') setOff(true);
      else setError(outcome.code ?? 'other');
      return outcome;
    },
    onSent: (message) => {
      setText((current) => (current === message.body ? '' : current));
      void load();
    },
    onRestore: (body) => setText((current) => (current.trim() === '' ? body : current)),
  });
  const sending = queue.state.phase === 'sending';

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const botToken = await botRequest();
      const response = await fetch('/api/chat/visitor-session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: String(form.get('name') ?? ''), phone: String(form.get('phone') ?? ''), locale, page: document.referrer || null, botToken, widget }),
      });
      if (response.ok) {
        writeToken(((await response.json()) as { token: string }).token);
        // Форма начала исчезла: фокус в поле вопроса (проверка C4).
        window.setTimeout(() => input.current?.focus(), 0);
        return;
      }
      const code = await errorCode(response);
      if (code === 'site_chat_off') setOff(true);
      else setError(code);
    } catch {
      setError('other');
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setError(null);
    queue.submit(text);
  }

  async function handoff() {
    setBusy(true);
    setError(null);
    const response = await request('/api/chat/visitor-handoff', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
    setBusy(false);
    if (response?.ok) {
      await load();
      return;
    }
    if (response?.status === 404) {
      writeToken(null);
      setView(null);
      return;
    }
    const code = response ? await errorCode(response) : 'other';
    if (code === 'site_chat_off') setOff(true);
    else setError(code);
  }

  async function rate(answerId: string, helped: boolean) {
    setRated((all) => ({ ...all, [answerId]: true }));
    input.current?.focus();
    await request('/api/chat/visitor-rate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answerId, helped }) }).catch(() => null);
  }

  // Новая реплика видна над закреплённым полем ввода: окно прокручивается к концу переписки (план U2, шаг U2-8).
  // Ответ справки приходит в ту же реплику после "Тез думает" (waiting, затем answered): смена состояния ответа тоже
  // прокручивает, иначе на телефоне ответ оставался под полем ввода (финальная проверка RD1 13.12.2026, решение 0402).
  const lines = `${(view?.turns.length ?? 0) + (view?.chat?.messages.length ?? 0)}:${Object.values(answers)
    .map((answer) => answer.state)
    .join(',')}`;
  useEffect(() => {
    if (lines !== '0:') window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [lines]);

  const { view: viewLabels, ...cardRest } = answerLabels;
  const cardLabels: AnswerCardLabels = { ...cardRest, view: { warning: viewLabels.warning, info: viewLabels.info, step: (n) => viewLabels.step.replace('{n}', String(n)) } };
  const errorText = error ? labels.errors[(ERROR_CODES as readonly string[]).includes(error) ? (error as (typeof ERROR_CODES)[number]) : 'other'] : null;
  const helpHref = `/${locale}/kb`;
  const reply = replyMinutes === null ? null : labels.reply.replace('{minutes}', String(replyMinutes));

  if (off) {
    return (
      <section className={SHELL} aria-labelledby="site-chat-title">
        <ChatHeader title={labels.title} reply={reply} />
        <div className={BODY}>
          <p className={OTHER}>{labels.off}</p>
          <a href={helpHref} target="_blank" rel="noopener" className="inline-flex min-h-control items-center justify-center rounded-control border border-input bg-card px-3 text-center text-sm font-semibold text-link outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring">
            {labels.helpLink}
          </a>
        </div>
      </section>
    );
  }

  if (!token) {
    return (
      <section className={SHELL} aria-labelledby="site-chat-title">
        <ChatHeader title={labels.title} reply={reply} />
        <div className={BODY}>
        <p className={OTHER}>{purpose === 'sales' ? labels.introSales : purpose === 'partners' ? labels.introPartners : labels.intro}</p>
        <form onSubmit={start} className="flex flex-col gap-3" data-testid="site-chat-start">
          <div className="flex flex-col gap-1">
            <Label htmlFor="site-chat-name">{labels.name}</Label>
            <Input id="site-chat-name" name="name" required maxLength={100} autoComplete="name" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="site-chat-phone">{labels.phone}</Label>
            <Input id="site-chat-phone" name="phone" type="tel" required maxLength={40} autoComplete="tel" placeholder={labels.phonePlaceholder} aria-describedby="site-chat-phone-hint" />
            <p id="site-chat-phone-hint" className="text-xs text-muted-foreground">
              {labels.phoneHint}
            </p>
          </div>
          <div ref={botSlot} />
          <p className="text-xs text-muted-foreground">{labels.privacy}</p>
          {errorText && (
            <p role="alert" className="text-sm text-destructive-on-bg">
              {errorText}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? labels.starting : labels.start}
          </Button>
        </form>
        </div>
      </section>
    );
  }

  if (!view) {
    // Токен есть, состояние ещё не прочитано (или нет связи): без формы и кнопок, которые могли бы не совпасть с ним.
    return (
      <section className={SHELL} aria-labelledby="site-chat-title" aria-busy="true">
        <ChatHeader title={labels.title} reply={reply} />
        <div className={BODY}>
          <p role="status" className="text-secondary-foreground">
            {labels.loading}
          </p>
        </div>
      </section>
    );
  }
  const state = view.state;
  // Оценка из реплик сессии: после перезагрузки кнопки не появляются снова (проверка C4).
  const ratedIds = new Set([...Object.keys(rated), ...view.turns.flatMap((t) => (t.kind === 'rating' ? [t.answerId] : []))]);
  const lastBot = [...(view?.turns ?? [])].reverse().find((t): t is BotTurn => t.kind === 'bot');
  return (
    <section className={SHELL} aria-labelledby="site-chat-title" data-site-chat-state={state}>
      <ChatHeader title={labels.title} reply={reply} />
      <ChatGameLayout gameMessages={gameMessages(view?.chat?.messages ?? [])} replyFieldId="site-chat-text">
      <div className={BODY}>
      {Boolean(view?.turns?.length || view?.chat?.messages?.length) && <FindInView adjacent />}
      <ol className="flex flex-col gap-3" aria-label={labels.title} role="log" aria-live="polite">
        {(view?.turns ?? []).map((turn, index) => {
          if (turn.kind === 'rating') return null;
          if (turn.kind === 'visitor')
            return (
              <li key={index} className={OWN}>
                <span className="sr-only">{labels.you}: </span>
                <span className="whitespace-pre-wrap break-words">{turn.text}</span>
              </li>
            );
          const answer = turn.answerId ? answers[turn.answerId] : undefined;
          return (
            <li key={index} className="flex flex-col gap-2 text-sm motion-safe:animate-message-in" data-bot-status={turn.status}>
              <span className="text-xs text-muted-foreground">{labels.bot}</span>
              {/* Ответ Теза пузырём слева (холст, метка Ч2; план U2, шаг U2-8). */}
              <div className={BOT}>
              {turn.status === 'pending' && answer?.state === 'answered' && (
                <AnswerCard
                  embedded
                  answer={answer.data}
                  labels={cardLabels}
                  articleHref={(card) => publicArticlePath(locale, card.number, card.slug)}
                  imageHref={(articleNumber, fileId) => {
                    const card = answer.data.sources.find((s) => s.number === articleNumber);
                    return `${publicArticlePath(locale, articleNumber, card?.slug ?? '')}/files/${fileId.toLowerCase()}`;
                  }}
                  rating={
                    turn.answerId && state === 'bot' ? (
                      ratedIds.has(turn.answerId) ? (
                        <p className="text-sm text-secondary-foreground">{labels.thanks}</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" size="small" variant="secondary" onClick={() => void rate(turn.answerId as string, true)}>
                            {labels.helped}
                          </Button>
                          <Button type="button" size="small" variant="secondary" onClick={() => void rate(turn.answerId as string, false)}>
                            {labels.notHelped}
                          </Button>
                        </div>
                      )
                    ) : undefined
                  }
                />
              )}
              {turn.status === 'pending' && (!answer || answer.state === 'waiting') && <p className="text-secondary-foreground">{labels.preparing}</p>}
              {((turn.status === 'pending' && answer?.state === 'none') || (turn.status === 'no_answer' && turn.articles.length === 0)) && <p>{labels.noAnswer}</p>}
              {turn.status === 'pending' && answer?.state === 'clarify' && (
                <div className="flex flex-col gap-2" data-testid="site-chat-clarify">
                  <p>{labels.clarify}</p>
                  <ul className="flex flex-col gap-1">
                    {answer.options.map((a) => (
                      <li key={a.number}>
                        <a href={publicArticlePath(a.locale, a.number, a.slug)} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center text-link underline underline-offset-2">
                          {a.title}
                          {labels.newTab && <span className="sr-only"> ({labels.newTab})</span>}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {turn.status === 'no_answer' && turn.articles.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p>{labels.options}</p>
                  <ul className="flex flex-col gap-1">
                    {turn.articles.map((a) => (
                      <li key={a.number}>
                        <a href={publicArticlePath(a.locale, a.number, a.slug)} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center text-link underline underline-offset-2">
                          {a.title}
                          {labels.newTab && <span className="sr-only"> ({labels.newTab})</span>}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {turn.status === 'limited' && <p>{labels.limited}</p>}
              </div>
            </li>
          );
        })}
        {state !== 'bot' &&
          (view?.chat?.messages ?? []).map((m) => (
            <li key={m.messageId} className={m.authorType === 'client' ? OWN : 'flex flex-col gap-1 self-start text-sm motion-safe:animate-message-in'}>
              {m.authorType !== 'client' && <span className="text-xs text-muted-foreground">{labels.support}</span>}
              {m.authorType === 'client' && <span className="sr-only">{labels.you}: </span>}
              <span className={m.authorType === 'client' ? 'whitespace-pre-wrap break-words' : OTHER}>
                {m.authorType === 'client' && m.files > 0 && VOICE_BODY.test(m.body) ? labels.voice.sent : m.body}
              </span>
              {m.files > 0 && m.authorType !== 'client' && <span className="text-xs text-muted-foreground">{labels.files}</span>}
            </li>
          ))}
      </ol>
      {state === 'staff' && number && (
        <>
          <p className="text-sm font-semibold" data-testid="site-chat-number">
            {fill(labels.handedOff, { number: String(number) })}
          </p>
          <ChatBar number={number} labels={barLabels} locale={locale} timeZone={timeZone} request={request} streamRequest={streamRequest} />
        </>
      )}
      {state === 'closed' && (
        <div className="flex flex-col gap-2">
          <p className="text-secondary-foreground">{labels.closed}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setError(null);
              writeToken(null);
            }}
          >
            {labels.restart}
          </Button>
        </div>
      )}
      {state === 'bot' && lastBot === undefined && (
        <a href={helpHref} target="_blank" rel="noopener" className="text-sm text-link underline underline-offset-2">
          {labels.helpLink}
        </a>
      )}
      </div>
      {state !== 'closed' && (
        // Поле ввода закреплено внизу окна (холст, метка Ч4; план U2, шаг U2-8; находка Н1 решения 0402): переписка
        // прокручивается, поле и "Нужен сотрудник" всегда на экране.
        <div className="sticky bottom-0 z-sticky flex max-h-sheet flex-col gap-2 border-t border-border bg-card p-3" data-site-chat-composer="">
          {state === 'staff' && <ChatGameSlot />}
          {errorText && (
            <p role="alert" className="text-sm text-destructive-on-bg">
              {errorText}
            </p>
          )}
          <form onSubmit={send} className="flex shrink-0 flex-col gap-2">
            <Label htmlFor="site-chat-text" className="sr-only">
              {labels.message}
            </Label>
            <div className="flex items-end gap-2">
              <Textarea
                ref={input}
                id="site-chat-text"
                name="text"
                required
                maxLength={2000}
                rows={1}
                // Одна строка, растёт по вводу (находка треда UI/UX 13.12, решение 0389 п.17).
                className="min-h-control max-h-40 resize-none"
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  // Текст изменён после сбоя: это уже другое сообщение, само оно не уйдёт.
                  if (queue.state.unsent && event.target.value !== queue.state.unsent.body) queue.drop();
                }}
                onInput={typing}
                placeholder={labels.message}
                aria-describedby={unsentVisible(queue.state) ? 'site-chat-unsent' : undefined}
              />
              {/* aria-disabled, а не disabled: фокус остаётся на кнопке во время отправки (проверка C4). */}
              <Button type="submit" aria-disabled={busy || sending} onClick={(event) => (busy || sending) && event.preventDefault()}>
                {labels.send}
              </Button>
            </div>
            <UnsentNotice id="site-chat-unsent" state={queue.state} labels={labels.unsent} onRetry={queue.retry} onResume={queue.resume} />
            {state === 'bot' && (
              <Button type="button" variant="secondary" className="self-start" disabled={busy} onClick={() => void handoff()} data-testid="site-chat-need-staff">
                {labels.needStaff}
              </Button>
            )}
          </form>
          {state === 'staff' && <VoiceButton labels={labels.voice} request={request} onSent={() => void load()} />}
        </div>
      )}
      </ChatGameLayout>
    </section>
  );
}
