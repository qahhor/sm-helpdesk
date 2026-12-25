import { type APIRequestContext, type APIResponse, type Browser, expect, type Page, request, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { CSP_HANDLERS, CSP_PAGES, type CspPage, type CspWho } from './helpers/csp-pages';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { contextTokenUrl, HOST, HUB, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Политика содержимого на всех страницах (план подготовки M9, задача 2; ТЗ 14.4; ASVS 5.0 V3.4.3). Список страниц и
// обработчиков tests/e2e/helpers/csp-pages.ts сверяет с каталогом приложения pnpm check. Здесь для каждой строки:
// политика действует (заголовок Content-Security-Policy, режима отчётов нет), скрипты только с одноразовым кодом,
// встраивание запрещено везде, кроме страниц виджета с ключом сервера (план M6, задача 3). Затем браузер открывает
// страницы по одной и больше на каждую группу маршрутов в светлой и тёмной теме и ловит нарушения политики.

const NO_ID = '00000000-0000-7000-8000-000000000000';
/**
 * Страницы статей, чья политика пускает кадр видео YouTube без cookie и Vimeo (решение 0209): решение клиента, решение
 * на рабочем месте, предпросмотр и статья для чтения сотрудником (план HDK3, Б1). Остальным страницам frame-src сайтов видео не даётся.
 */
const VIDEO_PAGE_ROUTES = new Set(['[locale]/(portal)/help/a/[ref]', '[locale]/(public)/kb/a/[ref]', '[locale]/(agent)/agent/kb/read/a/[ref]', '[locale]/(agent)/agent/solutions/[number]', '[locale]/(agent)/agent/solutions/[number]/preview']);
const VIDEO_FRAME_SRC = 'frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com;';
const STATE: Record<CspWho, string | undefined> = { guest: undefined, client: CLIENT_STATE, admin: storageStateOf('admin') };

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'обход идёт один раз, на ширине ноутбука');
});

let values: Record<string, string> = {};
/** Значения, которых нет в базе: вместо них несуществующие, страница отвечает 404. */
const missing = new Set<string>();

const first = async (sql: string, params: unknown[] = []): Promise<string | undefined> => {
  const rows = await dbRows<{ v: string | number }>(sql, params);
  return rows[0] === undefined ? undefined : String(rows[0].v);
};

test.beforeAll(async ({ browser }, info) => {
  if (info.project.name !== 'desktop') return;
  const embedKey = await useMockContextKeys();
  const acme = await first(`select org_id as v from hdu_organizations where name = 'ACME Trade'`);
  // Обращение организации клиента обход создаёт сам, если его ещё нет. На свежей базе обход мог идти раньше тестов,
  // которые создают обращения, и тогда подставлялся несуществующий номер. Страница виджета /embed/tickets/[number]
  // номер не проверяет (видимость решает API по токену виджета, план M6, решение 13) и отвечает 200, а строка
  // обхода ждала 404; кроме того, страница обращения портала обходилась бы как "не найдено", а не с данными.
  const orgTicket = `select number as v from hdt_tickets where org_id = $1 and visibility = 'org' order by number desc`;
  if (acme && (await first(orgTicket, [acme])) === undefined) await createClientTicket(browser, 'Обход политики содержимого');
  const found = async (name: string, sql: string, fallback: string, params: unknown[] = []): Promise<string> => {
    const value = await first(sql, params);
    if (value === undefined) missing.add(name);
    return value ?? fallback;
  };
  const READER = `('solution', 'instruction', 'faq', 'release_note')`;
  const sectionOf = (audiences: string) =>
    `select s.number || '-' || t.slug as v from hdk_published p join hdk_sections s on s.section_id = p.section_id
       join hdk_section_translations t on t.section_id = s.section_id and t.locale = 'ru'
      where p.audience in (${audiences}) and p.type in ${READER} order by s.number desc`;
  values = {
    embedKey,
    org: acme ?? NO_ID,
    // Обращение организации клиента, которое видят все её участники.
    clientTicket: `SUP-${await found('clientTicket', orgTicket, '999999999', [acme])}`,
    ticket: `SUP-${await found('ticket', `select number as v from hdt_tickets order by number desc`, '999999999')}`,
    idea: await found('idea', `select number as v from hdi_ideas where status = 'open' and merged_into_id is null order by number desc`, '999999999'),
    problem: await found('problem', `select number as v from hdp_problems order by number desc`, '999999999'),
    // Черновики AI-сотрудника без версий (их ставит metrics.spec.ts для сводки) страницы решения не имеют: 404.
    solution: await found('solution', `select number as v from hdk_articles where not is_agent_draft order by number desc`, '999999999'),
    // Адрес решения с slug: без него страница перенаправляет на полный адрес.
    helpRef: await found('helpRef', `select article_number || '-' || slug as v from hdk_published where audience = 'clients' and locale = 'ru' order by article_number desc`, '999999999'),
    // Открытая справка и справка кабинета (веха K3): статья вида для чтения с публичной копией и разделы, в которых есть
    // статья, видимая читателю (раздел без неё отвечает 404, решение 0231).
    publicRef: await found('publicRef', `select article_number || '-' || slug as v from hdk_published where audience = 'public' and locale = 'ru' and type in ${READER} order by article_number desc`, '999999999'),
    publicSectionRef: await found('publicSectionRef', sectionOf(`'public'`), '999999999'),
    helpSectionRef: await found('helpSectionRef', sectionOf(`'public', 'clients'`), '999999999'),
    macro: await found('macro', `select macro_id as v from hdw_macros order by created_on desc`, NO_ID),
    module: await found('module', `select module_id as v from hdr_product_modules order by created_on desc`, NO_ID),
    template: await found('template', `select template_id as v from hdr_reply_templates order by created_on desc`, NO_ID),
    rule: await found('rule', `select rule_id as v from hdw_rules order by created_on desc`, NO_ID),
    webhook: await found('webhook', `select endpoint_id as v from hdw_webhook_endpoints order by created_on desc`, NO_ID),
    // Повторно используемый блок (веха K1, задача 6): последний созданный, иначе "не найдено".
    reusableBlock: await found('reusableBlock', `select block_id as v from hdk_reusable_blocks order by created_on desc`, NO_ID),
    // Порядок статей раздела (KB-33): последний раздел "Внутреннего", иначе "не найдено".
    internalSection: await found('internalSection', `select s.number as v from hdk_sections s join hdk_spaces p on p.space_id = s.space_id where p.code = 'internal' order by s.number desc`, '999999999'),
  };
});

/** Код ответа страницы: 200, свой код строки обхода или 404, если значения для адреса в базе нет. */
const expectedStatus = (page: CspPage): number => page.status ?? ([...page.path.matchAll(/\{(\w+)\}/g)].some((m) => missing.has(m[1] ?? '')) ? 404 : 200);

const fill = (path: string): string =>
  path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`csp-pages: нет значения {${name}}`);
    return value;
  });

async function contexts(): Promise<Record<CspWho, APIRequestContext>> {
  const make = (who: CspWho) => request.newContext({ baseURL: HUB, storageState: STATE[who] });
  return { guest: await make('guest'), client: await make('client'), admin: await make('admin') };
}

/** Все заголовки CSP ответа: браузер применяет каждый. */
const cspOf = (response: APIResponse): string[] =>
  response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'content-security-policy')
    .map((h) => h.value);

function expectCommon(response: APIResponse, label: string): string {
  const headers = response.headers();
  expect(response.status(), label).toBeLessThan(500);
  // Политика действует, отчётной копии нет ни в одном ответе (решение 2 плана подготовки).
  expect(headers['content-security-policy-report-only'], label).toBeUndefined();
  expect(headers['x-content-type-options'], label).toBe('nosniff');
  // Портал не разрешает чужим сайтам читать ответы (ASVS 5.0.0, требование 3.4.2): заголовков CORS нет нигде.
  expect(headers['access-control-allow-origin'], label).toBeUndefined();
  const csp = cspOf(response).join('\n');
  expect(csp, label).toContain("object-src 'none'");
  expect(csp, label).toContain("base-uri 'none'");
  expect(csp, label).not.toContain('unsafe-inline');
  expect(csp, label).not.toContain('unsafe-eval');
  return csp;
}

test('каждая страница: политика с одноразовым кодом, встраивание только у виджета с ключом', async () => {
  // Обход нескольких сотен адресов: при параллельных тестах 30 секунд по умолчанию не хватает.
  test.setTimeout(90_000);
  const by = await contexts();
  for (const page of CSP_PAGES) {
    const path = fill(page.path);
    const label = `${page.route} ${path}`;
    const response = await by[page.who].get(path, { maxRedirects: 0 });
    expect(response.status(), label).toBe(expectedStatus(page));
    const csp = expectCommon(response, label);
    expect(csp, label).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=_-]+' https:\/\/challenges\.cloudflare\.com/);
    expect(csp, label).toMatch(/style-src 'self' 'nonce-/);
    expect(csp, label).toContain("form-action 'self'");
    expect(csp, label).toContain('report-uri /api/csp-report');
    // Кадр видео только на страницах статей и только двух узлов (решение 0209).
    if (VIDEO_PAGE_ROUTES.has(page.route)) expect(csp, label).toContain(VIDEO_FRAME_SRC);
    else expect(csp, label).not.toMatch(/youtube|vimeo/);
    // Страница с данными не остаётся в кеше браузера и промежуточных узлов (ASVS 5.0.0, требование 14.3.2).
    if (response.status() !== 307) expect(response.headers()['cache-control'], label).toContain('no-store');
    const ancestors = cspOf(response).map((value) => /frame-ancestors ([^;]+)/.exec(value)?.[1]).filter(Boolean);
    if (page.siteSearch) {
      expect(ancestors, label).toEqual([HOST]);
    } else if (page.embedKey) {
      // Страница виджета с ключом сервера mock: только адреса этого сервера, запрета 'none' нет ни в одном заголовке.
      expect(ancestors, label).toEqual([`http://localhost:3190 ${HOST}`]);
    } else {
      expect(ancestors.length, label).toBeGreaterThan(0);
      expect(new Set(ancestors), label).toEqual(new Set(["'none'"]));
    }
  }
  for (const context of Object.values(by)) await context.dispose();
});

test('каждый обработчик: статическая политика запрещает встраивание, режима отчётов нет', async () => {
  const by = await contexts();
  for (const handler of CSP_HANDLERS) {
    const path = fill(handler.path);
    const label = `${handler.route} ${path}`;
    const response = await by[handler.who].get(path, { maxRedirects: 0 });
    const csp = expectCommon(response, label);
    expect(csp, label).not.toMatch(/youtube|vimeo/);
    const ancestors = cspOf(response).map((value) => /frame-ancestors ([^;]+)/.exec(value)?.[1]).filter(Boolean);
    expect(new Set(ancestors), label).toEqual(new Set(["'none'"]));
  }
  for (const context of Object.values(by)) await context.dispose();
});

/** Ловушка нарушений политики: событие securitypolicyviolation в каждом фрейме страницы и сообщение консоли. */
async function trap(page: Page, violations: string[]): Promise<void> {
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) violations.push(`${page.url()} ${m.text()}`);
  });
  await page.exposeFunction('__cspViolation', (text: string) => void violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      void (window as unknown as { __cspViolation: (text: string) => void }).__cspViolation(`${event.violatedDirective} ${event.blockedURI} ${location.pathname}`);
    });
  });
}

async function walk(browser: Browser, colorScheme: 'light' | 'dark'): Promise<string[]> {
  const violations: string[] = [];
  const pages: Partial<Record<CspWho, Page>> = {};
  const pageOf = async (who: CspWho) => {
    const existing = pages[who];
    if (existing) return existing;
    const context = await browser.newContext({ baseURL: HUB, colorScheme, storageState: STATE[who] });
    const page = await context.newPage();
    await trap(page, violations);
    pages[who] = page;
    return page;
  };
  for (const entry of CSP_PAGES.filter((p) => p.walk)) {
    const page = await pageOf(entry.who);
    let path = fill(entry.path);
    // Страница мобильного приложения без токена контекста показывает только просьбу открыть её из приложения.
    if (entry.route.endsWith('/m/report')) {
      const response = await page.request.post(contextTokenUrl(widgetPersona(), 'android'));
      path = `${path}#ctx=${((await response.json()) as { token: string }).token}`;
    }
    const response = await page.goto(path);
    // Скрипты после загрузки (гидратация, запросы страницы) успевают выполниться: нарушение может случиться и в них.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
    // Тема применена: иначе тёмная тема не проверена. Страница "не найдено" идёт без раскладки портала и темы не
    // получает (поведение Next.js при корневой раскладке в сегменте [locale]; записано в отчёте подготовки).
    if (response?.status() === 200) await expect(page.locator('html'), path).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*\bdark\b)/);
  }
  // Виджет на странице хозяина: страница портала во фрейме чужого сайта.
  const host = await pageOf('guest');
  await openHost(host, { key: values.embedKey ?? '', persona: widgetPersona(), theme: colorScheme });
  await host.evaluate(() => (window as unknown as { SmartupHub: { open: () => void } }).SmartupHub.open());
  const frame = await widgetFrame(host);
  await frame.waitForLoadState('load');
  await expect(frame.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*\bdark\b)/);
  // Детектор работает: встроенный скрипт без кода запроса блокируется, и нарушение ловится.
  const probe = await pageOf('admin');
  const before = violations.length;
  await probe.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__injected = true';
    document.body.append(script);
  });
  await expect.poll(() => violations.length).toBeGreaterThan(before);
  expect(await probe.evaluate(() => (window as unknown as { __injected?: boolean }).__injected)).toBeUndefined();
  for (const page of Object.values(pages)) await page.context().close();
  return violations.slice(0, before);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`страницы каждой группы маршрутов не нарушают политику, тема ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(240_000);
    expect(await walk(browser, colorScheme)).toEqual([]);
  });
}
