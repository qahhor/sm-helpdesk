import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, type Frame, test } from '@playwright/test';
import { BUDGET_BYTES, sumScriptBytes } from '../../scripts/checks/budget-rules.mjs';
import { dbRows } from './helpers/db';
import { indexed, kbArticle, kbSection } from './helpers/kb-reader';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Главная виджета Smartup Web (план GAP1, пункт CR-3; решение 0523; идея Crisp): кнопка открывает главную, на ней
// открытое обращение, "Сообщить об ошибке" и поиск по справке; вкладки "Сообщить" на полосе больше нет.

test.beforeEach(blockThirdPartyCookies);

// axe прямо во фрейме: iframe лежит в Shadow DOM загрузчика (как widget-host.spec.ts).
const AXE_SOURCE = readFileSync(createRequire(createRequire(resolve('package.json')).resolve('@axe-core/playwright')).resolve('axe-core/axe.min.js'), 'utf8');
async function frameViolations(frame: Frame): Promise<string[]> {
  await frame.evaluate(AXE_SOURCE);
  const result = await frame.evaluate(() => (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact?: string }[] }> } }).axe.run());
  return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
}

const letters = () => Array.from({ length: 8 }, () => 'бвгджзклмнпрстфхцчш'[Math.floor(Math.random() * 19)]).join('');

test('кнопка открывает главную: открытое обращение, поиск по справке, "Сообщить об ошибке" ведёт в форму', async ({ page }, info) => {
  test.skip(!['desktop', 'phone'].includes(info.project.name));
  test.setTimeout(90_000);
  const word = letters();
  const section = await kbSection('clients', { ru: `Отгрузки ${word}` });
  const article = await kbArticle({ title: `Отгрузка ${word} со склада`, space: 'clients', section });
  await indexed(article);
  // Shadow DOM загрузчика закрыт: в тесте он открывается, чтобы нажать саму кнопку.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return attach.call(this, { ...init, mode: 'open' });
    };
  });
  const key = await useMockContextKeys();
  const persona = widgetPersona();
  await openHost(page, { key, persona });
  if (info.project.name === 'desktop') await page.getByRole('button', { name: 'Поддержка', exact: true }).click();
  else {
    // Ложная страница хозяина шире экрана телефона, плавающая кнопка за краем: вход через меню "Помощь" той же главной.
    await page.getByRole('button', { name: 'Помощь', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Справка' }).click();
  }
  const frame = await widgetFrame(page, '/ru/embed/help');
  await expect(frame.getByRole('heading', { name: 'Чем помочь?' })).toBeVisible();
  const tabs = frame.getByRole('navigation', { name: 'Разделы поддержки' });
  await expect(tabs.getByRole('button', { name: 'Главная' })).toHaveAttribute('aria-current', 'page');
  await expect(tabs.getByRole('button', { name: 'Сообщить', exact: true })).toHaveCount(0);

  // Обращение человека, ждущее его ответа: карточка на главной.
  const [user] = await dbRows<{ user_id: string }>(`select "userId" as user_id from auth.account where "accountId" = $1`, [persona.sub]);
  const [ticket] = await dbRows<{ number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     select m.org_id, m.user_id, 'question', 'minor', 'p3', 'private', $2, 'Не печатается накладная', 'ru', 'widget_web', 'waiting_customer'
       from hdu_memberships m where m.user_id = $1 and m.state = 'active' limit 1 returning number`,
    [user!.user_id, `Печать накладной ${word}`],
  );
  const number = Number(ticket!.number);
  await tabs.getByRole('button', { name: 'Мои обращения' }).click();
  await expect(frame.getByRole('heading', { name: 'Мои обращения' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Главная' }).click();
  await expect(frame.getByRole('heading', { name: 'Чем помочь?' })).toBeVisible();
  const card = frame.locator(`[data-home-ticket="${number}"]`);
  await expect(card).toContainText(`SUP-${number}`);
  await expect(card).toContainText(`Печать накладной ${word}`);
  await expect(card).toContainText('Ваш ход');
  expect(await frameViolations(frame)).toEqual([]);
  expect(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Поиск по справке: статья клиента находится и открывается на месте.
  await frame.getByLabel('Поиск по справке').fill(`отгрузка ${word}`);
  const found = frame.getByRole('region', { name: 'Найдено в справке' });
  await found.getByRole('button', { name: `Отгрузка ${word} со склада` }).click();
  await expect(frame.getByRole('heading', { name: `Отгрузка ${word} со склада` })).toBeFocused();
  await frame.getByRole('button', { name: 'К списку статей' }).click();
  await frame.getByLabel('Поиск по справке').fill(`${letters()}${letters()}`);
  await expect(frame.getByText('Ничего не нашёл. Напишите нам или сообщите об ошибке.')).toBeVisible();

  // Карточка открывает обращение, "Сообщить об ошибке" ведёт в форму.
  await card.click();
  await expect(frame.getByRole('heading', { name: `Печать накладной ${word}` })).toBeVisible();
  await tabs.getByRole('button', { name: 'Главная' }).click();
  await frame.getByRole('button', { name: 'Сообщить об ошибке' }).click();
  await expect(frame.getByRole('heading', { name: 'Сообщить об ошибке' })).toBeVisible();
});

test('главная виджета на телефоне загружает не больше 170 КБ скриптов', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'бюджет считается для телефона');
  const pending: Promise<{ url: string; resourceType: string; encodedBytes: number }>[] = [];
  page.on('requestfinished', (request) => {
    if (!request.frame().url().includes('/embed/')) return;
    pending.push(request.sizes().then((sizes) => ({ url: request.url(), resourceType: request.resourceType(), encodedBytes: sizes.responseBodySize })));
  });
  await openHost(page, { key: await useMockContextKeys(), persona: widgetPersona() });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(opts: { mode: string }): void } }).SmartupHub.open({ mode: 'help' }));
  const frame = await widgetFrame(page, '/ru/embed/help');
  await expect(frame.getByRole('heading', { name: 'Чем помочь?' })).toBeVisible();
  await frame.waitForLoadState('networkidle');
  const total = sumScriptBytes(await Promise.all(pending));
  console.log(`Скрипты главной виджета: ${Math.round(total / 1024)} КБ из ${Math.round(BUDGET_BYTES / 1024)} (${total} байт)`);
  expect(total).toBeGreaterThan(0);
  expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
});
