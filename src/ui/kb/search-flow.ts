import type { Locale } from '@/i18n/locales';
import { type KbCard, type KbSearchPayload, type KbZone, readAnswerPayload, readAskPayload, readSearchPayload } from './search-client';
import type { AnswerCardData } from './AnswerCard';

// Ход страницы поиска справки (веха K4, поток Д, задача 13; решение 0238): GET /api/kb/search, при найденных статьях
// POST /api/kb/answer с тем же logId, затем опрос GET /api/kb/answer, пока ответ готовится. Вынесен из компонента,
// чтобы проверяться без браузера.

/** Ответ готовится фоновой задачей: страница спрашивает раз в секунду, но не дольше минуты. */
export const POLL_MS = 1000;
export const POLL_TRIES = 60;

export type FlowResults = { state: 'failed' } | { state: 'done'; articles: KbCard[]; logId: string | null };
/**
 * none: вопрос не задавался (статей нет); waiting: ответ готовится; missing: сервер ответил "ответа нет"; answered:
 * готов. unavailable: ответа не получилось подготовить (HDK1 У2, решение 0513): limited - предел частоты или расходов,
 * bot_check - проверка "не робот" не пройдена, failed - сбой сети или сервера, опрос истёк. Повтор возможен.
 */
export type FlowUnavailable = 'limited' | 'bot_check' | 'failed';
export type FlowAnswer =
  | { state: 'none' }
  | { state: 'waiting' }
  | { state: 'missing' }
  | { state: 'unavailable'; reason: FlowUnavailable }
  | { state: 'answered'; data: AnswerCardData; answerId: string; pollToken: string }
  /** "Возможно, вы о..." (решение 0510): выбор варианта задаёт тот же вопрос заново по одной статье (article). */
  | { state: 'clarify'; options: KbCard[] };

/**
 * site: отдельная справка (EXT1-4d, решение 0347): поиск и ответ только в ней. known: выдача, которую уже нарисовал
 * сервер (решение 0470); поиск тогда не запрашивается ещё раз.
 */
export type FlowInput = { q: string; locale: Locale; zone: KbZone; credentials: RequestCredentials; botToken: (() => Promise<string | null>) | null; site?: string; known?: KbSearchPayload; article?: number };
export type FlowEnv = { fetch: typeof fetch; signal: AbortSignal };

const json = { 'content-type': 'application/json' };

/** Пауза опроса, которую прерывает отмена хода. */
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Один ход для одного запроса. Отмена (env.signal: уход со страницы, новый запрос) прерывает запросы и паузу опроса;
 * после неё ход ничего не запрашивает и состояние не меняет (находка U-I3).
 */
export async function searchFlow(input: FlowInput, env: FlowEnv, report: (results: FlowResults, answer: FlowAnswer) => void): Promise<void> {
  const { q, locale, zone, credentials } = input;
  const site: Record<string, string> = input.site && zone === 'site' ? { site: input.site } : {};
  const emit = (results: FlowResults, answer: FlowAnswer) => {
    if (!env.signal.aborted) report(results, answer);
  };
  let done: FlowResults | null = null;
  try {
    let found = input.known ?? null;
    if (!found) {
      const response = await env.fetch(`/api/kb/search?${new URLSearchParams({ q, locale, zone, ...site })}`, { credentials, signal: env.signal });
      found = response.ok ? readSearchPayload(await response.json()) : null;
    }
    if (!found) return emit({ state: 'failed' }, { state: 'none' });
    done = { state: 'done', articles: found.articles, logId: found.logId };
    // Ничего не найдено: ответа быть не может, модель не спрашивается (KB-47).
    if (found.articles.length === 0) return emit(done, { state: 'none' });
    // Ответ AI выключен (настройка или организация без AI-обработки): строка "ответа нет" сразу вместе со списком, без
    // вопроса модели. Карточка ожидания не сворачивается под уже показанным списком (решение 0470, сдвиг вёрстки).
    if (!found.answer) return emit(done, { state: 'missing' });
    emit(done, { state: 'waiting' });
    const token = input.botToken ? await input.botToken() : null;
    if (env.signal.aborted) return;
    const asked = await env.fetch(`/api/kb/answer?zone=${zone}`, {
      method: 'POST',
      headers: json,
      credentials,
      signal: env.signal,
      body: JSON.stringify({ question: q, locale, ...(found.logId ? { logId: found.logId } : {}), ...(input.article ? { article: input.article } : {}), ...(token ? { botToken: token } : {}), ...site }),
    });
    if (asked.status === 429) return emit(done, { state: 'unavailable', reason: 'limited' });
    if (!asked.ok) return emit(done, { state: 'unavailable', reason: 'failed' });
    const ask = readAskPayload(await asked.json());
    if (ask?.status === 'limited' || ask?.status === 'bot_check') return emit(done, { state: 'unavailable', reason: ask.status });
    if (ask?.status !== 'pending') return emit(done, { state: 'missing' });
    for (let attempt = 0; attempt < POLL_TRIES; attempt += 1) {
      await sleep(POLL_MS, env.signal);
      if (env.signal.aborted) return;
      const polled = await env.fetch(`/api/kb/answer?${new URLSearchParams({ zone, answerId: ask.answerId, pollToken: ask.pollToken })}`, { credentials, signal: env.signal });
      if (!polled.ok) return emit(done, { state: 'unavailable', reason: polled.status === 429 ? 'limited' : 'failed' });
      const view = readAnswerPayload(await polled.json());
      if (view?.status === 'pending') continue;
      if (view?.status === 'limited') return emit(done, { state: 'unavailable', reason: 'limited' });
      if (view?.status === 'answered') return emit(done, { state: 'answered', data: view, answerId: ask.answerId, pollToken: ask.pollToken });
      if (view?.status === 'clarify') return emit(done, { state: 'clarify', options: view.options });
      return emit(done, { state: 'missing' });
    }
    // Ответ не пришёл за время опроса: это сбой, а не "ответа нет".
    emit(done, { state: 'unavailable', reason: 'failed' });
  } catch {
    emit(done ?? { state: 'failed' }, done ? { state: 'unavailable', reason: 'failed' } : { state: 'none' });
  }
}
