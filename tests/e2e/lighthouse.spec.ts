import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type BrowserContext, chromium, expect, type Page, test } from '@playwright/test';
import { lighthouseConfig } from '../../scripts/lighthouse-assertions.mjs';
import { signInAs } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';
import { createClientTicket } from './helpers/tickets';

// Lighthouse после входа (план W10-ux, задача 7; ТЗ 8.9, UX-C-16; решение 0197). Вход делает Playwright: клиент через
// ложный сервер Smartup (персона alisher), сотрудник l1 паролем и вторым фактором. Lighthouse получает куку сессии
// заголовком (settings.extraHeaders), хранилище перед каждым замером очищается: замер холодный. Отчёты Lighthouse
// записывают extraHeaders в configSettings, поэтому сессии закрываются до сохранения отчётов, а сохранённые копии
// не содержат значений кук. Запуск: pnpm build, затем pnpm lighthouse (LIGHTHOUSE=1, проект lighthouse).

test.describe.configure({ mode: 'serial' });

const WORK_DIR = resolve('.lighthouseci');
const REPORT_DIR = resolve('test-results/lighthouse');
// Запускаем штатный CLI через Node: в Windows файл из .bin без расширения не исполняется.
const LHCI = resolve('node_modules/@lhci/cli/src/cli.js');
const REMOVED = '[removed]';

type SetName = 'login' | 'help' | 'helpSearch' | 'client' | 'agent';
type MeasureSet = { name: SetName; paths: string[]; cookie?: string };
/** Уровень порогов набора одним перечнем: его берут и замер, и проверка (независимая проверка KA). */
const LEVELS: Record<SetName, 'client' | 'agent' | 'public'> = { login: 'client', help: 'public', helpSearch: 'client', client: 'client', agent: 'agent' };
type Lhr = {
  requestedUrl: string;
  finalDisplayedUrl?: string;
  finalUrl?: string;
  categories: Record<string, { score: number | null }>;
  audits: Record<string, { numericValue?: number }>;
};

// Состояние между шагами последовательного набора.
const secrets: string[] = [];
const deadCookies: { cookie: string; path: string }[] = [];
const failures: string[] = [];
const summary: string[] = [];

/** Строка заголовка Cookie из кук контекста для адреса портала; язык закреплён русским. */
async function cookieHeader(context: BrowserContext, origin: string): Promise<string> {
  const cookies = (await context.cookies(origin)).filter((c) => c.name !== 'hub_locale');
  for (const c of cookies) secrets.push(c.value, decodeURIComponent(c.value));
  return [...cookies.map((c) => `${c.name}=${c.value}`), 'hub_locale=ru'].join('; ');
}

/** Выход через меню пользователя: тот же путь, что у человека. Кука после него больше не открывает страниц. */
async function signOut(page: Page, home: string, loginPath: RegExp): Promise<void> {
  await page.goto(home);
  await page.locator('button[title="Меню пользователя"]').click();
  await page.getByRole('menuitem', { name: 'Выйти' }).click();
  await expect(page).toHaveURL(loginPath);
}

/** Сырые отчёты набора: lhci пишет их в .lighthouseci рабочего каталога. */
const rawDir = (set: SetName) => join(WORK_DIR, set, '.lighthouseci');

function lhrsOf(set: SetName): Lhr[] {
  const dir = rawDir(set);
  return readdirSync(dir)
    .filter((f) => /^lhr-.*\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Lhr);
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

function runLhci(set: MeasureSet, origin: string, chromePath: string): void {
  const cwd = join(WORK_DIR, set.name);
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd, { recursive: true });
  const rc = join(cwd, 'rc.json');
  const config = lighthouseConfig({ set: LEVELS[set.name], urls: set.paths.map((p) => `${origin}${p}`), chromePath, cookie: set.cookie });
  writeFileSync(rc, JSON.stringify(config), { mode: 0o600 });
  try {
    const started = Date.now();
    const collect = spawnSync(process.execPath, [LHCI, 'collect', `--config=${rc}`], { cwd, encoding: 'utf8', timeout: 20 * 60_000 });
    summary.push(`${set.name}: замер ${Math.round((Date.now() - started) / 1000)} с`);
    if (collect.status !== 0) throw new Error(`lhci collect (${set.name}) завершился с кодом ${collect.status}:\n${collect.stdout}\n${collect.stderr}`);
  } finally {
    // В файле настроек кука: он не переживает замер.
    rmSync(rc, { force: true });
  }
}

/** Проверка, что страница открылась вошедшему: конечный адрес равен запрошенному, нет перенаправления на вход. */
function checkLanding(set: SetName): void {
  for (const lhr of lhrsOf(set)) {
    const requested = new URL(lhr.requestedUrl);
    const final = new URL(lhr.finalDisplayedUrl ?? lhr.finalUrl ?? lhr.requestedUrl);
    if (`${final.pathname}${final.search}` === `${requested.pathname}${requested.search}`) continue;
    failures.push(
      /\/login/.test(final.pathname) && !/\/login/.test(requested.pathname)
        ? `${requested.pathname}${requested.search}: страница перенаправила на вход (${final.pathname}), замер не засчитан`
        : `${requested.pathname}${requested.search}: страница перенаправила на ${final.pathname}${final.search}`,
    );
  }
}

/** Медианы набора для отчёта и журнала. */
function describeMedians(set: SetName): void {
  const byUrl = new Map<string, Lhr[]>();
  for (const lhr of lhrsOf(set)) byUrl.set(lhr.requestedUrl, [...(byUrl.get(lhr.requestedUrl) ?? []), lhr]);
  for (const [url, runs] of byUrl) {
    const m = (pick: (l: Lhr) => number | null | undefined) => median(runs.map((l) => pick(l) ?? Number.NaN));
    summary.push(
      `${set} ${new URL(url).pathname}${new URL(url).search}: замеров ${runs.length}, производительность ${Math.round(m((l) => l.categories.performance?.score) * 100)}, ` +
        `доступность ${Math.round(m((l) => l.categories.accessibility?.score) * 100)}, ${runs[0]?.categories.seo ? `SEO ${Math.round(m((l) => l.categories.seo?.score) * 100)}, ` : ''}LCP ${Math.round(m((l) => l.audits['largest-contentful-paint']?.numericValue))} мс, ` +
        `CLS ${m((l) => l.audits['cumulative-layout-shift']?.numericValue).toFixed(3)}, TBT ${Math.round(m((l) => l.audits['total-blocking-time']?.numericValue))} мс`,
    );
  }
}

function runAssert(set: SetName): void {
  const cwd = join(WORK_DIR, set);
  const level = LEVELS[set];
  const rc = join(cwd, 'rc.json');
  // Настройки замера без куки: assert читает только пороги.
  writeFileSync(rc, JSON.stringify(lighthouseConfig({ set: level, urls: [], chromePath: '' })), { mode: 0o600 });
  const result = spawnSync(process.execPath, [LHCI, 'assert', `--config=${rc}`], { cwd, encoding: 'utf8' });
  rmSync(rc, { force: true });
  const out = `${result.stdout}\n${result.stderr}`.trim();
  summary.push(`${set}: lhci assert, код ${result.status}${out ? `\n${out}` : ''}`);
  if (result.status !== 0) failures.push(`${set}: пороги Lighthouse не выполнены (см. вывод lhci assert в summary.txt)`);
}

/** Копия отчётов без значений кук, затем сырые отчёты удаляются. */
function saveScrubbed(set: SetName): void {
  const from = rawDir(set);
  const to = join(REPORT_DIR, set);
  mkdirSync(to, { recursive: true });
  const values = [...new Set(secrets.filter((s) => s.length >= 8))].sort((a, b) => b.length - a.length);
  for (const file of readdirSync(from)) {
    let text = readFileSync(join(from, file), 'utf8');
    for (const value of values) text = text.split(value).join(REMOVED);
    writeFileSync(join(to, file), text);
  }
  rmSync(join(WORK_DIR, set), { recursive: true, force: true });
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

test('замер Lighthouse страниц клиента и рабочего места после входа', async ({ browser }, info) => {
  test.setTimeout(60 * 60_000);
  const origin = info.project.use.baseURL ?? 'http://localhost:3100';
  // Готовый Chromium машины (закрытая сеть) или браузер Playwright, как в CI: Lighthouse свой Chrome не скачивает.
  const chromePath = process.env.PW_CHROMIUM_PATH ?? chromium.executablePath();
  rmSync(REPORT_DIR, { recursive: true, force: true });
  rmSync(WORK_DIR, { recursive: true, force: true });

  const number = await createClientTicket(browser);
  // Открытая справка (веха K3 и K4; проход исправлений, задача координатора 3; веха KA, решение 5 плана): главная,
  // раздел, статья для всех и страница поиска с запросом, без входа, на телефоне. Пороги 18.15: производительность 90,
  // SEO 95, доступность 95.
  const mark = `lh${Date.now().toString(36)}`.replace(/\d/g, '');
  const helpSection = await kbSection('help', { ru: `Касса ${mark}` });
  const help = await kbArticle({
    title: `Закрытие кассовой смены ${mark}`,
    section: helpSection,
    blocks: [paragraph(`Смена ${mark} закрывается в разделе Касса.`), paragraph('Откройте Кассу, нажмите "Закрыть смену" и подтвердите остаток.')],
  });
  // Страница поиска меряется с найденной статьёй, как её видит читатель (решение 0470): статьи тестов кладутся строками
  // базы, индекс поиска строит задача kb.index. Без неё выдача то пустая, то нет, смотря успел ли фоновый процесс.
  await indexed(help);
  // Ответ AI на странице поиска приходит после загрузки, когда модель ответит (секунды), и по определению Lighthouse
  // стал бы главным содержимым. Загрузка страницы меряется без него, как сейчас на стенде; браузерные тесты справки
  // оставляют kb.answer_enabled включённым, поэтому настройка ставится явно и возвращается после замера (решение 0470).
  const answerSetting = await dbRows<{ value: unknown }>(`select value from hdc_settings where code = 'kb.answer_enabled'`);
  await dbRows(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'false'::jsonb) on conflict (code) do update set value = excluded.value`);
  const clientContext = await browser.newContext();
  const agentContext = await browser.newContext();
  const clientPage = await clientContext.newPage();
  const agentPage = await agentContext.newPage();
  let measureError: unknown;
  try {
    await signInAs(clientPage, 'alisher');
    await expect(clientPage).toHaveURL(/\/ru$/);
    await signInStaff(agentPage, staffAccount('l1'));
    await expect(agentPage).toHaveURL(/\/ru\/agent/);

    const sets: MeasureSet[] = [
      { name: 'login', paths: ['/ru/login'] },
      { name: 'help', paths: ['/ru/kb', `/ru/kb/s/${helpSection.ref}`, `/ru/kb/a/${help.ref}`] },
      // Выдача поиска закрыта от индексации намеренно (noindex): порог SEO к ней не относится, пороги как у кабинета.
      { name: 'helpSearch', paths: [`/ru/kb/search?${new URLSearchParams({ q: `закрыть смену ${mark}` })}`] },
      {
        name: 'client',
        paths: ['/ru', '/ru/tickets', '/ru/tickets/new', `/ru/tickets/SUP-${number}`, '/ru/ideas'],
        cookie: await cookieHeader(clientContext, origin),
      },
      {
        name: 'agent',
        paths: ['/ru/agent', '/ru/agent/queues?queue=all', `/ru/agent/tickets/SUP-${number}`, '/ru/agent/kb/report'],
        cookie: await cookieHeader(agentContext, origin),
      },
    ];
    for (const set of sets) {
      if (set.cookie) deadCookies.push({ cookie: set.cookie, path: set.paths[0]! });
      await test.step(`lhci collect: ${set.name}`, () => runLhci(set, origin, chromePath));
    }
  } catch (error) {
    measureError = error;
  } finally {
    // Сессии закрываются до сохранения отчётов, даже если замер упал: кука в отчётах и журналах уже ничего не открывает.
    await test.step('выход клиента и сотрудника', async () => {
      await signOut(clientPage, '/ru', /\/ru\/login/);
      await signOut(agentPage, '/ru/agent', /\/ru\/staff\/login/);
    });
    await clientContext.close();
    await agentContext.close();
    if (answerSetting[0]) await dbRows(`update hdc_settings set value = $1::jsonb where code = 'kb.answer_enabled'`, [JSON.stringify(answerSetting[0].value)]);
    else await dbRows(`delete from hdc_settings where code = 'kb.answer_enabled'`);
  }
  if (measureError) {
    // Неполные сырые отчёты с кукой не остаются на диске.
    rmSync(WORK_DIR, { recursive: true, force: true });
    throw measureError;
  }

  for (const set of ['login', 'help', 'helpSearch', 'client', 'agent'] as const) {
    checkLanding(set);
    describeMedians(set);
    runAssert(set);
    saveScrubbed(set);
  }
  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(join(REPORT_DIR, 'summary.txt'), `${summary.join('\n')}\n`);
  console.log(summary.join('\n'));
});

test('после замера кука не действует и не осталась в отчётах и рабочих файлах', async ({ request }) => {
  expect(deadCookies).toHaveLength(2);
  for (const { cookie, path } of deadCookies) {
    const response = await request.get(path, { headers: { Cookie: cookie }, maxRedirects: 0 });
    expect(response.status(), path).toBeGreaterThanOrEqual(300);
    expect(response.status(), path).toBeLessThan(400);
    expect(response.headers().location, path).toMatch(/\/login/);
  }
  const files = filesUnder(REPORT_DIR);
  expect(files.some((f) => /lhr-.*\.json$/.test(f))).toBe(true);
  const values = secrets.filter((s) => s.length >= 8);
  expect(values.length).toBeGreaterThan(0);
  for (const file of [...files, ...filesUnder(WORK_DIR)]) {
    const text = readFileSync(file, 'utf8');
    for (const value of values) expect(text.includes(value), `${file} содержит значение куки`).toBe(false);
  }
});

test('пороги Lighthouse выполнены, страницы открылись вошедшему', () => {
  expect(failures).toEqual([]);
});
