import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { dropKbSections, kbArticle, type KbSection, kbSection, paragraph, runMark, step, table } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Матрица экранов (план EXT1-1, задача 1; EXT1 раздел 4: A-1, A-3, A-7, A-8). Ключевые страницы посетителя, клиента и
// сотрудника на восьми размерах: 320 (перестроение WCAG 1.4.10, масштаб 400% на 1280 px), 360 (телефон, ТЗ 8.1), 390 и
// 600 (телефон и планшет прототипа U2), 768 и
// 1024 (планшет стоя и лёжа, нижняя граница упрощённого рабочего места UX-S-11), 1440 и 1920 (монитор). На каждой:
// нет прокрутки вбок, видна основная область, навигация доступна, ни один элемент управления не уходит за правый край.
// Проект matrix (playwright.config.ts) задаёт только браузер: размеры окна выставляет сам тест.

const SIZES = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  // Телефон и планшет прототипа (холст U2: доски 390, 600 и 1024; владелец утвердил 12.12.2026).
  { width: 390, height: 844 },
  { width: 600, height: 960 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const;

/**
 * Точки перелома из src/ui/tokens.css (вид прототипа U2): у клиента нижняя панель до tablet, строка меню под шапкой до
 * laptop, меню в шапке от laptop; у сотрудника кнопка "Разделы" до laptop, вкладки групп в шапке от laptop.
 */
const TABLET = 600;
const LAPTOP = 1024;

type Who = 'visitor' | 'client' | 'staff' | 'admin';
type Nav = 'reader' | 'client' | 'staff' | 'none';
type Target = { who: Who; path: string; nav: Nav };

/** Что не так со страницей на этом размере: прокрутка вбок и элементы управления за правым краем окна. */
async function overflow(page: Page, width: number): Promise<string[]> {
  return page.evaluate((limit) => {
    const found: string[] = [];
    const doc = document.documentElement.scrollWidth;
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String((el as HTMLElement).className).replace(/\s+/g, '.').slice(0, 70)} right=${Math.round(el.getBoundingClientRect().right)}`;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    /** Элемент внутри своей прокручиваемой области (таблица, лента вкладок): за краем окна он законно. */
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if ((s.overflowX === 'auto' || s.overflowX === 'scroll' || s.overflowX === 'hidden' || s.overflowX === 'clip') && p.getBoundingClientRect().right <= limit + 0.5) return true;
      }
      return false;
    };
    if (doc > limit) {
      found.push(`ширина документа ${doc}`);
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        if (found.length > 6) break;
        if (visible(el) && el.getBoundingClientRect().right > limit + 0.5 && !inScroller(el)) found.push(describe(el));
      }
    }
    for (const el of Array.from(document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab]'))) {
      if (found.length > 12) break;
      if (!visible(el) || el.classList.contains('sr-only') || inScroller(el)) continue;
      if (el.getBoundingClientRect().right > limit + 0.5) found.push(`за краем: ${describe(el)}`);
    }
    return found;
  }, width);
}

/** Навигация доступна на этом размере. */
async function navReachable(page: Page, nav: Nav, width: number): Promise<void> {
  if (nav === 'client') {
    if (width < TABLET) await expect(page.locator('[data-nav="bottom"]')).toBeVisible();
    else if (width < LAPTOP) await expect(page.locator('[data-nav="top"]')).toBeVisible();
    else await expect(page.locator('[data-nav="header"]')).toBeVisible();
  } else if (nav === 'staff') {
    await expect(page.getByRole('banner')).toBeVisible();
    const sections = page.getByRole('banner').getByRole('navigation', { name: /^(Разделы|Bõlimlar|Sections)$/ });
    if (width < LAPTOP) await expect(sections.getByRole('button', { name: /^(Разделы|Bõlimlar|Sections)$/ })).toBeVisible();
    else await expect(sections.getByRole('link').first()).toBeVisible();
  } else if (nav === 'reader') {
    await expect(page.getByRole('banner')).toBeVisible();
  }
}

async function check(context: BrowserContext, target: Target): Promise<Record<string, string[]>> {
  const problems: Record<string, string[]> = {};
  for (const size of SIZES) {
    // Измерения независимы, учётная запись общая. В WebKit фоновое обновление предыдущей
    // карточки прерывало переход и на новый размер, и на следующую страницу.
    const page = await context.newPage();
    await page.setViewportSize(size);
    await page.goto(target.path);
    await expect(page.getByRole('main').first(), `${target.path} ${size.width}`).toBeVisible();
    await page.waitForLoadState('networkidle');
    await navReachable(page, target.nav, size.width);
    const found = await overflow(page, size.width);
    if (found.length > 0) problems[`${target.path} @${size.width}`] = found;
    await page.close();
  }
  return problems;
}

async function checkAll(browser: Browser, who: Who, targets: Target[]): Promise<void> {
  const storageState = who === 'client' ? CLIENT_STATE : who === 'staff' ? storageStateOf('l1') : who === 'admin' ? storageStateOf('admin') : undefined;
  const context = await browser.newContext(storageState ? { storageState } : {});
  const problems: Record<string, string[]> = {};
  try {
    for (const target of targets.filter((t) => t.who === who)) Object.assign(problems, await check(context, target));
  } finally {
    await context.close();
  }
  expect(problems).toEqual({});
}

let sections: KbSection[] = [];
let articleRef = '';
let sectionRef = '';
let ticket = 0;

test.beforeAll(async ({ browser }) => {
  const mark = runMark();
  const help = await kbSection('help', { ru: `Матрица экранов ${mark}` });
  sections = [help];
  sectionRef = help.ref;
  const article = await kbArticle({
    title: `Как провести возврат от торговой точки ${mark}`,
    section: help,
    blocks: [
      paragraph(`Возврат оформляется документом "Возврат от клиента" на складе Основной ${mark}. Длинное слово без пробелов: ВозвратОтКлиентаНаСкладОсновнойПослеИнвентаризацииИПересчётаОстатков.`),
      step('Откройте раздел "Продажи" и выберите "Возвраты".'),
      step('Укажите торговую точку, склад и причину возврата.'),
      table([
        ['Поле', 'Что указать', 'Пример', 'Обязательно', 'Комментарий'],
        ['Торговая точка', 'Клиент из справочника', 'ООО Ромашка Ташкент Юнусабад', 'Да', 'Ищется по ИНН и названию'],
        ['Склад', 'Склад приёмки', 'Основной склад дистрибьютора', 'Да', 'Только активные склады'],
      ]),
    ],
  });
  articleRef = article.ref;
  ticket = await createClientTicket(browser, `Не проходит возврат от торговой точки ${mark}`);
  // Чат на сайте включён: страница показывает форму начала, а не заглушку "чат выключен".
  await dbRows(`insert into hdh_accounts (kind, name, webhook_key_hash) values ('webchat_site', 'Сайт Smartup', encode(sha256(gen_random_uuid()::text::bytea), 'hex')) on conflict do nothing`);
  await dbRows(`update hdh_accounts set status = 'active' where kind = 'webchat_site'`);
});

test.afterAll(async () => {
  await dropKbSections(sections);
});

const targets = (): Target[] => [
  { who: 'visitor', path: '/ru/kb', nav: 'reader' },
  { who: 'visitor', path: `/ru/kb/s/${sectionRef}`, nav: 'reader' },
  { who: 'visitor', path: `/ru/kb/a/${articleRef}`, nav: 'reader' },
  { who: 'visitor', path: '/ru/kb/search?q=возврат', nav: 'reader' },
  { who: 'visitor', path: '/uz/kb', nav: 'reader' },
  { who: 'visitor', path: '/ru/embed/site-chat', nav: 'none' },
  { who: 'visitor', path: '/ru/login', nav: 'none' },
  { who: 'client', path: '/ru', nav: 'client' },
  { who: 'client', path: '/ru/tickets', nav: 'client' },
  { who: 'client', path: '/ru/tickets/new', nav: 'client' },
  { who: 'client', path: `/ru/tickets/SUP-${ticket}`, nav: 'client' },
  { who: 'client', path: '/ru/help', nav: 'client' },
  { who: 'client', path: `/ru/help/a/${articleRef}`, nav: 'client' },
  { who: 'client', path: '/ru/ideas', nav: 'client' },
  { who: 'client', path: '/ru/settings', nav: 'client' },
  { who: 'client', path: '/ru/notifications', nav: 'client' },
  { who: 'client', path: '/ru/announcements', nav: 'client' },
  { who: 'client', path: '/uz/tickets', nav: 'client' },
  { who: 'staff', path: '/ru/agent', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/queues', nav: 'staff' },
  { who: 'staff', path: `/ru/agent/tickets/SUP-${ticket}`, nav: 'staff' },
  { who: 'staff', path: '/ru/agent/queues/unidentified', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/kb', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/calls', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/kb/report', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/organizations', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/chats', nav: 'staff' },
  { who: 'staff', path: '/ru/agent/notifications', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/channels', nav: 'staff' },
  { who: 'admin', path: '/uz/agent/settings/channels', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/sla', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/sla?tab=calendar', nav: 'staff' },
  { who: 'admin', path: '/uz/agent/settings/sla?tab=lines', nav: 'staff' },
  { who: 'admin', path: '/uz/agent/settings/modules', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/modules/new', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/modules/import', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/settings/staff', nav: 'staff' },
  { who: 'admin', path: '/ru/agent/metrics', nav: 'staff' },
];

test('посетитель: справка и чат на сайте на восьми размерах', async ({ browser }) => {
  test.setTimeout(360_000);
  await checkAll(browser, 'visitor', targets());
});

test('клиент: кабинет на восьми размерах', async ({ browser }) => {
  test.setTimeout(480_000);
  await checkAll(browser, 'client', targets());
});

test('сотрудник: рабочее место на восьми размерах', async ({ browser }) => {
  test.setTimeout(480_000);
  await checkAll(browser, 'staff', targets());
});

test('администратор: настройки каналов на восьми размерах', async ({ browser }) => {
  test.setTimeout(360_000);
  await checkAll(browser, 'admin', targets());
});

test('метатег viewport: клавиатура уменьшает раскладку на страницах всех зон', async ({ browser }) => {
  // План EXT1-1, задача 3: interactive-widget=resizes-content в корневой раскладке, одинаково для посетителя,
  // клиента, сотрудника, страниц входа и встраивания.
  const pages: [Who, string][] = [
    ['visitor', '/ru/kb'],
    ['visitor', '/ru/embed/site-chat'],
    ['visitor', '/ru/login'],
    ['client', '/ru/tickets'],
    ['staff', '/ru/agent/queues'],
  ];
  for (const [who, path] of pages) {
    const storageState = who === 'client' ? CLIENT_STATE : who === 'staff' ? storageStateOf('l1') : undefined;
    const context = await browser.newContext(storageState ? { storageState } : {});
    const page = await context.newPage();
    await page.goto(path);
    await expect(page.locator('meta[name="viewport"]'), path).toHaveAttribute('content', /width=device-width, initial-scale=1, interactive-widget=resizes-content/);
    await context.close();
  }
});
