import { createServer, type Server } from 'node:http';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { HUB, widgetFrame } from './helpers/widget';

// План EXT1-3 (решения 0341, 0342): виджет для сайтов. Администратор задаёт адрес сайта и назначение "Продажи" на
// экране "Каналы > Чат на сайте" и берёт код вставки одной строкой. Сайт с этим кодом показывает кнопку, вкладки
// "Справка" и "Чат"; чат здоровается как отдел продаж. Посторонний сайт с тем же кодом получает пустую рамку
// (frame-ancestors). Сайты отдаёт сервер теста на 127.0.0.1: 127.0.0.1 и localhost это разные сайты, как в жизни.
// Идёт на ширине 360 px (phone) и 1280 px (desktop).

/** Свой адрес сайта у каждого проекта ширины: адрес сайта один на все виджеты, проекты идут одновременно. */
const PORTS: Record<string, number> = { phone: 3197, desktop: 3198, narrow: 3199 };
const FOREIGN_PORTS: Record<string, number> = { phone: 3201, desktop: 3202, narrow: 3203 };

const letters = () => Array.from({ length: 8 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

/**
 * Сайт с кодом вставки: настоящий сервер на 127.0.0.1 (ответ, подставленный браузером теста, Chromium считает
 * публичным адресом и закрывает ему загрузку с портала на localhost проверкой Local Network Access).
 */
async function serveSite(port: number, code: string): Promise<Server> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Сайт</title></head><body><h1>Сайт компании</h1>${code}</body></html>`);
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return server;
}

test('EXT1-3: адрес сайта и профиль на экране, код вставки работает на своём сайте и не работает на чужом', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const sitePort = PORTS[info.project.name] ?? 3200;
  const foreignPort = FOREIGN_PORTS[info.project.name] ?? 3204;
  const SITE = `http://127.0.0.1:${sitePort}`;
  const name = `Сайт продаж ${letters()}`;
  // Адрес сайта один на все виджеты: снимается с прежних прогонов.
  await dbRows(`delete from hdh_account_origins where origin = $1`, [SITE]);
  const [account] = await dbRows<{ account_id: string; embed_key: string }>(
    `insert into hdh_accounts (kind, name, webhook_key_hash, embed_key) values ('webchat_site', $1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), replace(gen_random_uuid()::text, '-', ''))
     returning account_id, embed_key`,
    [name],
  );
  const accountId = account!.account_id;
  const servers: Server[] = [];

  // Администратор: адрес сайта, назначение "Продажи", код вставки.
  const admin = await browser.newPage({ viewport: page.viewportSize() ?? undefined });
  try {
    await signInStaff(admin, staffAccount('admin'));
    await admin.goto('/ru/agent/settings/channels?tab=site');
    const card = admin.locator(`[data-site-widget="${name}"]`);
    await card.getByLabel('Адреса сайтов').fill(`${SITE}/`);
    await card.getByRole('button', { name: 'Сохранить адреса' }).click();
    await expect(admin.getByText('Адреса сайтов сохранены.')).toBeVisible();
    await expect(card.getByLabel('Адреса сайтов')).toHaveValue(SITE);
    await card.getByLabel('Назначение').selectOption({ label: 'Продажи' });
    await card.getByRole('button', { name: 'Сохранить профиль' }).click();
    await expect(admin.getByText('Профиль канала сохранён.')).toBeVisible();
    await expect(card.getByLabel('Назначение')).toHaveValue('sales');
    const code = (await card.locator('[data-site-widget-code] code').textContent()) ?? '';
    expect(code).toBe(`<script src="${HUB}/widget/v1/site-widget.js" data-key="${account!.embed_key}" async></script>`);

    // Свой сайт: кнопка, вкладка "Справка", вкладка "Чат" с приветствием продаж. Кнопка и панель лежат в закрытом
    // Shadow DOM: кнопку нажимаем мышью в правом нижнем углу, рамки находим среди фреймов страницы.
    servers.push(await serveSite(sitePort, code), await serveSite(foreignPort, code));
    await page.goto(`${SITE}/`);
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { SmartupSiteWidget?: unknown }).SmartupSiteWidget)).toBe('object');
    const viewport = page.viewportSize() as { width: number; height: number };
    await page.mouse.click(viewport.width - 40, viewport.height - 30);
    const help = await widgetFrame(page, '/embed/site-search');
    expect(help.url()).toBe(`${HUB}/ru/embed/site-search?key=${account!.embed_key}`);
    await expect(help.getByRole('combobox')).toBeVisible();
    // На телефоне панель на всю ширину экрана, на компьютере справа шириной 400 px (без рамки слева 1 px).
    const inner = await help.evaluate(() => window.innerWidth);
    if (viewport.width < 600) expect(inner).toBe(viewport.width);
    else expect(inner).toBeGreaterThanOrEqual(399);
    await page.evaluate(() => (window as unknown as { SmartupSiteWidget: { open(mode: string): void } }).SmartupSiteWidget.open('chat'));
    const chat = await widgetFrame(page, '/embed/site-chat');
    await expect(chat.getByText('Задайте вопрос о покупке и подключении Smartup.')).toBeVisible();
    await expect(chat.getByLabel('Как к вам обращаться')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await (await chat.frameElement()).isVisible())).toBe(false);

    // Чужой сайт с тем же кодом: браузер не показывает страницу справки в рамке (frame-ancestors).
    const foreign = await browser.newPage();
    try {
      const blocked = foreign.waitForEvent('console', { predicate: (m) => /frame-ancestors|Refused to frame/i.test(m.text()), timeout: 20_000 });
      await foreign.goto(`http://127.0.0.1:${foreignPort}/`);
      await expect.poll(() => foreign.evaluate(() => typeof (window as unknown as { SmartupSiteWidget?: unknown }).SmartupSiteWidget)).toBe('object');
      await foreign.evaluate(() => (window as unknown as { SmartupSiteWidget: { open(): void } }).SmartupSiteWidget.open());
      await blocked;
      const frame = foreign.frames().find((f) => f.url().includes('/embed/site-search'));
      if (frame) await expect(frame.getByRole('combobox')).toHaveCount(0);
    } finally {
      await foreign.close();
    }
  } finally {
    for (const server of servers) server.close();
    await admin.close();
    await dbRows(`delete from hdh_accounts where account_id = $1`, [accountId]);
  }
});
