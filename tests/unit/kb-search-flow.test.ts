import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readSearchPayload } from '@/ui/kb/search-client';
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

// Решение 0470: маршрут поиска говорит, будет ли ответ AI вообще (kb.answer_enabled, AI-обработка организации). Если
// нет, место ответа сразу становится строкой "ответа нет" вместе со списком, без вопроса модели: карточка ожидания не
// сворачивается под уже показанным списком (сдвиг вёрстки 0,2-0,45 на странице поиска).
test('answers off: the articles come with "no answer" at once and the model is not asked', async () => {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return Response.json({ articles: [article], logId: null, mode: 'words', answer: false });
  }) as typeof fetch;
  const states: [FlowResults, FlowAnswer][] = [];
  await searchFlow(input, { fetch: impl, signal: new AbortController().signal }, (results, answer) => states.push([results, answer]));
  expect(states.map(([results, answer]) => `${results.state}/${answer.state}`)).toEqual(['done/missing']);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(/^GET \/api\/kb\/search\?/);
});

test('answers on or an older route without the flag: waiting first, as before', async () => {
  for (const flag of [true, undefined]) {
    const impl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).startsWith('/api/kb/search')) return Response.json({ articles: [article], logId: null, mode: 'words', ...(flag === undefined ? {} : { answer: flag }) });
      if (init?.method === 'POST') return Response.json({ status: 'no_answer', articles: [] });
      return Response.json({ status: 'pending' });
    }) as typeof fetch;
    const states: string[] = [];
    await searchFlow(input, { fetch: impl, signal: new AbortController().signal }, (results, answer) => states.push(`${results.state}/${answer.state}`));
    expect(states, String(flag)).toEqual(['done/waiting', 'done/missing']);
  }
});

// Решение 0470: выдачу открытой справки рисует сервер в первом ответе. Ход страницы получает её готовой (known) и не
// запрашивает поиск ещё раз: сразу вопрос модели или "ответа нет".
test('results drawn by the server: no second search request, the answer flow goes on from them', async () => {
  const calls: string[] = [];
  const impl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(url).split('?')[0]}`);
    if (init?.method === 'POST') return Response.json({ status: 'no_answer', articles: [] });
    return Response.json({ status: 'pending' });
  }) as typeof fetch;
  const on: string[] = [];
  await searchFlow({ ...input, known: readSearchPayload({ articles: [article], logId: null, answer: true })! }, { fetch: impl, signal: new AbortController().signal }, (r, a) => on.push(`${r.state}/${a.state}`));
  expect(on).toEqual(['done/waiting', 'done/missing']);
  expect(calls).toEqual(['POST /api/kb/answer']);

  calls.length = 0;
  const off: string[] = [];
  await searchFlow({ ...input, known: readSearchPayload({ articles: [article], logId: null, answer: false })! }, { fetch: impl, signal: new AbortController().signal }, (r, a) => off.push(`${r.state}/${a.state}`));
  expect(off).toEqual(['done/missing']);
  const none: string[] = [];
  await searchFlow({ ...input, known: readSearchPayload({ articles: [], logId: null, answer: false })! }, { fetch: impl, signal: new AbortController().signal }, (r, a) => none.push(`${r.state}/${a.state}`));
  expect(none).toEqual(['done/none']);
  expect(calls).toEqual([]);
});

// MR12 часть Б (решение 0510): уточнение приходит вариантами; выбор варианта задаёт тот же вопрос с номером статьи.
test('уточнение: варианты из ответа, выбранная статья уходит в вопросе номером', async () => {
  const other = { ...article, number: 13, slug: 'vozvrat', title: 'Возврат' };
  const fetcher = fakeFetch(() => ({ status: 'clarify', options: [other, article], articles: [article, other] }));
  const posts: unknown[] = [];
  const spy = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
    return fetcher.impl(url, init);
  }) as typeof fetch;
  const states: [FlowResults, FlowAnswer][] = [];
  const flow = searchFlow({ ...input, article: 13 }, { fetch: spy, signal: new AbortController().signal }, (results, answer) => states.push([results, answer]));
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await flow;
  const last = states.at(-1)?.[1];
  expect(last?.state).toBe('clarify');
  if (last?.state === 'clarify') expect(last.options.map((o) => o.number)).toEqual([13, 12]);
  expect(posts[0]).toMatchObject({ question: 'как закрыть смену', article: 13 });
  // Неполное уточнение (один вариант) недействительно: "ответа нет".
  const broken = fakeFetch(() => ({ status: 'clarify', options: [article], articles: [article] }));
  const after: [FlowResults, FlowAnswer][] = [];
  const second = searchFlow(input, { fetch: broken.impl, signal: new AbortController().signal }, (results, answer) => after.push([results, answer]));
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await second;
  expect(after.at(-1)?.[1].state).toBe('missing');
});

// HDK1 У2 (решение 0513): сбой и предел не выглядят как "ответа нет". Посетитель видит, что можно повторить.
test('HDK1 У2: предел, проверка "не робот", сбой сети и истёкший опрос дают свои состояния', async () => {
  const run = async (impl: typeof fetch, advance = POLL_MS) => {
    const states: string[] = [];
    const flow = searchFlow(input, { fetch: impl, signal: new AbortController().signal }, (r, a) => states.push(`${r.state}/${a.state}${'reason' in a ? `:${a.reason}` : ''}`));
    await vi.advanceTimersByTimeAsync(advance);
    await flow;
    return states;
  };
  const withAsk = (ask: () => Response | Promise<Response>, poll: () => Response = () => Response.json({ status: 'pending' })) =>
    (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).startsWith('/api/kb/search')) return Response.json({ articles: [article], logId: null, mode: 'words', answer: true });
      if (init?.method === 'POST') return ask();
      return poll();
    }) as typeof fetch;
  expect(await run(withAsk(() => Response.json({ status: 'limited', articles: [] })))).toEqual(['done/waiting', 'done/unavailable:limited']);
  expect(await run(withAsk(() => new Response(null, { status: 429 })))).toEqual(['done/waiting', 'done/unavailable:limited']);
  expect(await run(withAsk(() => Response.json({ status: 'bot_check', articles: [] })))).toEqual(['done/waiting', 'done/unavailable:bot_check']);
  expect(await run(withAsk(() => new Response(null, { status: 500 })))).toEqual(['done/waiting', 'done/unavailable:failed']);
  expect(await run(withAsk(() => Promise.reject(new TypeError('network'))))).toEqual(['done/waiting', 'done/unavailable:failed']);
  const pending = () => Response.json({ status: 'pending', answerId: '019ab8c0-0000-7000-8000-000000000001', pollToken: 'token' });
  // Предел расходов, наступивший в задаче, и сбой опроса.
  expect(await run(withAsk(pending, () => Response.json({ status: 'limited', articles: [] })))).toEqual(['done/waiting', 'done/unavailable:limited']);
  expect(await run(withAsk(pending, () => new Response(null, { status: 502 })))).toEqual(['done/waiting', 'done/unavailable:failed']);
  // Опрос истёк: ответ не пришёл за минуту.
  expect(await run(withAsk(pending), POLL_MS * 70)).toEqual(['done/waiting', 'done/unavailable:failed']);
  // Сервер сказал "ответа нет": по-прежнему missing.
  expect(await run(withAsk(() => Response.json({ status: 'no_answer', articles: [] })))).toEqual(['done/waiting', 'done/missing']);
});
