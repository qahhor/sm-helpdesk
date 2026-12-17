import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { chooseImpact } from './helpers/tickets';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Что видит клиент об известной проблеме (ТЗ FR-KP-05, 08, 09, раздел 8.3; план M5c, задача 4): ошибка в Smartup с
// сигнатурой активной показанной проблемы даёт в панели виджета баннер вместо формы, "Меня это тоже затронуло"
// создаёт привязанное обращение; на портале баннер над формой нового обращения, в обращении блок проблемы, страница
// /problems. База браузерных тестов общая: прежние проблемы теста закрываются перед запуском.

test.beforeEach(blockThirdPartyCookies);
test.describe.configure({ mode: 'serial' });

const ERROR_CODE = 'ORA-20001';
const ERROR_TEXT = 'Накладная №1 от 01.01.2026 не проведена';
let key: string;
let problemNumber = 0;
let publicTitle = '';

const resetLimits = () => dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%' or code like 'problem-affected:%' or code like 'kb-suggest:%'`);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

async function signatureOfError(browser: Browser): Promise<string> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`Не проводится.\n${ERROR_CODE}: ${ERROR_TEXT}`);
  await chooseImpact(page);
  await resetLimits();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  const [row] = await dbRows<{ error_signature: string }>(`select error_signature from hdt_tickets where number = $1`, [number]);
  return row!.error_signature;
}

test.beforeAll(async ({ browser }, info) => {
  if (info.project.name !== 'desktop') return;
  key = await useMockContextKeys();
  // Прежние проблемы этого теста закрываются: сигнатура уникальна среди активных.
  await dbRows(`update hdp_problems set status = 'closed' where internal_title like 'E2E известная %' and status <> 'closed'`);
  const signature = await signatureOfError(browser);
  await dbRows(`update hdp_problems p set status = 'closed' from hdp_problem_signatures s where s.problem_id = p.problem_id and s.signature = $1 and p.status <> 'closed'`, [signature]);
  const stamp = Date.now();
  publicTitle = `Не проводятся накладные ${stamp}`;
  const [row] = await dbRows<{ problem_id: string; number: string }>(`insert into hdp_problems (internal_title, show_to_clients, status) values ($1, true, 'fixing') returning problem_id, number`, [`E2E известная ${stamp}`]);
  problemNumber = Number(row!.number);
  await dbRows(`insert into hdp_problem_translations (problem_id, locale, public_title, public_body) values ($1, 'ru', $2, 'После обновления накладные не проводятся. Исправляем.')`, [row!.problem_id, publicTitle]);
  await dbRows(`insert into hdp_problem_signatures (problem_id, signature) values ($1, $2)`, [row!.problem_id, signature]);
});

test('виджет: баннер вместо формы, "Меня это тоже затронуло" создаёт привязанное обращение, "У меня другая проблема" открывает форму', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон; ширины проверяет сам тест');
  await resetLimits();
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(([code, message]) => window.SmartupHub.reportError({ code, message }), [ERROR_CODE, 'Накладная №77 от 05.02.2026 не проведена']);
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
  const frame = await widgetFrame(page, '/ru/embed/report');
  const banner = frame.getByTestId('widget-known-problem');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Мы знаем об этой проблеме');
  await expect(banner).toContainText(publicTitle);
  await expect(banner).toContainText('Статус: исправляем');
  // Формы нет, пока клиент не сказал, что у него другая проблема.
  await expect(frame.getByLabel('Что вы делали перед ошибкой?')).toHaveCount(0);
  await banner.getByRole('button', { name: 'У меня другая проблема' }).click();
  await expect(frame.getByLabel('Что вы делали перед ошибкой?')).toBeVisible();

  // Новое открытие панели: баннер снова, нажатие создаёт обращение.
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(([code, message]) => window.SmartupHub.reportError({ code, message }), [ERROR_CODE, 'Накладная №78 от 05.02.2026 не проведена']);
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
  const again = await widgetFrame(page, '/ru/embed/report');
  await again.getByTestId('widget-known-problem').getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  await expect(again.getByTestId('widget-created')).toContainText(/Обращение SUP-\d+ создано/);
  const number = Number(/SUP-(\d+)/.exec((await again.getByTestId('widget-created').textContent()) ?? '')?.[1]);
  const [row] = await dbRows<{ type: string; impact: string; linked: boolean }>(
    `select t.type, t.impact, t.known_problem_id = p.problem_id as linked from hdt_tickets t, hdp_problems p where t.number = $1 and p.number = $2`,
    [number, problemNumber],
  );
  expect(row).toEqual({ type: 'bug', impact: 'major', linked: true });
});

test('портал: баннер над формой, нажатие ведёт в привязанное обращение с блоком проблемы; страница проблем', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон; ширины проверяет сам тест');
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await resetLimits();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`Опять не проводится.\n${ERROR_CODE}: Накладная №5 от 03.03.2026 не проведена`);
  const banner = page.getByTestId('known-problem-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(publicTitle);
  // Баннер стоит над полем описания, форма остаётся (решение 13).
  const bannerBox = await banner.boundingBox();
  const fieldBox = await page.getByLabel('Что случилось?').boundingBox();
  expect(bannerBox!.y).toBeLessThan(fieldBox!.y);
  expect(await fits(page)).toBe(true);
  expect(await seriousAxe(page)).toEqual([]);
  await resetLimits();
  await banner.getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const block = page.getByTestId('ticket-known-problem');
  await expect(block).toBeVisible();
  await expect(block).toContainText(publicTitle);
  await expect(block).not.toContainText('E2E известная');
  expect(await fits(page)).toBe(true);
  expect(await seriousAxe(page)).toEqual([]);

  for (const width of [1280, 768, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/ru/problems');
    await expect(page.getByTestId('public-problems')).toContainText(publicTitle);
    await expect(page.getByTestId('public-problems')).not.toContainText('E2E известная');
    expect(await fits(page), `ширина ${width}`).toBe(true);
  }
  expect(await seriousAxe(page)).toEqual([]);
  // Блок в обращении и баннер на узком экране тоже без прокрутки вбок.
  await page.goBack();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`${ERROR_CODE}: Накладная №6 от 03.03.2026 не проведена`);
  await expect(page.getByTestId('known-problem-banner')).toBeVisible();
  expect(await fits(page)).toBe(true);
  await context.close();
});

// Проверка интерфейса, второй проход (F1): кнопка баннера стояла в форме первой кнопкой отправки, и Enter в поле
// "Тема" отправлял "Меня это тоже затронуло" вместо обращения клиента: тема, тип и "Только я" пропадали.
test('портал: Enter в теме при показанном баннере отправляет обращение клиента, а не "Меня это тоже затронуло"', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон');
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await resetLimits();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`Вопрос про печать накладной.\n${ERROR_CODE}: Накладная №9 от 04.03.2026 не проведена`);
  await expect(page.getByTestId('known-problem-banner')).toBeVisible();
  await page.getByRole('group', { name: 'Тип' }).getByRole('radio', { name: 'Вопрос', exact: true }).check();
  await page.getByRole('radio', { name: 'Только я' }).check();
  const subject = `Своя тема при баннере ${Date.now()}`;
  await page.locator('#field-title').fill(subject);
  await chooseImpact(page);
  await page.locator('#field-title').press('Enter');
  // Ушло действие самой формы: страница нового обращения с темой клиента, а не уже созданного нажатием на баннер
  // (тот путь вёл на прежнее обращение с отметкой done=already_reported).
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(subject);
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  // done уходит из адреса после показа (решение 0565, п. 36): проверяется текст итога, а не адрес.
  await expect(page.getByText('Вы уже сообщили об этой проблеме', { exact: false })).toHaveCount(0);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  const [row] = await dbRows<{ title: string; type: string; visibility: string }>(`select title, type, visibility from hdt_tickets where number = $1`, [number]);
  expect(row).toEqual({ title: subject, type: 'question', visibility: 'private' });
  await context.close();
});

test('портал: кнопка баннера не участвует в неявной отправке формы', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон');
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`${ERROR_CODE}: Накладная №10 от 04.03.2026 не проведена`);
  const affected = page.getByTestId('known-problem-banner').getByRole('button', { name: 'Меня это тоже затронуло' });
  await expect(affected).toBeVisible();
  await expect(affected).toHaveAttribute('type', 'button');
  // Кнопка формы по умолчанию (первая кнопка отправки в разметке) создаёт обращение.
  await expect(page.locator('form[data-ready] button[type="submit"]').first()).toHaveText('Отправить обращение');
  await context.close();
});

// Решение владельца от 28.11.2026 (решение 0181, пункт 1): "Только я" в форме уходит в обращение, созданное нажатием
// на баннер. Тип и тема остаются от проблемы. Тест последний в файле: он отвязывает прежние обращения от проблемы,
// чтобы нажатие создало новое, а не привело к уже созданному.
test('портал: "Меня это тоже затронуло" при выбранном "Только я" создаёт личное обращение', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон');
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await dbRows(`update hdt_tickets set known_problem_id = null where known_problem_id = (select problem_id from hdp_problems where number = $1)`, [problemNumber]);
  await resetLimits();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`Не проводится у меня.\n${ERROR_CODE}: Накладная №11 от 05.03.2026 не проведена`);
  const banner = page.getByTestId('known-problem-banner');
  await expect(banner).toBeVisible();
  // Баннер и подсказки решений приходят одним ответом. Опубликованное решение похожей темы (их оставляют другие
  // тесты, например agent-ux8 "Накладная ... не проводится") сворачивает поля формы: клиент раскрывает их "Не помогло".
  const notHelped = page.getByRole('button', { name: 'Не помогло' });
  if (await notHelped.isVisible()) await notHelped.click();
  await page.getByRole('group', { name: 'Тип' }).getByRole('radio', { name: 'Вопрос', exact: true }).check();
  await page.getByRole('radio', { name: 'Только я' }).check();
  await resetLimits();
  await banner.getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  // Создано новое обращение, а не открыто прежнее (тот путь оставляет в адресе done=already_reported).
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  await expect(page.getByTestId('ticket-known-problem')).toContainText(publicTitle);
  // done уходит из адреса после показа (решение 0565, п. 36): проверяется текст итога, а не адрес.
  await expect(page.getByText('Вы уже сообщили об этой проблеме', { exact: false })).toHaveCount(0);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  const [row] = await dbRows<{ title: string; type: string; visibility: string; linked: boolean }>(
    `select title, type, visibility, known_problem_id is not null as linked from hdt_tickets where number = $1`,
    [number],
  );
  expect(row).toEqual({ title: publicTitle, type: 'bug', visibility: 'private', linked: true });
  await context.close();
});

// План HDP1, Ж, Б3 (ответ владельца на вопрос 3): "Меня это тоже затронуло" на странице проблем у активной проблемы
// создаёт обращение или ведёт в уже созданное; второе нажатие ведёт в то же обращение.
test('страница проблем: "Меня это тоже затронуло" ведёт в привязанное обращение, второе нажатие в то же', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна общая проблема на прогон');
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await resetLimits();
  await page.goto('/ru/problems');
  const card = page.locator(`#problem-${problemNumber}`);
  await expect(card.getByText('Создадим обращение', { exact: false })).toBeVisible();
  await card.getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const first = /SUP-(\d+)/.exec(page.url())?.[1];
  const [row] = await dbRows<{ problem: string }>(`select p.number as problem from hdt_tickets t join hdp_problems p on p.problem_id = t.known_problem_id where t.number = $1`, [first]);
  expect(Number(row!.problem)).toBe(problemNumber);
  await page.goto('/ru/problems');
  await page.locator(`#problem-${problemNumber}`).getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  // Итог показывается на странице, а done уходит из адреса после показа (решение 0565, п. 36).
  await expect(page).toHaveURL(new RegExp(`/ru/tickets/SUP-${first}(\\?|$)`));
  await expect(page.getByText('Вы уже сообщили об этой проблеме', { exact: false })).toBeVisible();
  await context.close();
});
