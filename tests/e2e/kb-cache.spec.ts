import { type APIRequestContext, type APIResponse, expect, request, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { CSP_HANDLERS, CSP_PAGES, type CspWho } from './helpers/csp-pages';
import { type KbArticle, kbArticle, type KbSection, kbSection, runMark } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';
import { HUB } from './helpers/widget';

// Заголовки кеша (веха K3, задача Г4; ТЗ 18.10 "Кеш", K-T4; решения 12 плана K3 и 0233). Локальная часть проверки
// кеша Cloudflare: в кеш может попасть только открытая справка /{язык}/kb (кроме поиска), и только ответ, одинаковый для
// всех и без кук. Всё остальное отвечает no-store, и заголовка для Cloudflare у него нет. Перечень адресов берётся из
// tests/e2e/helpers/csp-pages.ts: его полноту по каталогу приложения сверяет pnpm check, поэтому новый маршрут без
// строки там роняет проверку правил, а со строкой попадает в этот тест. Снаружи то же проверяет scripts/checks/cdn-probe.mjs.

const STATE: Record<CspWho, string | undefined> = { guest: undefined, client: CLIENT_STATE, admin: storageStateOf('admin') };
const EDGE = 'cloudflare-cdn-cache-control';
const NO_ID = '00000000-0000-7000-8000-000000000000';
/** Канонические страницы открытой справки и релизов. У файлов статьи заголовок no-store. */
const PUBLIC_HELP = /^\/(?:ru|uz|en)\/(?:kb(?:\/(?!search(?:\/|$)).*)?|releases(?:\/(?:feed\.xml|[0-9]{1,2}\.[0-9]{1,3}(?:\.[0-9]{1,4})?))?)$/;

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'заголовки проверяются один раз, на ширине ноутбука');
});

let article: KbArticle;
let section: KbSection;
let sectionName: string;
let contexts: Record<CspWho, APIRequestContext>;

test.beforeAll(async ({}, info) => {
  if (info.project.name !== 'desktop') return;
  const mark = runMark();
  sectionName = `Кеш ${mark}`;
  section = await kbSection('help', { ru: sectionName });
  article = await kbArticle({ title: `Кеш справки ${mark}`, section });
  const make = (who: CspWho) => request.newContext({ baseURL: HUB, storageState: STATE[who] });
  contexts = { guest: await make('guest'), client: await make('client'), admin: await make('admin') };
});
test.afterAll(async () => {
  for (const context of Object.values(contexts ?? {})) await context.dispose();
});

/** Адрес строки перечня: значения подставляются несуществующими, кроме статьи и раздела открытой справки этого теста. */
const fill = (path: string): string =>
  path.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (name === 'publicRef') return article.ref;
    if (name === 'publicSectionRef') return section.ref;
    if (name === 'org' || name === 'module' || name === 'macro' || name === 'rule' || name === 'webhook' || name === 'reusableBlock') return NO_ID;
    if (name === 'clientTicket' || name === 'ticket') return 'SUP-999999999';
    return '999999999';
  });

const setCookies = (response: APIResponse) =>
  response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value);

const ROUTES = [...CSP_PAGES, ...CSP_HANDLERS].map((row) => ({ route: row.route, path: row.path, who: row.who }));

test('every route outside the public zone answers no-store', async () => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
  test.setTimeout(90_000);
  const outside = ROUTES.filter((row) => !PUBLIC_HELP.test(row.path.split('?')[0]!));
  expect(outside.length).toBeGreaterThan(100);
  const problems: string[] = [];
  for (const row of outside) {
    const path = fill(row.path);
    const response = await contexts[row.who].get(path, { maxRedirects: 0 });
    const cache = response.headers()['cache-control'] ?? '';
    if (!/\bno-store\b/.test(cache)) problems.push(`${row.route} ${path} ${response.status()}: Cache-Control "${cache}"`);
    // Вне справки граница не кеширует: заголовок либо отсутствует, либо явно запрещает кеш (карты сайта, robots.txt
    // отдают no-store, решение 0256; приёмка KA). llms.txt и llms-full.txt лежат на краю 5 минут, как страницы справки
    // (план IMP2, решение 9): в них только открытые статьи.
    const edge = response.headers()[EDGE];
    // llms.txt отдельной справки (решение 0347) так же; адреса справки нет: 404 без кеша.
    const llms = /^\/(?:llms(?:-full)?|sites\/[a-z0-9-]+\/llms)\.txt$/.test(path) && response.status() === 200;
    if (edge !== undefined && !(llms ? /^max-age=300$/ : /^no-store$/).test(edge.trim())) problems.push(`${row.route} ${path}: ${EDGE} "${edge}" вне открытой справки`);
  }
  expect(problems).toEqual([]);
});

test('public zone answers carry no set-cookie with and without a session', async () => {
  const inside = ROUTES.filter((row) => PUBLIC_HELP.test(row.path.split('?')[0]!));
  const paths = [...new Set([...inside.map((row) => fill(row.path)), `/ru/kb/a/${article.ref}/print`, '/ru/kb/feed.xml', '/uz/kb/feed.xml'])];
  expect(paths.length).toBeGreaterThanOrEqual(6);
  for (const path of paths)
    for (const who of ['guest', 'client', 'admin'] as const) {
      const response = await contexts[who].get(path, { maxRedirects: 0 });
      const label = `${path} (${who}) ${response.status()}`;
      expect(setCookies(response), label).toEqual([]);
      // Для Cloudflare срок 5 минут; браузер ответ не хранит. Файл статьи в кеш не кладётся: сброс по адресу страницы
      // его не снимает (решение 0239).
      // Копия статьи в Markdown (.md, веха K8) тоже не кладётся: сброс по адресу страницы её не снимает (приёмка KA).
      expect(response.headers()[EDGE], label).toBe(/\/kb\/a\/[^/]+(?:\/files\/|\.md$)/.test(path) ? 'no-store' : 'max-age=300');
      expect(response.headers()['cache-control'] ?? '', label).not.toMatch(/\bpublic\b|s-maxage/);
    }
});

test('edge cache only for public help pages without a query string, never for router data or article files', async () => {
  // Проход исправлений K3 и K4, находка B-I1 (решение 0239): сброс кеша идёт адресом страницы и печати. Ключ со строкой
  // запроса, запрос данных маршрутизатора и файл статьи сброс не снимает, поэтому в кеш они не кладутся.
  const page = `/ru/kb/a/${article.ref}`;
  const edge = async (path: string, headers: Record<string, string> = {}) => (await contexts.guest.get(path, { headers, maxRedirects: 0 })).headers()[EDGE];
  expect(await edge(page)).toBe('max-age=300');
  expect(await edge(`${page}/print`)).toBe('max-age=300');
  expect(await edge('/ru/kb/feed.xml')).toBe('max-age=300');
  expect(await edge('/ru/releases/feed.xml')).toBe('max-age=300');
  for (const [path, headers] of [
    [`${page}?utm_source=mail`, {}],
    [`${page}?_rsc=probe`, {}],
    [`${page}?_rsc=probe`, { rsc: '1' }],
    [page, { rsc: '1' }],
    [page, { 'next-router-prefetch': '1', rsc: '1' }],
    [`/ru/kb/s/${section.ref}?page=2`, {}],
    ['/ru/kb/feed.xml?x=1', {}],
    ['/uz/releases?from=rss', {}],
    ['/en/releases/4.12.1?_rsc=probe', { rsc: '1' }],
    ['/ru/releases/feed.xml?from=rss', {}],
    ['/ru/releases/feed.xml', { rsc: '1' }],
  ] as const)
    expect(await edge(path, headers), `${path} ${JSON.stringify(headers)}`).toBe('no-store');
});

test('feed is well-formed XML and lists the public article', async ({ page }) => {
  const response = await page.request.get('/ru/kb/feed.xml');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/rss+xml; charset=utf-8');
  const xml = await response.text();
  await page.goto('/ru/kb');
  // Разбор XML браузером: ошибка разбора даёт элемент parsererror.
  const parsed = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    return { error: doc.getElementsByTagName('parsererror').length, links: [...doc.querySelectorAll('item > link')].map((node) => node.textContent) };
  }, xml);
  expect(parsed.error).toBe(0);
  expect(parsed.links).toContain(`${HUB}/ru/kb/a/${article.ref}`);
  await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveAttribute('href', '/ru/kb/feed.xml');
});

test('data request of the router to a public address differs from the page request by its query', async ({ page }) => {
  // Cloudflare кеширует по адресу со строкой запроса и не смотрит на Vary: если бы запрос данных маршрутизатора шёл
  // тем же адресом, что страница, кеш мог бы отдать данные вместо страницы.
  const data: string[] = [];
  page.on('request', (req) => {
    if (req.headers()['rsc'] === '1' && new URL(req.url()).pathname === `/ru/kb/s/${section.ref}`) data.push(req.url());
  });
  await page.goto('/ru/kb');
  await page.getByTestId('reader-sections').getByRole('link', { name: new RegExp(sectionName) }).click();
  await expect(page).toHaveURL(`/ru/kb/s/${section.ref}`);
  expect(data.length).toBeGreaterThan(0);
  for (const url of data) {
    expect(new URL(url).search, url).toMatch(/[?&]_rsc=/);
    expect(url).not.toBe(`${HUB}/ru/kb/s/${section.ref}`);
  }
  // Страница по своему адресу после запроса данных остаётся страницей.
  const html = await page.request.get(`/ru/kb/s/${section.ref}`);
  expect(html.headers()['content-type']).toMatch(/^text\/html/);
});

test('not found and redirects of the public zone are not 200', async () => {
  for (const [path, status] of [
    ['/ru/kb/a/999999999', 404],
    [`/ru/kb/a/${article.number}`, 308],
    [`/ru/kb/a/${article.number}-staryy-adres`, 308],
    [`/ru/kb/a/${article.number}/print`, 308],
    ['/ru/kb/s/999999999', 404],
    ['/ru/kb/net-takoy-stranitsy', 404],
    [`/ru/kb/a/${article.ref}/files/${NO_ID}`, 404],
    ['/xx/kb/feed.xml', 404],
  ] as const) {
    const response = await contexts.guest.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(status);
  }
});

test('help api answers are personal and never cached, on GET and on POST', async () => {
  // Поиск, ответ AI (токен опроса), оценка и отметка выбора в журнале поиска (logId): ответ одного человека. Заголовок
  // ставит next.config.ts для всего /api; обработчик его не ослабляет ни на каком коде ответа.
  for (const path of ['/api/kb/search?q=probe&locale=ru&zone=site', '/api/kb/search?q=probe&locale=ru&zone=site&mode=suggest', '/api/kb/answer?zone=site', '/api/kb/feedback', '/api/kb/search/click'])
    for (const method of ['GET', 'POST'] as const) {
      const response = method === 'GET' ? await contexts.guest.get(path, { maxRedirects: 0 }) : await contexts.guest.post(path, { data: {}, maxRedirects: 0 });
      const label = `${method} ${path} ${response.status()}`;
      expect(response.headers()['cache-control'] ?? '', label).toMatch(/\bprivate\b.*\bno-store\b|\bno-store\b.*\bprivate\b/);
      expect(response.headers()[EDGE], label).toBeUndefined();
      expect(setCookies(response), label).toEqual([]);
    }
});
