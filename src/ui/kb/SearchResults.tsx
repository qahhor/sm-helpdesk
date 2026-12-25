'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useId, useState, useRef } from 'react';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { helpArticlePath, publicArticlePath } from '@/modules/hdk/api/search-paths';
import { TezMark } from '@/ui/brand/TezMark';
import { Button, buttonVariants } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/EmptyState';
import { PILL_OFF, PILL_ON } from '@/ui/components/FilterPill';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { markWords } from './mark-words';
import { useSitePath } from '@/ui/reader/SiteAddress';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { cn } from '@/ui/cn';
import { TezTip } from '@/ui/components/TezTip';
import { ANSWER_BODY_CLASS, ANSWER_CARD_CLASS, ANSWER_PAD, AnswerCard, type AnswerCardLabels, AnswerHead } from './AnswerCard';
import { useBotToken } from './bot-token';
import { KB_QUERY_MIN, type KbCard, type KbSearchPayload, type KbZone, newTicketPath, signInTicketPath } from './search-client';
import { type FlowAnswer, type FlowResults, searchFlow } from './search-flow';
import { TezThinking } from './TezThinking';
import { PageTitle, SectionLabel, SectionTitle } from '@/ui/components/typography';
import { Card } from '@/ui/components/card';

// Выдача поиска по справке с ответом AI (веха K4, поток Д, задача 13; KB-07, KB-14, KB-47, SK4; ТЗ 18.9, строки
// 4493-4516; решения 0234-0236, 0238 и 0239). Страница сама данных не несёт: выдачу и ответ браузер берёт из API, поэтому
// страница открытой справки одинакова для всех и кешируется как оболочка.
//
// Ход запросов в search-flow.ts: GET /api/kb/search -> POST /api/kb/answer -> опрос GET /api/kb/answer. Уход со страницы
// и новый запрос отменяют ход (AbortController). Выбранная статья (из списка или источник ответа) отмечается POST
// /api/kb/search/click { logId, number }. Открытая справка шлёт запросы без кук (credentials: 'omit').
//
// Программа экранного доступа слышит одну живую область страницы (role="status", скрытую): короткое состояние "Найдено N
// статей", "Готовим ответ", "Ответ готов", "Ответа нет" и итог оценки ответа. Сам ответ, место проверки "не робот" и
// список статей в живую область не входят (находка U-I1).
//
// Место ответа (план KB1, решение 5; находка P1-2 оценки 11.12.2026): над списком с первой отрисовки стоит карточка ответа
// с Тезом "Думает" (TezThinking) и местом проверки "не робот"; готовый ответ встаёт в неё телом той же высоты, поэтому
// список не сдвигается. Ответа нет: карточка сворачивается в одну строку. Пустой поиск: EmptyState с Тезом "крылья
// сложены" (ТЗ 8.13). Посетитель открытой справки создаёт обращение через вход (план KB1, решение 6).

export type SearchResultsLabels = {
  title: string;
  query: string;
  enterQuery: string;
  loading: string;
  preparing: string;
  failed: string;
  articles: string;
  /** Шаблон "обновлено {date}" строки выдачи. */
  updated: string;
  /** Пометка версии Smartup для клиента (решение 0344): "Для вашей версии" и шаблон "Для версии {version}". */
  version?: { yours: string; newer: string };
  empty: { title: string; text: string };
  /** Отбор найденного по разделам (план U2, шаг U2-6б): подпись группы чипов и "Все разделы". */
  sections?: { label: string; all: string };
  /** note: "Нужен вход в кабинет Smartup" под кнопкой посетителя открытой справки. */
  ask: { title: string; button: string; note: string };
  /** "Тез готовит ответ" и пояснение под ним. */
  thinking: { title: string; hint: string };
  /** "Возможно, вы о..." и пояснение под вариантами (решение 0510). Без подписей уточнение показывается строкой "ответа нет". */
  clarify?: { title: string; hint: string; chosen?: string; others?: string };
  /** Ответ не подготовлен (HDK1 У2, решение 0513): причина и "Повторить". Без подписей строка "ответа нет", как раньше. */
  unavailable?: { limited: string; bot_check: string; failed: string; retry: string };
  status: { answerReady: string; noAnswer: string; found: Record<'one' | 'few' | 'many' | 'other', string> };
  rating: { question: string; yes: string; no: string; thanks: string; failed: string; limited: string };
  /** Подпись шага в view.step это шаблон с {n}: функция из серверной страницы в браузер не передаётся. */
  answer: Omit<AnswerCardLabels, 'view'> & { view: { warning: string; info: string; step: string } };
};

export type ResultsState = { state: 'idle' } | { state: 'loading' } | FlowResults;
export type AnswerState = FlowAnswer;
/** Оценка ответа: ждёт, отправляется, принята, отклонена пределом частоты, не ушла. */
export type RatingState = 'idle' | 'busy' | 'done' | 'limited' | 'failed';

const json = { 'content-type': 'application/json' };

/** Состояние выдачи и ответа для одного запроса: состояние другого запроса на экране не показывается. */
type Run = { q: string; results: ResultsState; answer: AnswerState };

/** "Найдено N статей" по правилам числа языка страницы. */
function foundText(count: number, locale: Locale, forms: SearchResultsLabels['status']['found']): string {
  const form = new Intl.PluralRules(locale).select(count);
  const template = form === 'one' || form === 'few' || form === 'many' ? forms[form] : forms.other;
  return template.replace('{n}', String(count));
}

/** Фраза единственной живой области страницы: короткое состояние, а не содержимое ответа. */
export function liveStatus(view: { results: ResultsState; answer: AnswerState; rating: RatingState }, locale: Locale, labels: SearchResultsLabels): string {
  const { results, answer, rating } = view;
  if (results.state !== 'done') return '';
  if (answer.state === 'answered') {
    if (rating === 'done') return labels.rating.thanks;
    if (rating === 'failed') return labels.rating.failed;
    if (rating === 'limited') return labels.rating.limited;
    return labels.status.answerReady;
  }
  if (results.articles.length === 0) return labels.empty.title;
  const found = foundText(results.articles.length, locale, labels.status.found);
  if (answer.state === 'waiting') return `${found} ${labels.preparing}`;
  if (answer.state === 'missing') return `${labels.status.noAnswer} ${found}`;
  if (answer.state === 'unavailable') return `${labels.unavailable ? labels.unavailable[answer.reason] : labels.status.noAnswer} ${found}`;
  if (answer.state === 'clarify') return labels.clarify ? `${labels.clarify.title} ${found}` : `${labels.status.noAnswer} ${found}`;
  return found;
}

/**
 * Дата обновления строки выдачи: общий формат дат портала (src/i18n/format.ts, решение 0194), как "Обновлено" статьи.
 * timeZone: пояс клиента в кабинете (веха CA, решение 0313); открытая справка и сайт по Ташкенту.
 */
export function updatedLabel(iso: string, locale: Locale, template: string, timeZone?: string): string {
  return template.replace('{date}', formatDate(new Date(iso), locale, timeZone));
}

/** Строка выдачи (макет 18.9): заголовок, "коротко", раздел и дата обновления копии. */
export function ResultRow({ card, href, locale, timeZone, labels, onOpen, embedded, q = '' }: { card: KbCard; href: string; /** Запрос: его слова выделены (план HDK3, Е2). */ q?: string; locale: Locale; timeZone?: string; labels: Pick<SearchResultsLabels, 'updated' | 'version'>; onOpen?: () => void; embedded?: boolean }) {
  const lang = card.locale !== locale ? card.locale : undefined;
  return (
    <ReaderLink
      href={href}
      target={embedded ? '_blank' : undefined}
      rel={embedded ? 'noopener noreferrer' : undefined}
      onClick={onOpen}
      className="flex min-h-target flex-col justify-center gap-0.5 rounded-control px-2 py-2.5 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="font-semibold text-link wrap-anywhere" lang={lang}>
        {markWords(card.title, q)}
      </span>
      {card.summary && (
        <span className="text-sm text-secondary-foreground wrap-anywhere" lang={lang}>
          {markWords(card.summary, q)}
        </span>
      )}
      {(card.section || card.updatedOn || (card.versionFit && labels.version)) && (
        <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground" data-testid="kb-search-row-meta">
          {card.versionFit && labels.version && (
            <span data-testid="kb-search-row-version" data-fit={card.versionFit}>
              {card.versionFit === 'yours' ? labels.version.yours : labels.version.newer.replace('{version}', card.productVersion ?? '')}
            </span>
          )}
          {card.section && (
            <span className="wrap-anywhere" lang={lang}>
              {card.section}
            </span>
          )}
          {card.updatedOn && <span>{updatedLabel(card.updatedOn, locale, labels.updated, timeZone)}</span>}
        </span>
      )}
    </ReaderLink>
  );
}

export type SearchResultsViewProps = {
  embedded?: boolean;
  q: string;
  zone: KbZone;
  locale: Locale;
  /** Пояс дат выдачи: только кабинет передаёт пояс клиента. */
  timeZone?: string;
  labels: SearchResultsLabels;
  results: ResultsState;
  answer: AnswerState;
  rating: RatingState;
  /** Принятая оценка была "Да": один взмах Теза (UX-B-03). */
  helped?: boolean;
  onRate?: (helpful: boolean) => void;
  /** Место виджета проверки "не робот" (только открытая справка с ключом сайта). */
  botSlot?: ReactNode;
  onOpen?: (logId: string | null, card: KbCard) => void;
  /** Выбор варианта уточнения: тот же вопрос заново по этой статье. */
  onChoose?: (card: KbCard) => void;
  /** Статья, выбранная в уточнении: подпись "Ответ по статье" и возврат к вариантам (HDK1 У4). */
  chosen?: KbCard;
  onOthers?: () => void;
  /** Повтор вопроса после сбоя (HDK1 У2). */
  onRetry?: () => void;
};

/** Разметка страницы поиска по состоянию: без запросов и эффектов, проверяется без браузера. */
export function SearchResultsView({ q, zone, locale, timeZone, labels, results, answer, rating, helped = false, onRate, botSlot, onOpen, onChoose, chosen, onOthers, onRetry, embedded }: SearchResultsViewProps) {
  const short = useSitePath();
  const articleHref = (card: KbCard) => (zone === 'site' ? short(publicArticlePath(locale, card.number, card.slug)) : helpArticlePath(locale, card.number, card.slug));
  const logId = results.state === 'done' ? results.logId : null;
  const { view, ...answerLabels } = labels.answer;
  const cardLabels: AnswerCardLabels = { ...answerLabels, view: { warning: view.warning, info: view.info, step: (n) => view.step.replace('{n}', String(n)) } };
  const sources = answer.state === 'answered' ? new Map(answer.data.sources.map((card) => [card.number, card])) : new Map<number, KbCard>();
  // Место ответа над списком: с первой отрисовки запроса, пока ищутся статьи и готовится ответ. Статей нет: ответа не
  // будет, места нет (KB-47).
  const asked = q.length >= KB_QUERY_MIN;
  const waitingTitle = useId();
  const found = results.state === 'done' && results.articles.length > 0;
  const slot: 'waiting' | 'missing' | 'unavailable' | 'answered' | 'clarify' | null = !asked
    ? null
    : results.state === 'loading' || (found && answer.state === 'waiting')
      ? 'waiting'
      : found && answer.state === 'answered'
        ? 'answered'
        : found && answer.state === 'clarify'
          ? labels.clarify && onChoose
            ? 'clarify'
            : 'missing'
          : found && answer.state === 'missing'
            ? 'missing'
            : found && answer.state === 'unavailable'
              ? labels.unavailable
                ? 'unavailable'
                : 'missing'
              : null;

  // В кабинете сами инструкции дают ответ. Оставляем отдельное сообщение при уточнении и техническом сбое.
  const articlesOnly = zone === 'portal' && !embedded && !chosen && slot === 'missing' && results.state === 'done';

  return (
    <div className="flex flex-col gap-6" data-testid="kb-search-results" data-state={results.state} data-answer={answer.state}>
      <p role="status" className="sr-only" data-testid="kb-search-status">
        {articlesOnly ? foundText(results.articles.length, locale, labels.status.found) : liveStatus({ results, answer, rating }, locale, labels)}
      </p>
      <div className="flex flex-col gap-1">
        <PageTitle className="wrap-anywhere">{labels.title}</PageTitle>
        {q.length >= KB_QUERY_MIN ? (
          <p className="text-secondary-foreground wrap-anywhere">
            {labels.query} <span className="font-semibold text-foreground">{q}</span>
          </p>
        ) : (
          <p className="text-secondary-foreground">{labels.enterQuery}</p>
        )}
      </div>

      {slot !== null && !articlesOnly && (
        // Место ответа принимает фокус после выбора варианта уточнения (HDK1 У4): чтец слышит, что пришло.
        <div id="kb-answer-slot" tabIndex={-1} className="flex flex-col gap-2 outline-none" data-testid="kb-answer-slot" data-slot-state={slot}>
          {chosen && labels.clarify?.chosen && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary-foreground" data-testid="kb-answer-chosen">
              <span className="wrap-anywhere">{labels.clarify.chosen.replace('{title}', chosen.title)}</span>
              {onOthers && labels.clarify.others && (
                <Button variant="ghost" size="small" onClick={onOthers}>
                  {labels.clarify.others}
                </Button>
              )}
            </p>
          )}
          {slot === 'waiting' && (
            <Card asChild className={ANSWER_CARD_CLASS}><section aria-labelledby={waitingTitle}>
              <AnswerHead labels={cardLabels} pending titleId={waitingTitle} />
              <div className={cn(ANSWER_BODY_CLASS, ANSWER_PAD)} data-testid="kb-answer-body">
                <div className="flex flex-col gap-3" data-testid="kb-answer-waiting">
                  <TezThinking labels={labels.thinking} />
                  {botSlot}
                </div>
              </div>
              {/* Строки источника и оценки готового ответа: место занято заранее, список ниже не сдвигается. */}
              <div className="min-h-target" aria-hidden />
              <div className="min-h-target" aria-hidden />
            </section></Card>
          )}
          {slot === 'missing' && (
            <Card asChild className="flex min-h-target items-center px-4 py-2 text-sm text-secondary-foreground">
              <p data-testid="kb-answer-none">{labels.status.noAnswer}</p>
            </Card>
          )}
          {slot === 'unavailable' && answer.state === 'unavailable' && labels.unavailable && (
            <Card asChild className="flex min-h-target flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm text-secondary-foreground"><p data-testid="kb-answer-unavailable" data-reason={answer.reason}>
              <span>{labels.unavailable[answer.reason]}</span>
              {onRetry && (
                <Button variant="secondary" size="small" onClick={onRetry}>
                  {labels.unavailable.retry}
                </Button>
              )}
            </p></Card>
          )}
          {slot === 'clarify' && answer.state === 'clarify' && labels.clarify && (
            <Card asChild className={cn(ANSWER_CARD_CLASS, ANSWER_PAD)}><section aria-labelledby="kb-clarify-title" data-testid="kb-answer-clarify">
              <SectionTitle size="sub" id="kb-clarify-title">
                {labels.clarify.title}
              </SectionTitle>
              {/* Варианты строками во всю ширину с переносом: длинный заголовок читается на телефоне (HDK1 У3). */}
              <ul className="flex flex-col gap-2">
                {answer.options.map((card) => (
                  <li key={card.number} className="min-w-0">
                    <Button variant="secondary" className="h-auto min-h-target w-full justify-start whitespace-normal py-2 text-start wrap-anywhere" onClick={() => onChoose?.(card)} data-clarify-option={card.number}>
                      {card.title}
                    </Button>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-secondary-foreground">{labels.clarify.hint}</p>
            </section></Card>
          )}
          {slot === 'answered' && answer.state === 'answered' && (
            <AnswerCard
              clamp
              embedded={embedded}
              answer={answer.data}
              labels={cardLabels}
              articleHref={articleHref}
              imageHref={(number, fileId) => {
                const card = sources.get(number);
                const base = zone === 'site' ? short(publicArticlePath(locale, number, card?.slug ?? '')) : helpArticlePath(locale, number, card?.slug ?? '');
                return `${base}/files/${fileId.toLowerCase()}`;
              }}
              onOpen={(card) => onOpen?.(logId, card)}
              rating={<AnswerRating state={rating} helped={helped} labels={labels.rating} {...(onRate ? { onRate } : {})} />}
            />
          )}
        </div>
      )}

      {results.state === 'loading' && <p className="text-secondary-foreground">{labels.loading}</p>}
      {results.state === 'failed' && (
        <p role="alert" className="text-destructive-on-bg">
          {labels.failed}
        </p>
      )}
      {results.state === 'done' &&
        (results.articles.length > 0 ? (
          // Статьи карточкой с подписью внутри, как "Популярное" (план U2, шаг U2-5г; холст, метка П3).
          <FoundArticles key={q} articles={results.articles} labels={labels}>
            {(card) => <ResultRow q={q} card={card} href={articleHref(card)} locale={locale} timeZone={timeZone} labels={labels} onOpen={() => onOpen?.(results.logId, card)} embedded={embedded} />}
          </FoundArticles>
        ) : (
          <div data-testid="kb-search-empty">
            {/* Пустой экран: крупный Тез "крылья сложены", на экране он один (ТЗ 8.13, UX-B-04; план KB1, решение 3). */}
            <EmptyState kind="no-results" withTez={zone === 'site'} tezPose="krylyaSlozheny" title={labels.empty.title} text={labels.empty.text} />
          </div>
        ))}

      {q.length >= KB_QUERY_MIN && results.state !== 'loading' && (
        // "Не нашли ответ?" полосой Теза (холст, метка П4). Тез полосы неподвижен; пока ответ готовится, Тез ожидания один
        // в движении (ТЗ 8.13, UX-B-04).
        <section aria-label={labels.ask.title} data-testid="kb-search-ask" data-own-ask="">
          <TezTip
            lead={labels.ask.title}
            text={zone === 'site' ? labels.ask.note : undefined}
            action={
              zone === 'site' ? (
                <VisitorAsk href={signInTicketPath(locale, q)} label={labels.ask.button} variant="primary" newTab={embedded} />
              ) : (
                <a href={newTicketPath(locale, q)} target={embedded ? '_blank' : undefined} rel={embedded ? 'noopener noreferrer' : undefined} className={buttonVariants({ variant: embedded ? 'primary' : 'secondary', className: 'h-auto min-h-control whitespace-normal py-2 text-center' })}>
                  {labels.ask.button}
                </a>
              )
            }
          />
        </section>
      )}
    </div>
  );
}

/** Разделы найденных статей по порядку первого появления, без пустых и повторов (план U2, шаг U2-6б). */
export function sectionsOf(articles: readonly KbCard[]): string[] {
  return [...new Set(articles.map((card) => card.section).filter((section): section is string => section !== null))];
}

/**
 * Чипы отбора по разделам над найденными статьями (план U2, шаг U2-6б; холст, лист UX раздел 5). Отбор идёт по уже
 * найденному, без нового запроса. Раздел один или ни одного: чипов нет.
 */
export function SectionChips({ sections, selected, labels, onSelect }: { sections: string[]; selected: string | null; labels: { label: string; all: string }; onSelect: (section: string | null) => void }) {
  if (sections.length < 2) return null;
  const chip = (on: boolean) =>
    cn(
      'inline-flex min-h-control-small max-w-full items-center rounded-chip border px-3 text-start text-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring',
      // Контур как у FilterPill (border-input, 3:1; WCAG 1.4.11; HDK1 Д9).
      on ? `${PILL_ON} font-semibold` : `${PILL_OFF} hover:bg-card-soft`,
    );
  return (
    <div role="group" aria-label={labels.label} className="flex flex-wrap gap-1.5 px-2" data-testid="kb-search-sections">
      <button type="button" aria-pressed={selected === null} className={chip(selected === null)} onClick={() => onSelect(null)}>
        {labels.all}
      </button>
      {sections.map((section) => (
        <button key={section} type="button" aria-pressed={selected === section} className={chip(selected === section)} onClick={() => onSelect(section)}>
          {section}
        </button>
      ))}
    </div>
  );
}

/** Найденные статьи карточкой с подписью внутри, как "Популярное" (план U2, шаг U2-5г; холст, метка П3), с отбором по разделам. */
function FoundArticles({ articles, labels, children }: { articles: KbCard[]; labels: SearchResultsLabels; children: (card: KbCard) => ReactNode }) {
  const [section, setSection] = useState<string | null>(null);
  const sections = sectionsOf(articles);
  // Выбранного раздела больше нет в выдаче (новый запрос): показываются все статьи.
  const current = section !== null && sections.includes(section) ? section : null;
  const shown = current === null ? articles : articles.filter((card) => card.section === current);
  return (
    <Card asChild className="flex flex-col gap-1 px-2 pb-2 pt-4"><section aria-labelledby="kb-search-articles">
      <SectionLabel id="kb-search-articles" className="px-2">
        {labels.articles} ({shown.length})
      </SectionLabel>
      {labels.sections && <SectionChips sections={sections} selected={current} labels={labels.sections} onSelect={setSection} />}
      <ul className="flex flex-col divide-y divide-border" data-testid="kb-search-articles">
        {shown.map((card) => (
          <li key={card.number} className="min-w-0">
            {children(card)}
          </li>
        ))}
      </ul>
    </section></Card>
  );
}

/** Состояние страницы по выдаче, которую нарисовал сервер (решение 0470): ответа без статей нет, "не будет" сразу строкой. */
function initialRun(initial: { q: string; results: KbSearchPayload }): Run {
  const { articles, logId, answer } = initial.results;
  return { q: initial.q, results: { state: 'done', articles, logId }, answer: { state: articles.length === 0 ? 'none' : answer ? 'waiting' : 'missing' } };
}

/**
 * initial: выдача, нарисованная сервером в первом ответе (открытая справка, решение 0470). Пока запрос в адресе тот же,
 * страница показывает её сразу и спрашивает только ответ AI; новый запрос ищется из браузера, как раньше.
 */
export function SearchResults({ zone, locale, timeZone, labels, botSiteKey, embedded, initial }: { zone: KbZone; locale: Locale; timeZone?: string; labels: SearchResultsLabels; botSiteKey?: string; embedded?: boolean; initial?: { q: string; results: KbSearchPayload } }) {
  const params = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  // Отдельная справка (EXT1-4d): ?site= на странице поиска открытой справки.
  const site = zone === 'site' ? (params.get('site') ?? undefined) : undefined;
  const known = initial && initial.q === q ? initial.results : undefined;
  const [run, setRun] = useState<Run>(() => (initial ? initialRun(initial) : { q: '', results: { state: 'idle' }, answer: { state: 'none' } }));
  const [rating, setRating] = useState<{ answerId: string; state: RatingState; helpful: boolean } | null>(null);
  // Статья, выбранная в уточнении для этого запроса (решение 0510): ход повторяется с ней.
  const [chosen, setChosen] = useState<{ q: string; card: KbCard } | null>(null);
  const article = chosen?.q === q ? chosen.card.number : undefined;
  // Повтор после сбоя (HDK1 У2): тот же запрос заново, счётчик перезапускает ход.
  const [attempt, setAttempt] = useState(0);
  // Варианты уточнения запроса: "Другие варианты" возвращает к ним без нового вопроса модели (HDK1 У4).
  const [options, setOptions] = useState<{ q: string; cards: KbCard[] } | null>(null);
  const [back, setBack] = useState(false);
  const credentials: RequestCredentials = zone === 'site' ? 'omit' : 'same-origin';
  const { request: botToken, setSlot: botSlot } = useBotToken(zone === 'site' ? botSiteKey : undefined, locale);

  // Пока запрос не выполнен, состояние выводится из него самого: короткий запрос ничего не ищет, новый ищется.
  const current: Run = run.q === q ? run : { q, results: q.length < KB_QUERY_MIN ? { state: 'idle' } : { state: 'loading' }, answer: { state: 'none' } };
  const remembered = options?.q === q ? options.cards : null;
  const showOthers = back && article !== undefined && remembered !== null;
  const { results } = current;
  const answer: AnswerState = showOthers ? { state: 'clarify', options: remembered } : current.answer;
  const ratingState: RatingState = answer.state === 'answered' && rating?.answerId === answer.answerId ? rating.state : 'idle';

  /** Отметка выбранной статьи в журнале поиска: запрос переживает переход на статью (keepalive). */
  const opened = useCallback((logId: string | null, card: KbCard) => {
    if (!logId) return;
    void fetch('/api/kb/search/click', { method: 'POST', headers: json, credentials: 'omit', keepalive: true, body: JSON.stringify({ logId, number: card.number }) }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (q.length < KB_QUERY_MIN) return;
    // Уход со страницы и новый запрос отменяют ход: запросы обрываются, опрос останавливается (находка U-I3).
    const controller = new AbortController();
    void searchFlow(
      { q, locale, zone, credentials, botToken: zone === 'site' && botSiteKey ? botToken : null, ...(site ? { site } : {}), ...(known ? { known } : {}), ...(article ? { article } : {}) },
      { fetch: window.fetch.bind(window), signal: controller.signal },
      (results, answer) => {
        if (answer.state === 'clarify') setOptions({ q, cards: answer.options });
        setRun({ q, results, answer });
      },
    );
    return () => controller.abort();
  }, [q, locale, zone, credentials, botSiteKey, botToken, site, known, article, attempt]);

  // После выбора варианта фокус на месте ответа: нажатая кнопка исчезла, фокус не уходит на страницу (HDK1 У4).
  useEffect(() => {
    if (article) document.getElementById('kb-answer-slot')?.focus();
  }, [article]);

  /** "Ответ помог?": одна оценка на ответ по токену опроса, ветка answer маршрута POST /api/kb/feedback. */
  const rate = async (helpful: boolean) => {
    if (answer.state !== 'answered') return;
    const { answerId, pollToken } = answer;
    setRating({ answerId, state: 'busy', helpful });
    let next: RatingState = 'failed';
    try {
      const response = await fetch('/api/kb/feedback', { method: 'POST', headers: json, credentials: 'omit', body: JSON.stringify({ kind: 'answer', answerId, pollToken, helpful }) });
      // Портал не сообщает об успехе, которого не было (голос 8.13; находка U-M5).
      next = response.ok ? 'done' : response.status === 429 ? 'limited' : 'failed';
    } catch {
      next = 'failed';
    }
    setRating({ answerId, state: next, helpful });
  };

  return (
    <SearchResultsView
      embedded={embedded}
      q={q}
      zone={zone}
      locale={locale}
      timeZone={timeZone}
      labels={labels}
      results={results}
      answer={answer}
      rating={ratingState}
      helped={ratingState === 'done' && rating?.helpful === true}
      onRate={(helpful) => void rate(helpful)}
      botSlot={zone === 'site' && botSiteKey ? <div ref={botSlot} data-testid="kb-bot-check" /> : undefined}
      onOpen={opened}
      onChoose={(card) => {
        setBack(false);
        setChosen({ q, card });
      }}
      chosen={article && chosen && !showOthers ? chosen.card : undefined}
      onOthers={remembered ? () => setBack(true) : undefined}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

/** "Ответ помог?": кнопки, пока оценка не принята; итог видим текстом, а объявляет его живая область страницы. */
function AnswerRating({ state, helped, labels, onRate }: { state: RatingState; helped: boolean; labels: SearchResultsLabels['rating']; onRate?: (helpful: boolean) => void }) {
  const thanks = useRef<HTMLParagraphElement>(null);
  // Нажатая кнопка исчезла: фокус переходит на итог, а не на начало страницы (план HDK3, Ж3; HDK2 У23).
  const asked = useRef(false);
  useEffect(() => {
    if (state === 'done' && asked.current) thanks.current?.focus();
  }, [state]);
  const rate = (helpful: boolean) => {
    if (state === 'busy') return;
    asked.current = true;
    onRate?.(helpful);
  };
  if (state === 'done')
    return (
      // "Помогло": один взмах Теза 24, без цикла и без движения при "меньше движения" (UX-B-03; план KB1, решение 4).
      <p ref={thanks} tabIndex={-1} className="inline-flex items-center gap-2 rounded-control text-sm font-medium focus-ring" data-testid="kb-answer-rated">
        {helped && <TezMark size={24} motion="once" />}
        {labels.thanks}
      </p>
    );
  return (
    <div className="flex flex-col gap-2" data-testid="kb-answer-rating">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{labels.question}</p>
        <Button variant="secondary" aria-busy={state === 'busy'} aria-disabled={state === 'busy' || undefined} onClick={() => rate(true)}>
          <ThumbsUp className="size-4" aria-hidden="true" />
          {labels.yes}
        </Button>
        <Button variant="secondary" aria-busy={state === 'busy'} aria-disabled={state === 'busy' || undefined} onClick={() => rate(false)}>
          <ThumbsDown className="size-4" aria-hidden="true" />
          {labels.no}
        </Button>
      </div>
      {(state === 'failed' || state === 'limited') && (
        <p className="text-sm text-destructive-on-bg" data-testid="kb-answer-rating-error">
          {state === 'limited' ? labels.limited : labels.failed}
        </p>
      )}
    </div>
  );
}
