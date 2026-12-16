import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, type Frame, type Page, test } from '@playwright/test';
import { dbRows, resetKbAnswerLimit, resetVisitorSessionLimit } from './helpers/db';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, enableChatForCompany, HUB, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Чаты на телефоне (план RD1, шаг А5): посетитель сайта и клиент Smartup ведут весь разговор на ширине 360 px с
// касаниями. SC3 и SC4 проверяют те же пути на ноутбуке; здесь проверяется то, что ломается только на телефоне: панель
// на всю ширину без прокрутки вбок, поле ввода не меньше 16 px (иначе iOS увеличивает страницу при фокусе), цели
// нажатия не меньше 44 px (ТЗ 8.1, пункт 8), новое сообщение видно без прокрутки, поле ввода достижимо.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'phone', 'чат на телефоне проверяется на 360 px');
});

const letters = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
/**
 * Сайт с кодом вставки на 127.0.0.1 (как в site-widget.spec.ts: Chromium не пускает подставленный ответ к localhost).
 * Порт выдаёт система: у каждого запуска свой адрес сайта, адрес сайта в базе уникален.
 */
async function serveSite(page: () => string): Promise<{ server: Server; origin: string }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Сайт</title></head><body><h1>Сайт компании</h1>${page()}</body></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

/** Что на телефоне мешает вести разговор в рамке чата: прокрутка вбок, мелкий шрифт поля, мелкие цели нажатия. */
function phoneProblems(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) out.push(`прокрутка вбок: ${doc.scrollWidth} px при ширине ${window.innerWidth}`);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.classList.contains('sr-only');
    };
    for (const el of Array.from(document.querySelectorAll('input:not([type=hidden]),textarea'))) {
      if (!visible(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) out.push(`шрифт поля ${el.getAttribute('aria-label') ?? el.getAttribute('name') ?? el.tagName}: ${size} px`);
    }
    for (const el of Array.from(document.querySelectorAll('button,input:not([type=hidden]),textarea,[role=button],[role=tab]'))) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.push(`цель ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
}

/** Элемент целиком в видимой области рамки (без прокрутки посетителем). */
async function inView(frame: Frame, text: string): Promise<boolean> {
  return frame.evaluate((needle) => {
    const all = Array.from(document.querySelectorAll('body *')).filter((el) => el.children.length === 0 && (el.textContent ?? '').includes(needle));
    const el = all[all.length - 1];
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight + 1;
  }, text);
}

/** Касание кнопки открытия виджета в правом нижнем углу (кнопка в закрытом Shadow DOM загрузчика). */
async function tapLauncher(page: Page) {
  const viewport = page.viewportSize() as { width: number; height: number };
  await page.touchscreen.tap(viewport.width - 40, viewport.height - 30);
}

test('чат на сайте с телефона: имя и телефон, ответ по справке, "Нужен сотрудник", ответ сотрудника, завершение', async ({ page, browser }) => {
  test.setTimeout(210_000);
  const topic = letters();
  const visitor = `Посетитель ${topic}`;
  let code = '';
  const { server, origin: SITE } = await serveSite(() => code);
  const article = await kbArticle({ title: `Памятка для телефона ${topic}`, section: await kbSection('help', { ru: topic }), blocks: [paragraph(`Откройте склад ${topic}.`)] });
  await indexed(article);
  await dbRows("insert into hdc_settings(code,value) values ('kb.answer_enabled','true'::jsonb) on conflict(code) do update set value=excluded.value");
  const [account] = await dbRows<{ account_id: string; embed_key: string }>(
    `insert into hdh_accounts (kind, name, webhook_key_hash, embed_key, status) values ('webchat_site', $1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), replace(gen_random_uuid()::text, '-', ''), 'active')
     returning account_id, embed_key`,
    [`Сайт для телефона ${topic}`],
  );
  await dbRows(`insert into hdh_account_origins (account_id, origin) values ($1, $2)`, [account!.account_id, SITE]);
  code = `<script src="${HUB}/widget/v1/site-widget.js" data-key="${account!.embed_key}" async></script>`;
  // Адреса сайтов портал перечитывает раз в минуту (src/security/embed-frame.ts): адрес записан в базу напрямую, ждём,
  // пока он попадёт в frame-ancestors страницы виджета.
  await expect
    .poll(async () => (await page.request.get(`${HUB}/ru/embed/site-search?key=${account!.embed_key}`)).headers()['content-security-policy'] ?? '', { timeout: 75_000, intervals: [2_000] })
    .toContain(SITE);
  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  try {
    await page.goto(`${SITE}/`);
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { SmartupSiteWidget?: unknown }).SmartupSiteWidget)).toBe('object');
    await tapLauncher(page);
    await widgetFrame(page, '/embed/site-search');
    await page.evaluate(() => (window as unknown as { SmartupSiteWidget: { open(mode: string): void } }).SmartupSiteWidget.open('chat'));
    const chat = await widgetFrame(page, '/embed/site-chat');
    // Панель чата на всю ширину телефона.
    await expect(chat.getByLabel('Как к вам обращаться')).toBeVisible();
    expect(await chat.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
    expect(await phoneProblems(chat)).toEqual([]);

    await chat.getByLabel('Как к вам обращаться').fill(visitor);
    await chat.getByLabel('Телефон').fill('+998 90 111 22 33');
    await resetVisitorSessionLimit();
    await resetKbAnswerLimit();
    await chat.getByRole('button', { name: 'Начать чат' }).tap();
    await chat.getByLabel('Ваш вопрос').fill(topic);
    await chat.getByRole('button', { name: 'Отправить' }).tap();
    const answer = chat.getByTestId('kb-answer');
    await expect(answer).toContainText(`Откройте склад ${topic}.`, { timeout: 40_000 });
    await expect(answer.getByRole('link', { name: article.title })).toBeVisible();
    expect(await inView(chat, `Откройте склад ${topic}.`)).toBe(true);
    expect(await phoneProblems(chat)).toEqual([]);

    await chat.getByTestId('site-chat-need-staff').tap();
    await expect(chat.getByTestId('site-chat-number')).toBeVisible();
    const number = Number(/SUP-(\d+)/.exec((await chat.getByTestId('site-chat-number').textContent()) ?? '')?.[1]);
    expect(number).toBeGreaterThan(0);

    // Ответ сотрудника приходит на телефон без обновления и виден без прокрутки; поле ввода на экране.
    const staff = await staffContext.newPage();
    await staff.goto(`/ru/agent/tickets/SUP-${number}`);
    await staff.getByLabel('Текст ответа').fill(`Здравствуйте, ${visitor}, помогу с телефона`);
    await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
    await expect(chat.getByText(`Здравствуйте, ${visitor}, помогу с телефона`)).toBeVisible({ timeout: 15_000 });
    expect(await inView(chat, `помогу с телефона`)).toBe(true);
    // Поле ввода может уйти под край экрана (страница чата растёт вниз, решение 0402, находка Н1): оно достижимо
    // прокруткой и принимает текст.
    const composer = chat.getByLabel('Ваш вопрос');
    await composer.scrollIntoViewIfNeeded();
    await expect(composer).toBeInViewport();
    await expect(composer).toBeEditable();
    expect(await phoneProblems(chat)).toEqual([]);

    await staff.goto(`/ru/agent/queues/unidentified?number=${number}`);
    // Закрытие без письма через вопрос (HDH1, У5): первое нажатие спрашивает, второе подтверждает.
    await staff.getByRole('button', { name: 'Это не клиент' }).click();
    await staff.getByRole('button', { name: 'Это не клиент' }).click();
    await expect(chat.getByText('Разговор завершён')).toBeVisible({ timeout: 20_000 });
  } finally {
    server.close();
    await staffContext.close();
    await dbRows(`delete from hdh_accounts where account_id = $1`, [account!.account_id]);
  }
});

test.describe('живой чат в виджете Smartup', () => {
  test.beforeEach(blockThirdPartyCookies);

  test('клиент с телефона: чат на всю ширину, "печатает" и ответ сотрудника без обновления, поле ввода достижимо', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const key = await useMockContextKeys();
    const company = `Чат телефона ${Date.now()}`;
    const persona = { ...widgetPersona(), company_id: String(8_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
    await enableChatForCompany(persona.company_id, company);
    const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
    try {
      const staff = await staffContext.newPage();
      await staff.goto('/ru/agent/chats');
      // Страница ожила: кнопки 'Сохранить' нет, выбор уходит сам.
      await expect(staff.getByRole('button', { name: 'Сохранить' })).toHaveCount(0);
      await staff.getByLabel('Моё состояние').selectOption('online');
      // Выбор сохраняется сразу (HDT2, И19).
      await expect(staff.locator('[data-availability-state]')).toHaveText('Сохранено');
      await expect(staff.getByLabel('Моё состояние')).toHaveValue('online');

      await openHost(page, { key, persona, hints: { form: 'order_list', appVersion: '5.12.0' } });
      await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
      const first = await widgetFrame(page, '/ru/embed/');
      await first.getByRole('button', { name: 'Чат', exact: true }).tap();
      const frame = await widgetFrame(page, '/ru/embed/chat');
      await expect(frame.getByTestId('widget-chat-start')).toBeVisible();
      // Панель на всю ширину видимой области страницы Smartup (ложная страница шире 360 px из-за своих настроек).
      expect(await frame.evaluate(() => window.innerWidth)).toBe(await page.evaluate(() => window.innerWidth));
      expect(await phoneProblems(frame)).toEqual([]);
      await expect.poll(async () => (await dbRows(`select 1 from hdu_organizations where name = $1`, [company])).length).toBe(1);
      await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);

      await frame.getByLabel('Сообщение').fill('С телефона не открывается список заказов');
      await frame.getByRole('button', { name: 'Отправить' }).tap();
      await expect(frame.getByTestId('widget-ticket')).toBeVisible();
      const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-ticket').textContent()) ?? '')?.[1]);
      expect(number).toBeGreaterThan(0);

      await staff.goto(`/ru/agent/tickets/SUP-${number}`);
      await expect(staff.getByText('С телефона не открывается список заказов').first()).toBeVisible();
      await staff.getByLabel('Текст ответа').fill('Обновите приложение до версии 5.13');
      await expect(frame.getByText('Поддержка Smartup печатает')).toBeVisible({ timeout: 15_000 });
      await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
      await expect(frame.getByText('Обновите приложение до версии 5.13')).toBeVisible({ timeout: 10_000 });
      expect(await inView(frame, 'Обновите приложение до версии 5.13')).toBe(true);
      const composer = frame.locator('#widget-reply');
      await composer.scrollIntoViewIfNeeded();
      await expect(composer).toBeInViewport();
      await expect(composer).toBeEditable();
      expect(await phoneProblems(frame)).toEqual([]);
    } finally {
      await staffContext.close();
    }
  });
});
