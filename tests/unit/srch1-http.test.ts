import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { runProfile } from '../../scripts/load/srch1-http.mjs';
import { linkWidgetTraces } from '../../scripts/load/srch1-traces.mjs';

const script = 'scripts/load/srch1-http.mjs';
const hubUrl = 'http://localhost:3100';
const marker = 'скрытая строка';

function fixture(orgs = 10, clients = 10, origin = hubUrl) {
  const organizations = Array.from({ length: orgs }, () => crypto.randomUUID());
  const users = organizations.flatMap(org => Array.from({ length: clients }, () => ({ org, sub: crypto.randomUUID() })));
  const tokens = users.map(user => {
    const payload = { ...user, iss: origin, aud: 'hub-embed', exp: Math.floor(Date.now() / 1000) + 900 };
    return 'test.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.test';
  });
  const data = {
    testOnly: true, hubUrl: origin, tokens, capturedAt: new Date().toISOString(),
    usedByUser: {}, usedByOrg: {}, queries: [{ text: marker, locale: 'ru' }],
  };
  return { users, organizations, data };
}

function cli(input?: unknown, ...args: string[]) {
  return spawnSync(process.execPath, [script, ...(input ? ['--file', '-'] : []), ...args], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', timeout: 3000,
  });
}

test('по умолчанию только расчёт плана, даже с токенами из stdin', () => {
  const { data } = fixture();
  for (const result of [cli(), cli(data)]) {
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      dryRun: true, profile: 'widget', count: 1000, users: 100, organizations: 10,
      perUser: { min: 10, max: 10 }, perOrg: { min: 100, max: 100 }, sent: 0,
    });
    expect(result.stdout + result.stderr).not.toContain(marker);
    expect(result.stdout + result.stderr).not.toContain(data.tokens[0]);
  }
});

test('CLI отклоняет небезопасные и некорректные настройки до отправки, без данных исключения', () => {
  const { data } = fixture();
  for (const input of [undefined, '{' + marker, { ...data, testOnly: false }]) {
    const result = cli(input, '--run');
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toContain(marker);
    expect(result.stderr).not.toContain(data.tokens[0]);
  }
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const success = () => Response.json({ items: [], limited: false });
const limited = () => Response.json({ items: [], limited: true });
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function measure(data: unknown, transport: typeof fetch, ...args: string[]) {
  vi.useFakeTimers();
  const pending = runProfile(['--run', ...args], transport, data);
  const finish = vi.runAllTimersAsync();
  const [result] = await Promise.all([pending, finish]);
  return result;
}

test('виджет, 1000 попыток, сбой и HTTP 200 с limited исключены из полезных и пустых', async () => {
  const { data } = fixture();
  const requests: Request[] = [];
  const result = await measure(data, async (url, init) => {
    const i = requests.push(new Request(url, init));
    if (i === 1) throw new Error(marker);
    if (i === 2) return limited();
    if (i <= 8) return success();
    return Response.json({ items: [{ number: 1, title: marker, slug: 'test', orgCount: null, exact: false }], limited: false });
  });
  expect(result).toMatchObject({
    profile: 'widget', count: 1000, sent: 1000, skipped: 0, useful: 998, usefulInWindow: 998,
    errors: 1, limited: 1, limited200: 1, empty: 6, timeouts: 0, ok: false,
  });
  const tokens = requests.map(request => request.headers.get('authorization'));
  expect(tokens.slice(0, 3)).toEqual([0, 10, 20].map(i => 'Bearer ' + data.tokens[i]));
  expect(new Set(tokens).size).toBe(100);
  expect(new Set(Map.groupBy(tokens, v => v).values().map(rows => rows.length))).toEqual(new Set([10]));
  const bodies = await Promise.all(requests.map(request => request.json()));
  expect(new Set(bodies.map(b => b.sessionId)).size).toBe(1000);
  expect(bodies[0]).toEqual({ text: marker, locale: 'ru', sessionId: expect.any(String) });
  expect(requests[0]).toMatchObject({ method: 'POST', url: hubUrl + '/api/suggest', redirect: 'error' });
  expect(requests[0]!.headers.has('cookie')).toBe(false);
  expect(JSON.stringify(result)).not.toContain(marker);
  expect(JSON.stringify(result)).not.toContain(data.tokens[0]);
  expect(JSON.stringify(result)).not.toContain(hubUrl);
});

test('виджет сверяет номера и порядок каждого ответа без записи содержимого', async () => {
  const { data } = fixture();
  const queries = [
    { text: marker, locale: 'ru', expectHits: true, expectNumbers: [12, 8] },
    { text: marker, locale: 'ru', expectHits: false, expectNumbers: [] },
  ];
  const answers = [[12, 8], [], [8, 12], [12], [12, 9], [], [12, 8, 9], []];
  const result = await measure({ ...data, queries }, async () => Response.json({
    limited: false, items: answers.shift()!.map(number => ({ number, title: marker })),
  }), '--rps', '8', '--seconds', '1');
  expect(result).toMatchObject({ sent: 8, useful: 8, numbersChecked: 8, empty: 3, mismatches: 4, ok: false });
  expect(JSON.stringify(result)).not.toContain(marker);
  expect(JSON.stringify(result)).not.toContain('expectNumbers');
});

test('при HTTP 200 чужая статья и повтор статьи не проходят сверку, limited не считается пустым ответом', async () => {
  const { data } = fixture(1, 1);
  const queries = [{ text: marker, locale: 'ru', expectNumbers: [12, 8] }];
  const answers = [[12, 9], [12, 12]];
  const result = await measure({ ...data, queries }, async () => answers.length ? Response.json({
    limited: false, items: answers.shift()!.map(number => ({ number, title: marker })),
  }) : limited(), '--rps', '3', '--seconds', '1');
  expect(result).toMatchObject({ ok: false, sent: 3, numbersChecked: 2, mismatches: 2, empty: 0, limited200: 1 });
});

test('заголовки пришли вовремя, но тело на границе не попадает в предыдущее окно', async () => {
  const { data } = fixture(1, 1);
  let finalSession = '';
  let sent = 0;
  const transport: typeof fetch = async (_, init) => {
    expect(Object.keys(init!.headers!).sort()).toEqual(['authorization', 'content-type', 'origin']);
    const last = ++sent % 20 === 0;
    if (last) finalSession = JSON.parse(String(init!.body)).sessionId;
    await wait(40);
    const response = success();
    const read = response.json.bind(response);
    response.json = async () => { await wait(last ? 960 : 5); return read(); };
    return response;
  };
  for (const details of ['0', '1']) {
    vi.stubEnv('PERF_SUGGEST_DETAILS', details);
    const result = await measure(data, transport, '--rps', '1');
    expect(result).toMatchObject({ ok: false, p95: 45, tail: 1, usefulInWindow: 19, windowRps: [1, 1, 0.8] });
    if (details === '0') expect(result).not.toHaveProperty('traces');
    else {
      const id = createHash('sha256').update(finalSession).digest('hex');
      expect(result).toMatchObject({ traces: expect.arrayContaining([{
        id, slot: 19, outcome: 'empty', dueMs: 19000, startedMs: 19000, finishedMs: 20000, headersMs: 40, bodyAndCheckMs: 960,
      }]) });
    }
    for (const secret of [marker, data.tokens[0]!, finalSession]) expect(JSON.stringify(result)).not.toContain(secret);
  }
});

test('сверка видит пропуски, повтор идентификатора и неполную запись, ограничение не требует поиска', () => {
  const row = { id: 'a', stages: { authorize: 1, rateLimits: 2, parallel: 3, hybridSearchTx: 4, noteSuggestOutcome: 5 } };
  const other = { id: 'b', stages: { authorize: 1, rateLimits: 2, text: marker } };
  const client = [{ id: 'a', outcome: 'empty' }, { id: 'b', outcome: 'limited' }];
  const join = (rows: object[], calls = client) => linkWidgetTraces(calls, rows.map(item => JSON.stringify(item)).join('\n'));
  const linked = join([other, row]);
  expect(linked).toMatchObject({ incomplete: 0, traces: [{ serverMs: row.stages }, { serverMs: { authorize: 1, rateLimits: 2 } }] });
  expect(JSON.stringify(linked)).not.toContain(marker);
  expect(join([row])).toMatchObject({ incomplete: 1 });
  expect(join([row, row, other])).toMatchObject({ incomplete: 1 });
  expect(join([row, other], [client[0]!, client[0]!])).toMatchObject({ incomplete: 2 });
  expect(join([row, other], [{ id: 'a', outcome: 'useful' }])).toMatchObject({ incomplete: 1 });
});

test('отсутствие известной проблемы проверяем только при явном ожидании', async () => {
  const { data } = fixture();
  const queries = [true, true, undefined].map(expectNoKnownProblem => ({ text: marker, locale: 'ru', expectNoKnownProblem }));
  let i = 0;
  const result = await measure({ ...data, queries }, async () => Response.json({
    limited: false, items: [], knownProblem: i++ ? { title: marker } : null,
  }), '--rps', '3', '--seconds', '1');
  expect(result).toMatchObject({ sent: 3, useful: 3, mismatches: 1, ok: false });
  expect(JSON.stringify(result)).not.toContain(marker);
});

test('некорректные ожидания номеров отклоняются до запроса', async () => {
  const { data } = fixture();
  const transport = vi.fn(async () => success());
  for (const expectNumbers of [null, [], [0], [-1], [1.5], ['2'], [1, 1], [1, 2, 3, 4]]) {
    const queries = [{ text: marker, locale: 'ru', expectHits: true, expectNumbers }];
    await expect(runProfile(['--run'], transport, { ...data, queries })).rejects.toThrow();
  }
  const queries = [{ text: marker, locale: 'ru', expectNumbers: [1] }];
  await expect(runProfile(['--run', '--profile', 'tickets'], transport, { ...data, queries })).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

test('20 организаций по 6 участников, 510 уже учтено из 600, ещё 50 помещается в окно', async () => {
  const { data, organizations } = fixture(20, 6);
  data.usedByOrg = Object.fromEntries(organizations.map(org => [org, 510]));
  const plan = await runProfile([], fetch, data);
  expect(plan).toMatchObject({ users: 120, organizations: 20, perOrg: { min: 50, max: 50 }, perUser: { min: 8, max: 9 } });
});

test('полная ступень виджета проверяет распределение по людям и организациям ещё до сети', async () => {
  await expect(runProfile([], fetch, fixture(5, 20).data)).rejects.toThrow();
  await expect(runProfile([], fetch, fixture(10, 9).data)).rejects.toThrow();
});

test('внешний контур требует совпадения адреса HTTPS staging с разрешённым адресом и издателем', async () => {
  const args = (origin: string) => ['--staging-origin', origin];
  const origin = 'https://staging.example.test';
  const data = fixture(10, 10, origin).data;
  await expect(runProfile([], fetch, data)).rejects.toThrow();
  await expect(runProfile(args(origin), fetch, data)).resolves.toMatchObject({ dryRun: true });
  await expect(runProfile(args(origin), fetch, { ...data, tokens: fixture().data.tokens })).rejects.toThrow();
  for (const url of ['http://staging.example.test', 'https://example.test', 'https://staging.example.test@localhost']) {
    await expect(runProfile(args(url), fetch, fixture(10, 10, url).data)).rejects.toThrow();
  }
});

test('нет частичного прогона при нехватке квоты, старом снимке, дубликате или неверном адресе', async () => {
  const { data, users, organizations } = fixture();
  const starts: number[] = [];
  for (const overrides of [
    { usedByUser: { [users[99]!.sub]: 21 } }, { usedByOrg: { [organizations[9]!]: 501 } },
    { usedByOrg: { [organizations[0]!]: -1 } }, { usedByUser: undefined },
    { capturedAt: new Date(Date.now() - 31_000).toISOString() },
    { tokens: [...data.tokens, data.tokens[0]] }, { hubUrl: 'https://example.com' },
    { hubUrl: 'https://staging.example.com' }, { hubUrl: 'http://localhost:3100/path' },
    { queries: [{ text: ' ', locale: 'ru' }] },
  ]) {
    await expect(runProfile(['--run'], async () => { starts.push(1); return success(); }, { ...data, ...overrides })).rejects.toThrow();
  }
  expect(starts).toHaveLength(0);
});

test('короткая ступень отделяет HTTP 429, 503, отказ внутри HTTP 200 и испорченный JSON', async () => {
  const responses = [
    new Response('', { status: 429 }), new Response('', { status: 503 }), new Response(marker),
    Response.json({ error: marker, items: [], limited: false }), Response.json({ items: [] }), success(),
  ];
  const result = await measure(fixture(2, 3).data, async () => responses.shift()!, '--rps', '3', '--seconds', '2');
  expect(result).toMatchObject({
    count: 6, sent: 6, users: 6, organizations: 2, useful: 1, errors: 4, httpErrors: 1, invalid: 3,
    limited: 1, limited200: 0, empty: 1, ok: false,
  });
});

test('по тайм-ауту отменяется чтение, пропуски при занятом генераторе остаются в знаменателе', async () => {
  const signals: AbortSignal[] = [];
  const result = await measure(fixture(1, 1).data, async (_, init) => {
    signals.push(init!.signal!);
    return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error(marker))));
  }, '--rps', '4', '--seconds', '1', '--timeout-ms', '600', '--max-in-flight', '1');
  expect(result).toMatchObject({
    count: 4, sent: 2, skipped: 2, useful: 0, errors: 2, timeouts: 2, peak: 1,
    completed: 1, tail: 1, drainMs: 350, ok: false,
  });
  expect(signals.map(s => s.aborted)).toEqual([true, true]);
});

test('рост остатка в последней части виден даже при быстром p95', async () => {
  let sent = 0;
  const result = await measure(fixture().data, async () => {
    await wait(++sent > 490 ? 400 : 1);
    return success();
  }, '--rps', '25');
  expect(result).toMatchObject({
    // Первый медленный ответ приходит ровно на 20-й секунде, уже за границей окна.
    count: 500, useful: 500, p95: 1, tail: 10, usefulInWindow: 490, drainMs: 360,
    backlog: [0, 0, 0, 10], windowRps: [25, 25, 23], ok: false,
    boundaries: [{ pending: 0 }, { pending: 0 }, { pending: 0 }, {
      second: 20, planned: 500, started: 500, completed: 490, useful: 490, pending: 10, notStarted: 0,
      oldest: { dueMs: 19600, startedMs: 19600, finishedMs: 20000, afterMs: 0 },
    }],
  });
});

test('постоянный остаток не теряется и не ухудшает установившийся темп', async () => {
  const result = await measure(fixture().data, async () => { await wait(45); return success(); });
  expect(result).toMatchObject({
    count: 1000, useful: 1000, p50: 45, p95: 45, p99: 45, tail: 2, usefulInWindow: 998,
    backlog: [2, 2, 2, 2], windowRps: [50, 50, 50], ok: true,
  });
});

test('проверка квоты отдельно допускает единственный отказ виджета с HTTP 200', async () => {
  let calls = 0;
  const probe = await measure(fixture(1, 1).data, async () => ++calls === 31 ? limited() : success(), '--quota-probe');
  expect(probe).toMatchObject({ quotaProbe: true, count: 31, useful: 30, limited: 1, limited200: 1, ok: true });
  expect(await measure(fixture(1, 1).data, async () => success(), '--quota-probe')).toMatchObject({ useful: 31, ok: false });
  await expect(runProfile(['--run', '--quota-probe'], async () => success(), fixture().data)).rejects.toThrow();
});

test('проба пользовательского лимита требует запаса организации и на контрольный запрос', async () => {
  const { data, organizations } = fixture(1, 1);
  data.usedByOrg = { [organizations[0]!]: 570 };
  await expect(runProfile(['--quota-probe'], fetch, data)).rejects.toThrow();
  data.usedByOrg = { [organizations[0]!]: 569 };
  await expect(runProfile(['--quota-probe'], fetch, data)).resolves.toMatchObject({ count: 31, sent: 0 });
});

test('раннее ограничение не подтверждает пробу, контрольный запрос пропускается', async () => {
  let calls = 0;
  const probe = await measure(fixture(1, 1).data, async () => ++calls === 1 ? limited() : success(), '--quota-probe');
  expect(probe).toMatchObject({ sent: 30, useful: 29, limited200: 1, skipped: 1, ok: false });
  expect(calls).toBe(30);
});

test('контрольная попытка ждёт всех 30 ответов, включая задержанный после конца окна', async () => {
  let calls = 0;
  let confirmed = 0;
  const probe = await measure(fixture(1, 1).data, async () => {
    const i = ++calls;
    if (i === 31) return confirmed === 30 ? limited() : success();
    if (i === 30) await wait(650);
    confirmed++;
    return success();
  }, '--quota-probe');
  expect(probe).toMatchObject({ sent: 31, useful: 30, limited200: 1, tail: 2, ok: true });
});

test.each([
  { limited: true },
  { limited: true, items: [{ number: 1, title: marker }] },
  { limited: 'false', searchLimited: true, items: [] },
])('повреждённый ответ с limited не подтверждает срабатывание штатного лимита, случай %#', async body => {
  let calls = 0;
  const probe = await measure(fixture(1, 1).data, async () => ++calls === 31 ? Response.json(body) : success(), '--quota-probe');
  expect(probe).toMatchObject({ sent: 31, useful: 30, invalid: 1, limited200: 0, ok: false });
});

test('пустая выдача остаётся полезным ответом, но не подтверждает наличие контрольной записи', async () => {
  const { data } = fixture(1, 1);
  const result = await measure({ ...data, queries: [{ text: marker, locale: 'ru', expectHits: true }] },
    async () => success(), '--rps', '1', '--seconds', '1');
  expect(result).toMatchObject({ useful: 1, empty: 1, mismatches: 1, ok: false });
});

test.each([
  ['верная выдача', true, false, 0],
  ['одни пустые ответы', false, false, 2],
  ['лишние ответы', true, true, 2],
  ['перепутаны запросы', false, true, 4],
] as const)('виджет сверяет каждое ожидание по запросу: %s', async (_, positive, negative, mismatches) => {
  const { data } = fixture(1, 1);
  const queries = [{ text: marker, locale: 'ru', expectHits: true }, { text: 'другое слово', locale: 'ru', expectHits: false }];
  const result = await measure({ ...data, queries }, async (_, init) => {
    const hit = JSON.parse(String(init?.body)).text === marker ? positive : negative;
    return Response.json({ limited: false, items: hit ? [{ number: 12, title: marker }] : [] });
  }, '--rps', '4', '--seconds', '1');
  expect(result).toMatchObject({ useful: 4, mismatches, ok: mismatches === 0 });
});

const cookie = 'session=test-session';
function sessionData(profile: string) {
  return {
    testOnly: true, profile, hubUrl, capturedAt: new Date().toISOString(), usedByUser: {},
    sessions: [{ user: crypto.randomUUID(), cookie }], queries: [{ text: 'три слова теста', locale: 'ru' }],
  };
}

test.each(['kb-widget', 'kb-portal'])('справка %s, только свой канал доступа, без подмены словесного поиска гибридным', async profile => {
  const data = profile === 'kb-widget' ? fixture(1, 1).data : sessionData(profile);
  const requests: Request[] = [];
  const result = await measure({ ...data, expectMode: 'words' }, async (url, init) => {
    const i = requests.push(new Request(url, init));
    return Response.json({ articles: [], mode: i === 1 ? 'words' : 'hybrid', logId: null, answer: false });
  }, '--profile', profile, '--rps', '2', '--seconds', '1');
  expect(result).toMatchObject({ useful: 2, words: 1, hybrid: 1, empty: 2, mismatches: 1, ok: false });
  const request = requests[0]!;
  const url = new URL(request.url);
  expect(request.method).toBe('GET');
  expect(url.pathname).toBe('/api/kb/search');
  expect(url.searchParams.get('zone')).toBe(profile === 'kb-widget' ? 'widget' : 'portal');
  expect(url.searchParams.get('q')).toBe(data.queries[0]!.text);
  expect(request.headers.get('cookie')).toBe(profile === 'kb-portal' ? cookie : null);
  expect(request.headers.has('authorization')).toBe(profile === 'kb-widget');
  expect(JSON.stringify(result)).not.toContain(cookie);
  expect(JSON.stringify(result)).not.toContain(data.queries[0]!.text);
});

test('поиск обращений виджета учитывает часовой предел 300, searchBasic виден отдельно', async () => {
  const { data, organizations } = fixture(1, 1);
  const args = ['--profile', 'tickets', '--rps', '2', '--seconds', '1'];
  data.usedByOrg = { [organizations[0]!]: 299 };
  await expect(runProfile(args, fetch, data)).rejects.toThrow();
  data.usedByOrg = { [organizations[0]!]: 298 };
  const requests: Request[] = [];
  const result = await measure({ ...data, expectBasic: true }, async (url, init) => {
    requests.push(new Request(url, init));
    return Response.json({ items: [], nextCursor: null, searchBasic: true });
  }, ...args);
  const request = requests[0]!;
  expect(new URL(request.url).pathname).toBe('/api/embed/tickets');
  expect(new URL(request.url).searchParams.get('q')).toBe(marker);
  expect(request.method).toBe('GET');
  expect(request.headers.has('authorization')).toBe(true);
  expect(result).toMatchObject({ useful: 2, basic: 2, ok: true });
});

test('похожие идеи, 40 вызовов по восемь, отклонённая идея не считается полезным ответом', async () => {
  const data = sessionData('ideas');
  data.sessions.push({ user: crypto.randomUUID(), cookie: 'session=second' });
  const args = ['--profile', 'ideas', '--parallel', '8'];
  const requests: Request[] = [];
  const result = await measure(data, async (url, init) => {
    const i = requests.push(new Request(url, init));
    await wait(10);
    const row = { number: 1, title: marker, voteCount: 3, voted: false, isMachine: false, status: i === 1 ? 'declined' : 'open' };
    return Response.json({ items: [row] });
  }, ...args);
  const request = requests[0]!;
  expect(new URL(request.url).pathname).toBe('/api/ideas/similar');
  expect(new URL(request.url).searchParams.get('text')).toBe(data.queries[0]!.text);
  expect(request.method).toBe('GET');
  expect(request.headers.get('cookie')).toBe(cookie);
  expect(request.headers.has('authorization')).toBe(false);
  expect(result).toMatchObject({ parallel: 8, count: 40, peak: 8, p95: 10, errors: 1, useful: 39, ok: false });
  expect(result).not.toHaveProperty('windowRps');
  await expect(runProfile(args, fetch, { ...data, queries: [{ text: marker, locale: 'ru' }] })).rejects.toThrow();
});

test('палитра различает сбой группы и пропуск разрешённой группы, остальные видны в агрегатах', async () => {
  const data = { ...sessionData('palette'), groups: ['tickets', 'organizations'], expectUnavailable: 'tickets' };
  const requests: Request[] = [];
  const result = await measure(data, async (url, init) => {
    const i = requests.push(new Request(url, init));
    const groups = [{ kind: 'tickets', items: [], unavailable: true },
      { kind: 'organizations', items: [{ href: '/example', label: marker, rank: 1 }], partial: true }];
    return Response.json({ groups: i === 1 ? groups : groups.slice(1) });
  }, '--profile', 'palette', '--rps', '2', '--seconds', '1');
  const request = requests[0]!;
  expect(request.url).toBe(hubUrl + '/api/agent/palette');
  expect(request.method).toBe('POST');
  expect(request.headers.get('cookie')).toBe(cookie);
  expect(request.headers.get('origin')).toBe(hubUrl);
  expect(request.headers.has('authorization')).toBe(false);
  expect(await request.json()).toEqual({ q: data.queries[0]!.text, locale: 'ru' });
  expect(result).toMatchObject({
    groups: { tickets: { unavailable: 1, missing: 1 }, organizations: { nonEmpty: 2, partial: 2 } },
    mismatches: 1, ok: false,
  });
  expect(JSON.stringify(result)).not.toContain(marker);
});

test('профили не принимают чужой способ входа, ошибочные окна или повторную сессию', async () => {
  const data = sessionData('palette');
  const args = ['--profile', 'palette', '--parallel', '1'];
  const palette = { ...data, groups: ['tickets'] };
  const result = await measure(palette, async () => Response.json({ groups: [{ kind: 'tickets', items: [] }] }), ...args);
  expect(result).toMatchObject({ peak: 1, useful: 40, empty: 40 });
  await expect(runProfile(args, fetch, { ...palette, tokens: ['x'] })).rejects.toThrow();
  await expect(runProfile(args, fetch, { ...palette, sessions: [...data.sessions, { user: crypto.randomUUID(), cookie }] })).rejects.toThrow();
  await expect(runProfile([...args, '--rps', '10'], fetch, palette)).rejects.toThrow();
  await expect(runProfile(['--profile', 'portal'], fetch, fixture().data)).rejects.toThrow();
  await expect(runProfile(['--profile', 'widget'], fetch, { ...fixture().data, sessions: data.sessions })).rejects.toThrow();
});
