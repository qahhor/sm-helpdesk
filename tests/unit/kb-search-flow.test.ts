import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POLL_MS, searchFlow, type FlowAnswer, type FlowResults } from '@/ui/kb/search-flow';

// Ход страницы поиска справки (веха K4, поток Д; проход исправлений K3 и K4, находка U-I3): поиск, вопрос, опрос ответа.
// Страница отменяет ход при уходе со страницы и при новом запросе: после отмены ни запросов, ни смены состояния.

const article = { number: 12, slug: 'zakrytie-smeny', title: 'Закрытие смены', summary: '', locale: 'ru', type: 'faq', section: null, updatedOn: null };

type Call = { url: string; signal: AbortSignal | null | undefined };

function fakeFetch(answerStatus: () => unknown) {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, signal: init?.signal });
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (url.startsWith('/api/kb/search')) return Response.json({ articles: [article], logId: null, mode: 'words' });
    if (init?.method === 'POST') return Response.json({ status: 'pending', answerId: '019ab8c0-0000-7000-8000-000000000001', pollToken: 'token' });
    return Response.json(answerStatus());
  };
  return { calls, impl: impl as typeof fetch };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const input = { q: 'как закрыть смену', locale: 'ru' as const, zone: 'site' as const, credentials: 'omit' as const, botToken: null };

test('leaving the page stops polling: no request and no state change after the abort', async () => {
  const fetcher = fakeFetch(() => ({ status: 'pending' }));
  const controller = new AbortController();
  const states: [FlowResults, FlowAnswer][] = [];
  const done = searchFlow(input, { fetch: fetcher.impl, signal: controller.signal }, (results, answer) => states.push([results, answer]));
  await vi.advanceTimersByTimeAsync(POLL_MS * 2);
  const polls = fetcher.calls.filter((call) => call.url.startsWith('/api/kb/answer?')).length;
  expect(polls).toBeGreaterThanOrEqual(1);
  // Каждый запрос получает сигнал отмены.
  for (const call of fetcher.calls) expect(call.signal, call.url).toBe(controller.signal);
  const seen = states.length;
  controller.abort();
  await vi.advanceTimersByTimeAsync(POLL_MS * 10);
  await done;
  expect(fetcher.calls.filter((call) => call.url.startsWith('/api/kb/answer?'))).toHaveLength(polls);
  expect(states).toHaveLength(seen);
});

test('answer ready: results, waiting, then the answer; no answer: the articles stay and the state says so', async () => {
  const ready = fakeFetch(() => ({ status: 'answered', leadId: 'steps', blocks: [{ article: 12, block: { type: 'paragraph', attrs: { id: 'p1' }, content: [] } }], sources: [article] }));
  const states: [FlowResults, FlowAnswer][] = [];
  const flow = searchFlow(input, { fetch: ready.impl, signal: new AbortController().signal }, (results, answer) => states.push([results, answer]));
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await flow;
  expect(states.map(([results, answer]) => `${results.state}/${answer.state}`)).toEqual(['done/waiting', 'done/answered']);

  const none = fakeFetch(() => ({ status: 'no_answer', articles: [] }));
  const after: [FlowResults, FlowAnswer][] = [];
  const second = searchFlow(input, { fetch: none.impl, signal: new AbortController().signal }, (results, answer) => after.push([results, answer]));
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await second;
  expect(after.map(([results, answer]) => `${results.state}/${answer.state}`)).toEqual(['done/waiting', 'done/missing']);
});
