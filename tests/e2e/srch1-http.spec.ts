import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { linkWidgetTraces } from '../../scripts/load/srch1-traces.mjs';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { checkSuggestions, shownControl, suggestionUsage, withSolutions } from './helpers/srch1-http';
import { srch1Journal } from './helpers/srch1-journal';
import { acceptAndEnroll, createStaffInvitation } from './helpers/staff';
import { contextTokenUrl, HUB, useMockContextKeys, widgetPersona } from './helpers/widget';

const recordProfile = srch1Journal('http');
const traceFile = 'test-results/srch1-http.jsonl';

// Проверяем проводку генератора до настоящего HTTP-обработчика в тестовом портале.
// Все организации новые. Токены живут в памяти и попадают в дочерний процесс только через stdin.
async function issue(request: APIRequestContext, company: string): Promise<string> {
  const result = await request.post(contextTokenUrl({
    ...widgetPersona(), company_id: company, company_name: 'Организация проверки подсказок',
  }));
  expect(result.ok()).toBe(true);
  const { token } = await result.json();
  const session = await request.post('/api/embed/session', { headers: { origin: HUB }, data: { contextToken: token } });
  expect(session.status()).toBe(200);
  const { embedToken } = await session.json();
  if (typeof embedToken !== 'string' || !embedToken) throw new Error('Не удалось открыть тестовую сессию');
  return embedToken;
}

function runProfile(data: object, args: string[], secrets: string[], expectedStatus: 0 | 1 | 'measure' = 0) {
  const input = { testOnly: true, hubUrl: HUB, capturedAt: new Date().toISOString(), usedByUser: {}, usedByOrg: {}, ...data };
  const before = statSync(traceFile, { throwIfNoEntry: false })?.size;
  const result = spawnSync(process.execPath, ['scripts/load/srch1-http.mjs', '--file', '-', '--run', ...args], {
    input: JSON.stringify(input), encoding: 'utf8', timeout: 30_000, windowsHide: true,
  });
  expect(secrets.some(value => result.stdout?.includes(value) || result.stderr?.includes(value))).toBe(false);
  const report = result.stdout ? JSON.parse(result.stdout) as Record<string, unknown> : {};
  const detailed = process.env.PERF_SUGGEST_DETAILS === '1';
  if (detailed && report.profile === 'widget' && Array.isArray(report.traces)) {
    const linked = linkWidgetTraces(report.traces, existsSync(traceFile) ? readFileSync(traceFile, 'utf8') : '');
    report.traces = linked.traces;
    report.incomplete = linked.incomplete;
  }
  recordProfile(report, result.status, expectedStatus);
  expect([0, 1]).toContain(result.status);
  if (report.profile === 'widget') {
    if (detailed) {
      expect.soft(report.incomplete).toBe(0);
      expect.soft(report.traces).toHaveLength(Number(report.sent));
    } else {
      expect(report).not.toHaveProperty('traces');
      expect(statSync(traceFile, { throwIfNoEntry: false })?.size).toBe(before);
    }
  }
  if (expectedStatus !== 'measure') expect(result.status, JSON.stringify(report)).toBe(expectedStatus);
  else expect(result.status).toBe(report.ok ? 0 : 1);
  return report;
}

function run(tokens: string[], args: string[], emptyQuery = false) {
  const queries = emptyQuery ? [{ text: 'srch' + randomUUID().replaceAll('-', ''), locale: 'ru', expectHits: false }] : undefined;
  return runProfile({ tokens, queries }, args, tokens);
}

test('SRCH1. HTTP через сессии клиента и сотрудника, база знаний, идеи и палитра', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'проверка контракта без зависимости от ширины экрана');
  test.setTimeout(120_000);
  for (const profile of ['kb-portal', 'ideas', 'palette']) {
    const staff = profile === 'palette';
    // У каждого профиля своя квота. Единственный расход до запуска генератора даёт контроль палитры.
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      if (staff) {
        const email = randomUUID() + '@smartup.example';
        const token = createStaffInvitation({ email, name: 'Оператор поиска', role: 'agent_l1' });
        await withOwnAddress(page);
        await acceptAndEnroll(page, { email, token, password: randomUUID() });
      } else {
        const sub = uniqueSub();
        await signInAsCustom(page, { sub, name: 'Клиент поиска', company_id: sub, company_name: 'Проверка поиска ' + sub });
      }
      const cookies = await context.cookies(HUB);
      const secrets = cookies.filter(row => row.name.endsWith('session_token')).map(row => row.value);
      expect(secrets.length).toBe(1);
      const [session] = await dbRows<{ userId: string }>(
        'select "userId" from auth.session where token = $1 and "expiresAt" > now()',
        [decodeURIComponent(secrets[0]!).split('.')[0]],
      );
      if (!session) throw new Error('Для проверки нужна действующая сессия в тестовой БД');
      const user = session.userId;
      const queries = [{ text: 'поиск по складу', locale: 'ru' }];
      let groups: string[] | undefined;
      if (staff) {
        const control = await context.request.post('/api/agent/palette', {
          headers: { origin: HUB }, data: { q: queries[0]!.text, locale: 'ru' },
        });
        expect(control.status()).toBe(200);
        groups = (await control.json()).groups.map((group: { kind: string }) => group.kind);
        expect(groups).toEqual(expect.arrayContaining(['tickets', 'articles', 'organizations']));
      }
      const cookie = cookies.map(row => row.name + '=' + row.value).join('; ');
      const data = { profile, sessions: [{ user, cookie }], groups, queries, usedByUser: { [user]: staff ? 1 : 0 } };
      expect(runProfile(data, ['--profile', profile, '--rps', '1', '--seconds', '1'], secrets), profile).toMatchObject({
        ok: true, sent: 1, useful: 1, users: 1, limited: 0, errors: 0, mismatches: 0,
      });
    } finally {
      await context.close();
    }
  }
});

test('SRCH1: решения виджета, порядок и пустая выдача HTTP', async ({ request }, info) => {
  test.skip(info.project.name !== 'desktop', 'один локальный запуск');
  test.setTimeout(240_000);
  await useMockContextKeys();
  const load = process.env.SRCH1_HTTP_LOAD === '1';
  const tokens: string[] = [];
  for (let org = 0; org < (load ? 10 : 2); org++) {
    const company = randomUUID();
    for (let user = 0; user < (load ? 10 : 1); user++) tokens.push(await issue(request, company));
  }
  await withSolutions(tokens, async (articles, queries) => {
    for (const query of queries) {
      await checkSuggestions(tokens[0]!, query, query.expectHits ? articles : []);
    }
    // Заведомо неверное ожидание. Генератор должен отвергнуть именно пустую выдачу при исправном HTTP.
    const wrong = [{ ...queries[1], expectHits: true }];
    const control = await suggestionUsage(tokens);
    expect(Object.values(control.usedByUser).reduce((sum, n) => sum + n, 0)).toBe(2);
    expect(Object.values(control.usedByOrg).reduce((sum, n) => sum + n, 0)).toBe(2);
    const negative = { tokens, queries: wrong, ...control };
    expect(runProfile(negative, ['--rps', '2', '--seconds', '1'], tokens, 1)).toMatchObject({
      ok: false, sent: 2, useful: 2, empty: 2, mismatches: 2, limited: 0, errors: 0,
    });
    const seconds = load ? 20 : 2;
    const organizations = load ? 10 : 2;
    const checkShown = shownControl(tokens, articles, organizations);
    // Генератор чередует организации. На каждом следующем круге меняем ожидание для каждой из них.
    const ordered = articles.map(article => article.number);
    const mixed = Array.from({ length: 2 * organizations }, (_, i) => {
      const query = queries[(i + Math.floor(i / organizations)) % 2]!;
      return { ...query, expectNumbers: query.expectHits ? ordered : [], expectNoKnownProblem: true };
    });
    for (const rps of load ? [10, 25, 50] : [5]) {
      const usage = await suggestionUsage(tokens);
      const count = rps * seconds;
      const result = runProfile({ tokens, queries: mixed, ...usage }, ['--rps', String(rps), '--seconds', String(seconds)], tokens, 'measure');
      // При расхождении состава следующую ступень не запускаем.
      expect(result.mismatches).toBe(0);
      expect(Number(result.completed) + Number(result.tail)).toBe(result.sent);
      expect(result.usefulInWindow).toBe(result.completed);
      expect.soft(result).toMatchObject({
        ok: true, count, sent: count, useful: count, numbersChecked: count, empty: count / 2, mismatches: 0, limited: 0, errors: 0,
        users: tokens.length, organizations,
        perUser: { min: count / tokens.length, max: count / tokens.length },
        perOrg: { min: count / organizations, max: count / organizations },
      });
      // Часовое окно организации заведомо длиннее всего теста, минутное пользователя может смениться.
      const after = await suggestionUsage(tokens);
      const deltas = Object.entries(usage.usedByOrg).map(([id, n]) => after.usedByOrg[id]! - n);
      expect.soft(deltas).toEqual(Array(organizations).fill(count / organizations));
      await checkShown(count, mixed);
    }
  });
});

test('SRCH1: HTTP-профиль различает пустые ответы и ограничение с кодом 200', async ({ request }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна проверка HTTP без зависимости от ширины экрана');
  test.setTimeout(80_000);
  await useMockContextKeys();
  for (const profile of ['tickets', 'kb-widget']) {
    const fresh = [await issue(request, randomUUID()), await issue(request, randomUUID())];
    expect(run(fresh, ['--profile', profile, '--parallel', '8'], true)).toMatchObject({
      ok: true, sent: 40, useful: 40, empty: 40, limited: 0, errors: 0, mismatches: 0,
    });
  }
  const probe = await issue(request, randomUUID());
  expect(run([probe], ['--quota-probe'])).toMatchObject({
    ok: true, quotaProbe: true, count: 31, sent: 31, useful: 30, limited: 1, limited200: 1, errors: 0,
  });
  await test.step('Два одновременных ответа для одной формы учитывают показ один раз, внутренняя статья не видна', async () => {
    const client = await issue(request, randomUUID());
    const session = randomUUID();
    await withSolutions([client], async (articles, [hit]) => {
      await Promise.all([checkSuggestions(client, hit, articles, session), checkSuggestions(client, hit, articles, session)]);
      const counts = await dbRows('select shown_count from hdk_articles where article_id = any($1::uuid[])',
        [articles.map(article => article.articleId)]);
      expect(counts).toEqual(articles.map(() => ({ shown_count: 1 })));
    }, { internalMatch: true });
  });
});
