import { expect, test } from '@playwright/test';
import { clientTicket, keysReady, main, noSideScroll, resetLimits, seriousViolations } from './helpers/agent-workplace';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { applyStatusNow, NOTICE_TIMEOUT, openSettledTicket, ticketAction, waitTicketJobs, confirmReply } from './helpers/ticket-page';

// Рабочее место агента, клавиатура и раскладка (FR-AG-15, 16, UX-A-01; приёмка M3, сценарий S3): палитра, "Отправить
// и к следующему", цикл без мыши, широкий экран.
// Разнесено из agent.spec.ts (разбор модуля hdt, план MR1, пункт Г). Проверяется на ноутбуке: сотрудник первой
// линии из сохранённой сессии, клиент Алишер (ACME Trade) из своей.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

test('палитра открывает обращение по номеру и меняет статус', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Палитра ${Date.now()}`);
  await waitTicketJobs(number);
  await page.goto('/ru/agent/queues');
  await keysReady(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Палитра команд' });
  await palette.getByRole('combobox', { name: 'Команда или номер обращения' }).fill(`SUP-${number}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}$`));
  await keysReady(page);
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('Ждём');
  await expect(palette.getByRole('option', { name: /Статус: Ждём клиента/ })).toBeVisible();
  await ticketAction(page, number, async () => {
    await page.keyboard.press('Enter');
    await applyStatusNow(page);
  });
  await expect(main(page).getByRole('status').filter({ hasText: 'Статус изменён' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).getByText('Ждём клиента', { exact: true }).first()).toBeVisible();
});

test('"Отправить и к следующему" открывает следующее обращение очереди', async ({ page, browser }) => {
  const first = await clientTicket(browser, `Следующее A ${Date.now()}`);
  const second = await clientTicket(browser, `Следующее B ${Date.now()}`);
  // Оба у меня; в "Моих" по последнему изменению второе выше первого.
  for (const number of [first, second]) {
    await openSettledTicket(page, number);
    await ticketAction(page, number, () => main(page).getByRole('button', { name: 'Взять себе' }).click());
    await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  }
  await page.goto(`/ru/agent/tickets/SUP-${second}?queue=mine&sort=updated`);
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await composer.getByLabel('Текст ответа').fill('Готово, проверьте, пожалуйста');
  await composer.getByLabel('Варианты отправки').click();
  await composer.getByRole('button', { name: 'Отправить и к следующему' }).click();
  await confirmReply(page);
  // Переход на другое обращение той же очереди с теми же параметрами. Какое именно следующее, проверяет
  // интеграционный тест: в "Моих" этого сотрудника параллельно работают другие браузерные тесты.
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-(?!${second}\\b)\\d+\\?queue=mine&sort=updated$`));
});

test('цикл S3 с клавиатуры без мыши', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Клавиатура ${Date.now()}`);
  await page.goto(`/ru/agent/queues?queue=all&q=SUP-${number}`);
  await keysReady(page);
  await page.keyboard.press('ArrowDown');
  await expect(main(page).locator(`tr[data-number="${number}"] [data-row-link]`)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}\\?queue=all`));
  await keysReady(page);
  await page.keyboard.press('t');
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('r');
  await expect(main(page).getByLabel('Текст ответа')).toBeFocused();
  await page.keyboard.type('Посмотрели, пришлите снимок экрана');
  await page.keyboard.press('Control+Enter');
  // Ответ клиенту после подтверждения (план U2, шаг U2-4г): кнопка "Отправить" окна в фокусе, Enter отправляет.
  await expect(page.getByRole('dialog', { name: /Отправить ответ клиенту/ }).getByRole('button', { name: 'Отправить', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main(page).getByRole('status').filter({ hasText: 'Ответ отправлен' })).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'Палитра команд' }).getByRole('combobox').fill('Ждём');
  await page.keyboard.press('Enter');
  // Смена статуса через 8 с с "Отменить" в фокусе (решение 0384): Tab к "Применить сейчас", Enter отправляет сразу.
  const pending = main(page).locator('[data-pending-action]');
  await expect(pending.getByRole('button', { name: 'Отменить' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(pending.getByRole('button', { name: 'Применить сейчас' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main(page).getByRole('status').filter({ hasText: 'Статус изменён' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await keysReady(page);
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('dialog', { name: 'Клавиши рабочего места' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Клиент отвечает: обращение возвращается в работу (S3, шаг 5).
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Ответ', { exact: true }).fill('Вот снимок');
  await resetLimits();
  await client.getByRole('button', { name: 'Отправить', exact: true }).click();
  // Ждём ответа сервера: текст в поле черновика ещё не значит, что ответ сохранён, а закрытие окна прервало бы запрос.
  await expect(client.getByRole('main').getByText('Ответ отправлен')).toBeVisible();
  await expect(client.getByRole('main').locator('article').filter({ hasText: 'Вот снимок' })).toBeVisible();
  await clientContext.close();
  await page.reload();
  await expect(main(page).getByText('В работе', { exact: true }).first()).toBeVisible();
});

test('на широком экране список и обращение рядом, стрелка открывает соседнее (UX-A-01)', async ({ page, browser }) => {
  const stamp = `Рядом ${Date.now()}`;
  const first = await clientTicket(browser, `${stamp} одно`);
  const second = await clientTicket(browser, `${stamp} другое`);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await keysReady(page);
  const pane = page.getByRole('complementary', { name: 'Обращение рядом со списком' });
  // Пустой колонки предпросмотра нет: таблица во всю ширину, панель появляется по выбору строки (решение 0303).
  await expect(pane).toHaveCount(0);
  await expect(main(page).locator('[data-queue-table] th[data-column="assignee"]')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${second}`);
  // Рядом с панелью таблица компактная: без колонок клиента и исполнителя.
  await expect(main(page).locator('[data-queue-table] th[data-column="assignee"]')).toHaveCount(0);
  await expect(main(page).locator(`tr[data-number="${second}"]`)).toHaveAttribute('data-selected', '');
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${first}`);
  // Нажатие на строку (не на номер) открывает её рядом; "Закрыть" убирает панель.
  await main(page).locator(`tr[data-number="${second}"] td`).nth(3).click();
  await expect(pane).toContainText(`SUP-${second}`);
  await pane.getByRole('link', { name: 'Закрыть' }).click();
  await expect(pane).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${second}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(pane).toBeHidden();
});

test('приёмка M3, сценарий S3: очередь по сроку, взять, приоритет с причиной, заметка, ответ с ожиданием, клиент вернул в работу', async ({ page, browser }) => {
  const description = `S3 ${Date.now()}: не формируется отчёт по остаткам`;
  const number = await clientTicket(browser, description);
  const ticketRow = async () =>
    (
      await dbRows<{ status: string; sla_paused_on: Date | null; sla_paused_minutes: number; resolution_due_on: Date }>(
        `select status, sla_paused_on, sla_paused_minutes, resolution_due_on from hdt_tickets where number = $1`,
        [number],
      )
    )[0];

  // 1. Очередь "Новые" отсортирована по сроку: обращение в ней со сроком.
  await page.goto(`/ru/agent/queues?queue=new&q=SUP-${number}`);
  await expect(main(page).locator(`tr[data-number="${number}"] [data-sla]`)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await main(page).locator(`tr[data-number="${number}"] [data-row-link]`).click();

  // 2. Берёт в работу, уточняет приоритет с причиной.
  const panel = page.getByRole('complementary', { name: 'Сведения об обращении' });
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  // Другой приоритет просит причину (решение 0284): шаг подтверждения у поля без кнопки "Применить" (решение 0300).
  await panel.getByLabel('Приоритет', { exact: true }).selectOption('p3');
  await panel.getByLabel('Причина').fill('Отчёт нужен для закрытия месяца');
  await panel.getByRole('button', { name: 'Сменить приоритет' }).click();
  await expect(main(page).locator('[data-event="priority"]')).toContainText('Отчёт нужен для закрытия месяца');

  // 3. Заметка коллегам и ответ клиенту с "Ждём ответа клиента" (4: срок решения на паузе).
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await composer.getByLabel('Текст заметки').fill('Похоже на фильтр по складам, проверю права');
  await composer.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(main(page).locator('[data-internal]')).toContainText('Похоже на фильтр по складам');
  await composer.getByRole('radio', { name: 'Ответ клиенту' }).check();
  await composer.getByLabel('Текст ответа').fill('Уточните, пожалуйста, какой склад выбран в отчёте');
  await composer.getByLabel('Ждём ответа клиента').check();
  await composer.getByRole('button', { name: 'Отправить', exact: true }).click();
  await confirmReply(page);
  await expect(panel).toContainText('на паузе, ждём клиента');
  const paused = await ticketRow();
  expect(paused?.status).toBe('waiting_customer');
  expect(paused?.sla_paused_on).not.toBeNull();
  expect(await seriousViolations(page)).toEqual([]);

  // 5. Клиент отвечает на портале: обращение возвращается в работу, пауза учтена в сроке. Заметку клиент не видит.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText('Ждём вашего ответа');
  await expect(client.getByRole('main')).toContainText('Поддержка Smartup');
  await expect(client.getByRole('main')).not.toContainText('Похоже на фильтр по складам');
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Ответ', { exact: true }).fill('Склад "Основной"');
  await resetLimits();
  await client.getByRole('button', { name: 'Отправить', exact: true }).click();
  // Ответ принят сервером: он появился в переписке. Текст в поле ввода виден и до отправки, поэтому проверка всей
  // страницы проходила сразу, и контекст клиента закрывался раньше, чем запрос доходил до сервера.
  await expect(client.getByRole('main').locator('article', { hasText: 'Склад "Основной"' })).toBeVisible();
  await clientContext.close();
  await expect.poll(async () => (await ticketRow())?.sla_paused_on === null, { timeout: 15_000 }).toBe(true);
  const resumed = await ticketRow();
  expect(resumed?.status).toBe('in_progress');
  expect(resumed?.resolution_due_on.getTime()).toBeGreaterThanOrEqual(paused?.resolution_due_on.getTime() ?? 0);
  await page.reload();
  await expect(main(page).getByText('В работе', { exact: true }).first()).toBeVisible();

  // Ширина ноутбука при масштабе 200%: окно вдвое уже в точках CSS, прокрутки вбок нет.
  await page.setViewportSize({ width: 640, height: 400 });
  expect(await noSideScroll(page)).toBe(true);
  await page.goto('/ru/agent/queues?queue=all');
  expect(await noSideScroll(page)).toBe(true);
});
