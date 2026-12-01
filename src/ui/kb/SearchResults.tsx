'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { helpArticlePath, publicArticlePath } from '@/modules/hdk/api/search-paths';
import { Button, buttonVariants } from '@/ui/components/button';
import { Skeleton } from '@/ui/components/skeleton';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { AnswerCard, type AnswerCardData, type AnswerCardLabels } from './AnswerCard';
import { useBotToken } from './bot-token';
import { KB_QUERY_MIN, type KbCard, type KbZone, newTicketPath, readAnswerPayload, readAskPayload, readSearchPayload } from './search-client';

// Выдача поиска по справке с ответом AI (веха K4, поток Д, задача 13; KB-07, KB-14, KB-47, SK4; ТЗ 18.9, строки
// 4493-4516; решения 0234-0236 и 0238). Страница сама данных не несёт: выдачу и ответ браузер берёт из API, поэтому
// страница открытой справки одинакова для всех и кешируется как оболочка.
//
// Порядок: GET /api/kb/search (статьи и строка журнала logId) -> при найденных статьях POST /api/kb/answer с тем же
// logId (в открытой справке с токеном проверки "не робот", если она включена) -> опрос GET /api/kb/answer, пока ответ
// готовится. Готовый ответ стоит над списком статей; ответа нет: только статьи и "Создать обращение" с вопросом.
// Выбранная статья (из списка или источник ответа) отмечается POST /api/kb/search/click { logId, number }.
// Открытая справка шлёт запросы без кук (credentials: 'omit'): ответ посетителю не зависит от входа.

export type SearchResultsLabels = {
  title: string;
  query: string;
  enterQuery: string;
  loading: string;
  preparing: string;
  failed: string;
  articles: string;
  empty: { title: string; text: string };
  ask: { title: string; button: string };
  rating: { question: string; yes: string; no: string; thanks: string };
  /** Подпись шага в view.step это шаблон с {n}: функция из серверной страницы в браузер не передаётся. */
  answer: Omit<AnswerCardLabels, 'view'> & { view: { warning: string; info: string; step: string } };
};

/** Ответ готовится фоновой задачей: страница спрашивает раз в секунду, но не дольше минуты. */
const POLL_MS = 1000;
const POLL_TRIES = 60;

type Results = { state: 'idle' } | { state: 'loading' } | { state: 'failed' } | { state: 'done'; articles: KbCard[]; logId: string | null };
type Answer = { state: 'none' } | { state: 'waiting' } | { state: 'answered'; data: AnswerCardData; answerId: string; pollToken: string };

const json = { 'content-type': 'application/json' };

/** Состояние выдачи и ответа для одного запроса: состояние другого запроса на экране не показывается. */
type Run = { q: string; results: Results; answer: Answer };

export function SearchResults({ zone, locale, labels, botSiteKey }: { zone: KbZone; locale: Locale; labels: SearchResultsLabels; botSiteKey?: string }) {
  const q = (useSearchParams().get('q') ?? '').trim();
  const [run, setRun] = useState<Run>({ q: '', results: { state: 'idle' }, answer: { state: 'none' } });
  const credentials: RequestCredentials = zone === 'site' ? 'omit' : 'same-origin';
  const { request: botToken, setSlot: botSlot } = useBotToken(zone === 'site' ? botSiteKey : undefined, locale);
  const generation = useRef(0);

  // Пока запрос не выполнен, состояние выводится из него самого: короткий запрос ничего не ищет, новый ищется.
  const current: Run = run.q === q ? run : { q, results: q.length < KB_QUERY_MIN ? { state: 'idle' } : { state: 'loading' }, answer: { state: 'none' } };
  const { results, answer } = current;

  const articleHref = useCallback((card: KbCard) => (zone === 'site' ? publicArticlePath(locale, card.number, card.slug) : helpArticlePath(locale, card.number, card.slug)), [zone, locale]);

  /** Отметка выбранной статьи в журнале поиска: запрос переживает переход на статью (keepalive). */
  const opened = (logId: string | null, card: KbCard) => {
    if (!logId) return;
    void fetch('/api/kb/search/click', { method: 'POST', headers: json, credentials: 'omit', keepalive: true, body: JSON.stringify({ logId, number: card.number }) }).catch(() => undefined);
  };

  useEffect(() => {
    const mine = ++generation.current;
    const live = () => generation.current === mine;
    if (q.length < KB_QUERY_MIN) return;
    const set = (results: Results, answer: Answer) => {
      if (live()) setRun({ q, results, answer });
    };
    (async () => {
      const response = await fetch(`/api/kb/search?${new URLSearchParams({ q, locale, zone })}`, { credentials });
      const found = response.ok ? readSearchPayload(await response.json()) : null;
      if (!found) return set({ state: 'failed' }, { state: 'none' });
      const done: Results = { state: 'done', ...found };
      // Ничего не найдено: ответа быть не может, модель не спрашивается (KB-47).
      if (found.articles.length === 0) return set(done, { state: 'none' });
      set(done, { state: 'waiting' });
      const token = zone === 'site' && botSiteKey ? await botToken() : null;
      if (!live()) return;
      const asked = await fetch(`/api/kb/answer?zone=${zone}`, {
        method: 'POST',
        headers: json,
        credentials,
        body: JSON.stringify({ question: q, locale, ...(found.logId ? { logId: found.logId } : {}), ...(token ? { botToken: token } : {}) }),
      });
      const ask = asked.ok ? readAskPayload(await asked.json()) : null;
      if (ask?.status !== 'pending') return set(done, { state: 'none' });
      for (let attempt = 0; attempt < POLL_TRIES && live(); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if (!live()) return;
        const polled = await fetch(`/api/kb/answer?${new URLSearchParams({ zone, answerId: ask.answerId, pollToken: ask.pollToken })}`, { credentials });
        const view = polled.ok ? readAnswerPayload(await polled.json()) : null;
        if (view?.status === 'pending') continue;
        if (view?.status === 'answered') return set(done, { state: 'answered', data: view, answerId: ask.answerId, pollToken: ask.pollToken });
        return set(done, { state: 'none' });
      }
      set(done, { state: 'none' });
    })().catch(() => {
      if (live()) setRun((prev) => (prev.q === q && prev.results.state === 'done' ? { ...prev, answer: { state: 'none' } } : { q, results: { state: 'failed' }, answer: { state: 'none' } }));
    });
  }, [q, locale, zone, credentials, botSiteKey, botToken]);

  const logId = results.state === 'done' ? results.logId : null;
  const { view, ...answerLabels } = labels.answer;
  const cardLabels: AnswerCardLabels = { ...answerLabels, view: { warning: view.warning, info: view.info, step: (n) => view.step.replace('{n}', String(n)) } };
  const sources = answer.state === 'answered' ? new Map(answer.data.sources.map((card) => [card.number, card])) : new Map<number, KbCard>();

  return (
    <div className="flex flex-col gap-6" data-testid="kb-search-results" data-state={results.state} data-answer={answer.state}>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold wrap-anywhere">{labels.title}</h1>
        {q.length >= KB_QUERY_MIN ? (
          <p className="text-secondary-foreground wrap-anywhere">
            {labels.query} <span className="font-semibold text-foreground">{q}</span>
          </p>
        ) : (
          <p className="text-secondary-foreground">{labels.enterQuery}</p>
        )}
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {/* Место виджета проверки "не робот" (только открытая справка с ключом сайта). */}
        {zone === 'site' && botSiteKey && <div ref={botSlot} data-testid="kb-bot-check" />}
        {answer.state === 'waiting' && (
          <div className="flex flex-col gap-2 rounded-card border border-border bg-card p-4" data-testid="kb-answer-waiting">
            <p className="text-sm text-secondary-foreground">{labels.preparing}</p>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}
        {answer.state === 'answered' && (
          <AnswerCard
            answer={answer.data}
            labels={cardLabels}
            articleHref={articleHref}
            imageHref={(number, fileId) => {
              const card = sources.get(number);
              const base = zone === 'site' ? publicArticlePath(locale, number, card?.slug ?? '') : helpArticlePath(locale, number, card?.slug ?? '');
              return `${base}/files/${fileId.toLowerCase()}`;
            }}
            onOpen={(card) => opened(logId, card)}
            rating={<AnswerRating answerId={answer.answerId} pollToken={answer.pollToken} labels={labels.rating} />}
          />
        )}
      </div>

      {results.state === 'loading' && <p className="text-secondary-foreground">{labels.loading}</p>}
      {results.state === 'failed' && (
        <p role="alert" className="text-destructive-on-bg">
          {labels.failed}
        </p>
      )}
      {results.state === 'done' &&
        (results.articles.length > 0 ? (
          <section aria-labelledby="kb-search-articles" className="flex flex-col gap-3">
            <h2 id="kb-search-articles" className="text-sm font-semibold uppercase text-secondary-foreground">
              {labels.articles} ({results.articles.length})
            </h2>
            <ul className="flex flex-col divide-y divide-border rounded-card border border-border bg-card" data-testid="kb-search-articles">
              {results.articles.map((card) => (
                <li key={card.number} className="min-w-0">
                  <ReaderLink
                    href={articleHref(card)}
                    onClick={() => opened(results.logId, card)}
                    className="flex min-h-11 flex-col justify-center gap-0.5 px-4 py-3 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="font-semibold text-link wrap-anywhere" lang={card.locale !== locale ? card.locale : undefined}>
                      {card.title}
                    </span>
                    {card.summary && (
                      <span className="text-sm text-secondary-foreground wrap-anywhere" lang={card.locale !== locale ? card.locale : undefined}>
                        {card.summary}
                      </span>
                    )}
                  </ReaderLink>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center" data-testid="kb-search-empty">
            <h2 className="text-lg font-semibold">{labels.empty.title}</h2>
            <p className="max-w-prose text-secondary-foreground">{labels.empty.text}</p>
          </div>
        ))}

      {q.length >= KB_QUERY_MIN && results.state !== 'loading' && (
        <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card border border-border bg-card p-4" data-testid="kb-search-ask">
          <p className="font-semibold">{labels.ask.title}</p>
          <a href={newTicketPath(locale, q)} className={buttonVariants({ variant: 'primary' })}>
            {labels.ask.button}
          </a>
        </section>
      )}
    </div>
  );
}

/** "Ответ помог?": одна оценка на ответ по токену опроса, ветка answer маршрута POST /api/kb/feedback. */
function AnswerRating({ answerId, pollToken, labels }: { answerId: string; pollToken: string; labels: SearchResultsLabels['rating'] }) {
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const rate = async (helpful: boolean) => {
    setBusy(true);
    await fetch('/api/kb/feedback', { method: 'POST', headers: json, credentials: 'omit', body: JSON.stringify({ kind: 'answer', answerId, pollToken, helpful }) }).catch(() => undefined);
    setBusy(false);
    setDone(true);
  };
  if (done)
    return (
      <p role="status" className="text-sm font-medium" data-testid="kb-answer-rated">
        {labels.thanks}
      </p>
    );
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="kb-answer-rating">
      <p className="text-sm font-medium">{labels.question}</p>
      <Button variant="secondary" disabled={busy} onClick={() => rate(true)}>
        <ThumbsUp className="size-4" aria-hidden="true" />
        {labels.yes}
      </Button>
      <Button variant="secondary" disabled={busy} onClick={() => rate(false)}>
        <ThumbsDown className="size-4" aria-hidden="true" />
        {labels.no}
      </Button>
    </div>
  );
}
