import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Рабочее место, UX8-а (план docs/archive/plans/UX8.md, решения 1, 2, 3; аудит удобства 06.12.2026, Р-2, Р-14, Р-5): правая
// колонка обращения по макету 8.4 (клиент, сроки, контекст видны без прокрутки на 1366x768, "Разработка" в конце),
// вставка решения в ответ заголовком и ссылкой, кнопка отправки заблокирована на время запроса.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');
const keysReady = (page: Page) => expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
const aside = (page: Page) => page.getByRole('complementary', { name: 'Сведения об обращении' });

test('правая колонка по макету 8.4: клиент, сроки и контекст видны без прокрутки на 1366x768, "Разработка" в конце', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Колонка UX8: накладная');
  // Контекст из Smartup приходит с виджета (план M6); здесь он записывается в обращение напрямую.
  await dbRows(`update hdt_tickets set context = $2::jsonb where number = $1`, [number, JSON.stringify({ moduleCode: 'anor.warehouse', version: '5.12', platform: 'Web', errorCode: 'ORA-20001' })]);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const side = aside(page);
  await expect(side).toBeVisible();

  // Разделы: "Сведения", "Подсказки", "Связи", "Разработка"; все открыты по умолчанию (решение 0300).
  await expect(side.locator('details[data-section] > summary h2')).toHaveText(['Сведения', 'Подсказки', 'Связи', 'Разработка']);
  await expect(side.locator('details[data-section]:not([open])')).toHaveCount(0);
  const details = side.locator('details[data-section="details"]');
  await expect(details.locator('[data-side-block] > h3')).toHaveText(['Клиент', 'Сроки', 'Контекст', 'Работа']);
  await expect(side.locator('details[data-section="development"] [data-side-block] > h3').first()).toHaveText('Задача разработки');

  // Контекст только для чтения, отдельным блоком; в "Работе" полей контекста нет.
  const context = details.locator('[data-ticket-context]');
  await expect(context.locator('dt:text-is("Версия Smartup") + dd')).toHaveText('5.12');
  await expect(context.locator('dt:text-is("Платформа") + dd')).toHaveText('Web');
  await expect(context.locator('dt:text-is("Код ошибки") + dd [data-context="errorCode"]')).toHaveText('ORA-20001');
  await expect(details.locator('[data-side-block]').filter({ has: page.getByRole('heading', { name: 'Работа', exact: true }) }).locator('[data-context]')).toHaveCount(0);

  // Без прокрутки: страница наверху, заголовки клиента, сроков и контекста и последняя строка контекста в окне.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  for (const name of ['Клиент', 'Сроки', 'Контекст']) await expect(details.getByRole('heading', { name, exact: true, level: 3 })).toBeInViewport({ ratio: 1 });
  await expect(context.locator('[data-context="errorCode"]')).toBeInViewport({ ratio: 1 });
  expect(await seriousAxe(page)).toEqual([]);
});

test('кнопка отправки на странице обращения заблокирована, пока идёт запрос', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Кнопка UX8: двойное нажатие');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await keysReady(page);
  const assigned = async () =>
    (
      await dbRows<{ n: number }>(
        `select count(*)::int as n from hdc_audit_log a join hdt_tickets t on a.object_id = t.ticket_id::text where t.number = $1 and a.action = 'ticket.assigned'`,
        [number],
      )
    )[0]?.n ?? 0;
  const before = await assigned();
  // Действие сервера задерживается: на это время кнопка должна быть заблокирована и помечена aria-busy.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/agent/tickets/SUP-${number}**`, async (route) => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action']) await held;
    await route.continue();
  });
  const take = main(page).getByRole('button', { name: 'Взять себе' });
  // Двойное нажатие уходит на сервер один раз (SubmitButton, решение 3 плана UX8).
  await take.dblclick();
  await expect(take).toBeDisabled();
  await expect(take).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  await page.unroute(`**/agent/tickets/SUP-${number}**`);
  // Действие прошло один раз: в журнале одна новая запись о назначении.
  expect(await assigned()).toBe(before + 1);
  expect(await seriousAxe(page)).toEqual([]);
});

test.describe('вставка решения', () => {
  test.use({ storageState: storageStateOf('l2') });

  const MODULE_CODE = 'e2e-ux8-insert';
  const word = () =>
    Array.from({ length: 7 }, () => 'бвгджзклмнпрстфхцчшщ'[Math.floor(Math.random() * 20)])
      .join('')
      .replace(/^./, (c) => c.toUpperCase());

  /** Решение для клиентов, опубликованное второй линией через редактор, с векторами индекса. */
  async function publishSolution(browser: Browser, title: string, step: string): Promise<number> {
    await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (UX8)", "uz": "Ombor (UX8)", "en": "Warehouse (UX8)"}') on conflict (code) do nothing`, [MODULE_CODE]);
    const context = await browser.newContext({ storageState: storageStateOf('l2') });
    const editor = await context.newPage();
    await editor.goto('/ru/agent/solutions/new');
    await editor.getByLabel('Заголовок').fill(title);
    await editor.getByLabel('Модуль').selectOption({ label: 'Склад (UX8)' });
    await editor.getByRole('button', { name: 'Создать' }).click();
    await expect(editor).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
    const number = Number(/solutions\/(\d+)/.exec(editor.url())?.[1]);
    await editor.locator('.doc-editor > p').first().click();
    await editor.keyboard.type('Накладная не проводится из-за остатка на складе.');
    await editor.locator('.doc-editor .node-step p').first().click();
    await editor.keyboard.type(step);
    await expect(editor.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
    await fillSummary(editor, number);
    await editor.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
    await expect(editor.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
    await context.close();
    await expect
      .poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents d join hdk_articles a on a.article_id = d.ref_id where a.number = $1`, [number]))[0]?.n, { timeout: 30_000 })
      .toBeGreaterThan(0);
    return number;
  }

  /** Обращение клиента ACME Trade в работе с темой, как у решения. */
  async function ticketWithTitle(title: string): Promise<number> {
    const [client] = await dbRows<{ user_id: string; org_id: string }>(
      `select m.user_id, m.org_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' and m.state = 'active' limit 1`,
    );
    if (!client) throw new Error('нет клиента ACME Trade');
    const [ticket] = await dbRows<{ number: string }>(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, module_id)
       values ($1, $2, 'bug', 'minor', 'p3', 'org', $3, 'Накладная не проводится', 'ru', 'portal', 'in_progress', (select module_id from hdr_product_modules where code = $4)) returning number`,
      [client.org_id, client.user_id, title, MODULE_CODE],
    );
    return Number(ticket!.number);
  }

  test('вставка решения даёт заголовок опубликованной версии и ссылку отдельной строкой, без шагов', async ({ page, browser }) => {
    test.setTimeout(150_000);
    const title = `Накладная ${word()} не проводится`;
    const step = 'Откройте Склад и пересчитайте остаток';
    const solution = await publishSolution(browser, title, step);
    const ticket = await ticketWithTitle(title);

    await page.goto(`/ru/agent/tickets/SUP-${ticket}`);
    const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
    await expect(composer).toHaveAttribute('data-ready', '');
    const item = page.getByTestId('related-solutions').locator(`[data-related="${solution}"]`);
    await expect(item.getByRole('link', { name: title })).toBeVisible();
    await item.getByRole('button', { name: 'Вставить ссылку в ответ' }).click();
    const reply = composer.getByLabel('Текст ответа');
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await expect(reply).toHaveValue(new RegExp(`^${escaped}\\nhttps?://\\S+/ru/help/a/${solution}-\\S+$`));
    expect(await reply.inputValue()).not.toContain(step);
    expect((await new AxeBuilder({ page }).include('[data-testid="related-solutions"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });

  // Веха CMP1-1, часть А (решение 0350): черновик ответа из решения без модели. Шаги дословно из опубликованной копии.
  test('"Ответ из решения" вставляет черновик: приветствие, заголовок, шаги решения по номерам, ссылку и вопрос', async ({ page, browser }) => {
    test.setTimeout(150_000);
    const title = `Остаток ${word()} не сходится`;
    const step = 'Откройте Склад и пересчитайте остаток';
    const solution = await publishSolution(browser, title, step);
    const ticket = await ticketWithTitle(title);

    await page.goto(`/ru/agent/tickets/SUP-${ticket}`);
    const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
    await expect(composer).toHaveAttribute('data-ready', '');
    const item = page.getByTestId('related-solutions').locator(`[data-related="${solution}"]`);
    await item.getByRole('button', { name: 'Ответ из решения' }).click();
    const reply = composer.getByLabel('Текст ответа');
    await expect(reply).toHaveValue(/^Здравствуйте! Похоже, вам поможет это решение\./);
    const value = await reply.inputValue();
    expect(value).toContain(title);
    expect(value).toMatch(new RegExp(`\\d+\\. ${step}`));
    expect(value).toMatch(new RegExp(`Решение целиком: https?://\\S+/ru/help/a/${solution}`));
    expect(value.endsWith('Напишите, пожалуйста, помогло ли это.')).toBe(true);
    // Черновик только в поле: сообщение клиенту не ушло.
    expect((await dbRows<{ n: number }>(`select count(*)::int as n from hdt_ticket_messages m join hdt_tickets t on t.ticket_id = m.ticket_id where t.number = $1 and m.author_type = 'staff'`, [ticket]))[0]?.n).toBe(0);
  });
});
