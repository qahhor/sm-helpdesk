import AxeBuilder from '@axe-core/playwright';
import { expect, type Request, test } from '@playwright/test';
import { clientTicket, headerMenu, main, resetLimits } from './helpers/agent-workplace';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { applyStatusNow, NOTICE_TIMEOUT, openSettledTicket, ticketAction, confirmReply } from './helpers/ticket-page';

// Рабочее место агента, страница обращения (план M3; FR-AG-02..05, 09, 14): открытие, затихание, действия, ответ и
// заметка, устаревшая страница, шаблоны, похожие.
// Разнесено из agent.spec.ts (разбор модуля hdt, план MR1, пункт Г). Проверяется на ноутбуке: сотрудник первой
// линии из сохранённой сессии, клиент Алишер (ACME Trade) из своей.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

test('обращение у сотрудника открывается из очереди; клиенту адрес рабочего места отвечает "не найдено"', async ({ page, browser }) => {
  const description = `Страница агента ${Date.now()}`;
  const number = await clientTicket(browser, description);
  await page.goto(`/ru/agent/queues?queue=all&q=SUP-${number}`);
  await main(page).getByRole('link', { name: `SUP-${number}`, exact: true }).click();
  // Ссылка из очереди несёт очередь и сортировку: по ним "Отправить и к следующему" (FR-AG-17).
  // Очередь "Все" по умолчанию идёт по последнему изменению: по сроку её не листают (волна 1, задача 2).
  await expect(page).toHaveURL((url) => url.pathname === `/ru/agent/tickets/SUP-${number}`
    && url.searchParams.get('queue') === 'all' && url.searchParams.get('sort') === 'updated'
    && url.searchParams.get('q') === `SUP-${number}`);
  await expect(main(page).locator('article').getByText(description)).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Сведения об обращении' })).toContainText('ACME Trade');
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Клиент по ссылке рабочего места: одинаковое "не найдено", без подсказки, что такой раздел есть.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  expect((await client.goto(`/ru/agent/tickets/SUP-${number}`))?.status()).toBe(404);
  expect((await client.goto('/ru/agent/queues'))?.status()).toBe(404);
  await clientContext.close();
});

test('открытая страница обращения затихает: без действия сотрудника не перечитывается по кругу (U1-3)', async ({ page: tab, browser }) => {
  // Проверка после U1-3: у обновления по потоку и поля ответа был один ключ, и после каждого перечитывания обновление
  // создавалось заново, снова спрашивало "изменилось ли" и снова перечитывало страницу: сеть не затихала.
  const number = await clientTicket(browser, `Тишина ${Date.now()}`);
  const path = `/ru/agent/tickets/SUP-${number}`;
  const checks: string[] = [];
  const refreshes: string[] = [];
  const started = Date.now();
  const onRequest = (request: Request) => {
    const url = new URL(request.url());
    const at = `+${Date.now() - started} мс ${url.search}`;
    if (url.searchParams.has('check')) checks.push(at);
    if (url.pathname === path && url.searchParams.has('_rsc')) refreshes.push(at);
  };
  tab.on('request', onRequest);
  await tab.goto(path);
  await expect(main(tab).getByRole('form', { name: 'Ответ по обращению' })).toHaveAttribute('data-ready', '');
  await tab.waitForTimeout(10_000);
  tab.off('request', onRequest);
  const elapsed = Date.now() - started;
  // Законные запросы за окно: перечитывание, если обращение изменили разбор и правила сразу после создания (до двух);
  // проверка "изменилось ли после показа" при каждом показе обновления (первый и после каждого перечитывания) и
  // запасной опрос раз в 5 секунд (live.ts, POLL_MS): под нагрузкой сервер отказывает потоку пределом три потока на
  // сотрудника, параллельные тесты входят тем же сотрудником. С ошибкой цикла перечитываний и проверок было больше
  // десяти: каждые 0,6 секунды.
  const pollMs = 5_000;
  const log = [`окно ${elapsed} мс`, 'проверки:', ...checks, 'перечитывания:', ...refreshes].join('\n');
  expect(refreshes.length, log).toBeLessThanOrEqual(2);
  expect(checks.length, log).toBeLessThanOrEqual(1 + refreshes.length + Math.floor(elapsed / pollMs));
});

test('действия агента: взять себе, подтвердить приоритет с причиной, ждать клиента, отложить; клиент видит только статус', async ({ page, browser }) => {
  const description = `Действия агента ${Date.now()}`;
  const number = await clientTicket(browser, description);
  await page.goto(`/ru/agent/tickets/SUP-${number}?queue=all&sort=sla&q=SUP-${number}`);
  const panel = page.getByRole('complementary', { name: 'Сведения об обращении' });
  // Основная кнопка шапки по ситуации (решение 0300): не моё обращение - "Взять себе", моё в работе - "Решено".
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  // Итог на той же странице без перехода (решение 0321): адрес с поиском очереди прежний.
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === `SUP-${number}`);
  await expect(main(page).getByText('В работе', { exact: true }).first()).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Взять себе' })).toHaveCount(0);
  await expect(main(page).locator('[data-menu="resolve"] summary')).toHaveText('Решено');

  // Другой приоритет просит причину (шаг подтверждения), без неё браузер не отправит; с причиной пишется в историю.
  await panel.getByLabel('Приоритет', { exact: true }).selectOption('p1');
  await panel.getByLabel('Причина').fill('Не проводятся накладные у всех агентов');
  await panel.getByRole('button', { name: 'Сменить приоритет' }).click();
  await expect(main(page).locator('[data-event="priority"]')).toContainText('Не проводятся накладные у всех агентов');
  await expect(panel.locator('[data-field="priority"] [role="status"]')).toHaveText('Сохранено');
  await expect(panel.getByLabel('Причина')).toHaveCount(0);

  // Статус меняется из меню "Статус" шапки: текущий виден меткой, в меню только переходы (аудит 06.12.2026, Р-3).
  const status = await headerMenu(page, 'status');
  await expect(status.getByRole('button', { name: 'В работе', exact: true })).toHaveCount(0);
  await status.getByRole('button', { name: 'Ждём клиента', exact: true }).click();
  await applyStatusNow(page);
  await expect(main(page).getByText('Ждём клиента', { exact: true }).first()).toBeVisible();
  await expect(panel).toContainText('на паузе, ждём клиента');

  // "Отложить" одним списком вариантов в меню "Ещё".
  let more = await headerMenu(page, 'more');
  await more.getByLabel('Отложить', { exact: true }).selectOption('hour');
  await more.getByRole('button', { name: 'Отложить', exact: true }).click();
  await expect(main(page)).toContainText('отложено до');
  more = await headerMenu(page, 'more');
  await more.getByRole('button', { name: 'Вернуть в очередь' }).click();
  await expect(main(page)).not.toContainText('отложено до');

  // Клиент видит смену статуса, но не приоритет, исполнителя и отложение.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText('Ждём вашего ответа');
  await expect(client.getByRole('main')).not.toContainText('Не проводятся накладные у всех агентов');
  await clientContext.close();
});

test('ответ и заметка: два режима, "Ждём ответа клиента", черновик с другого устройства; клиент видит "Поддержка Smartup" без заметки', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Ответ агента ${Date.now()}`);
  // Фоновый разбор нового обращения меняет его: заметка со страницы, открытой раньше, получала отказ "обращение изменилось".
  await openSettledTicket(page, number, { query: `?queue=all&sort=updated&q=SUP-${number}` });
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');

  await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await composer.getByLabel('Текст заметки').fill('Проверю логи сервера клиента');
  await composer.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(main(page).locator('[data-internal]')).toContainText('Проверю логи сервера клиента', { timeout: NOTICE_TIMEOUT });

  await composer.getByRole('radio', { name: 'Ответ клиенту' }).check();
  await composer.getByLabel('Текст ответа').fill('Пришлите, пожалуйста, снимок экрана с ошибкой');
  await composer.getByLabel('Ждём ответа клиента').check();
  await composer.getByRole('button', { name: 'Отправить', exact: true }).click();
  await confirmReply(page);
  await expect(main(page).getByText('Ждём клиента', { exact: true }).first()).toBeVisible();
  await expect(main(page).locator('article:not([data-internal])').last()).toContainText('Пришлите, пожалуйста, снимок экрана');
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Ответ отправлен' })).toBeVisible();
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === `SUP-${number}`);
  await expect(main(page).getByRole('link', { name: 'Очереди' })).toHaveAttribute('href', `/ru/agent/queues?queue=all&q=SUP-${number}`);

  // Черновик сохраняется на сервере и открывается на другом устройстве (новая сессия того же сотрудника).
  await composer.getByLabel('Текст ответа').fill('Черновик для другого устройства');
  await expect(composer.getByText('Черновик сохранён')).toBeVisible();
  const other = await browser.newContext({ storageState: storageStateOf('l1') });
  const second = await other.newPage();
  await second.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(second.getByRole('main').getByLabel('Текст ответа')).toHaveValue('Черновик для другого устройства');
  await other.close();

  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText('Поддержка Smartup');
  await expect(client.getByRole('main')).toContainText('Пришлите, пожалуйста, снимок экрана с ошибкой');
  await expect(client.getByRole('main')).not.toContainText('Проверю логи сервера клиента');
  await expect(client.getByRole('main')).not.toContainText('Азиз');
  await clientContext.close();
});

test('действие со старой страницы: клиент написал, смена статуса не выполняется и называет изменение (FR-AG-12)', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Старая страница ${Date.now()}`);
  // Страница должна остаться старой: живое обновление заморожено до открытия, иначе сигнал о сообщении клиента
  // перечитывал её раньше нажатия, и действие проходило (полные прогоны UX7, UX8).
  const unfreeze = await openSettledTicket(page, number, { freeze: true });
  await expect(main(page).locator('[data-menu="status"]')).toBeVisible();
  // Клиент дописал, пока у сотрудника была открыта страница.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Ответ', { exact: true }).fill('Подождите, ошибка осталась');
  await resetLimits();
  await client.getByRole('button', { name: 'Отправить', exact: true }).click();
  // Ждём ответа сервера: текст в поле ввода виден и до отправки, проверка всей страницы проходила сразу, и закрытие
  // окна клиента прерывало запрос (макрос тогда видел свежую страницу и выполнялся).
  await expect(client.getByRole('main').getByText('Ответ отправлен')).toBeVisible();
  await expect(client.getByRole('main').locator('article').filter({ hasText: 'Подождите, ошибка осталась' })).toBeVisible();
  await clientContext.close();
  // Сотрудник со старой страницы ставит "Ждём клиента": действие не выполняется, страница говорит почему.
  const status = await headerMenu(page, 'status');
  await ticketAction(page, number, async () => {
    await status.getByRole('button', { name: 'Ждём клиента', exact: true }).click();
    await applyStatusNow(page);
  });
  await expect(main(page).getByText('Пока страница была открыта, обращение изменилось')).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).getByText('новых сообщений: 1')).toBeVisible();
  expect((await dbRows(`select status from hdt_tickets where number = $1`, [number]))[0]).toEqual({ status: 'new' });
  // Страница уже свежая (итог действия перечитал её): повтор проходит. Живое обновление снова включено.
  await unfreeze?.();
  const again = await headerMenu(page, 'status');
  await ticketAction(page, number, async () => {
    await again.getByRole('button', { name: 'Ждём клиента', exact: true }).click();
    await applyStatusNow(page);
  });
  await expect(main(page).getByRole('status').filter({ hasText: 'Статус изменён' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).getByText('Ждём клиента', { exact: true }).first()).toBeVisible();
});

test('обращение изменилось, пока агент писал: ответ не ушёл, видно что изменилось, "Отправить всё равно" отправляет', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Изменилось ${Date.now()}`);
  // Страница остаётся старой до отправки: живое обновление заморожено до открытия (см. тест выше).
  await openSettledTicket(page, number, { freeze: true });
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await composer.getByLabel('Текст ответа').fill('Ответ, написанный до сообщения клиента');
  // Клиент дописал, пока агент печатал.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Ответ', { exact: true }).fill('Дополнение: ошибка только у одного агента');
  await resetLimits();
  await client.getByRole('button', { name: 'Отправить', exact: true }).click();
  // Ждём ответа сервера: текст в поле ввода виден и до отправки, проверка всей страницы проходила сразу, и закрытие
  // окна клиента прерывало запрос (макрос тогда видел свежую страницу и выполнялся).
  await expect(client.getByRole('main').getByText('Ответ отправлен')).toBeVisible();
  await expect(client.getByRole('main').locator('article').filter({ hasText: 'Дополнение: ошибка только у одного агента' })).toBeVisible();
  await clientContext.close();

  await composer.getByRole('button', { name: 'Отправить', exact: true }).click();
  await confirmReply(page);
  const warning = main(page).getByRole('alert').filter({ hasText: 'Пока вы писали' });
  await expect(warning).toContainText('новых сообщений: 1', { timeout: NOTICE_TIMEOUT });
  await expect(main(page).locator('article:not([data-internal])').last()).not.toContainText('Ответ, написанный до сообщения клиента');
  await warning.getByRole('button', { name: 'Отправить всё равно' }).click();
  await expect(main(page).locator('article:not([data-internal])').last()).toContainText('Ответ, написанный до сообщения клиента', { timeout: NOTICE_TIMEOUT });
});

test('шаблоны: администратор добавляет, агент набирает "/код" и вставляет текст на языке обращения', async ({ page, browser }) => {
  const code = `e2e-${Date.now().toString(36)}`;
  const admin = await browser.newContext({ storageState: storageStateOf('admin') });
  const adminPage = await admin.newPage();
  await adminPage.goto('/ru/agent/settings/templates/new');
  const form = adminPage.locator('form').filter({ has: adminPage.getByRole('button', { name: 'Добавить шаблон' }) });
  await form.getByLabel('Код после "/"').fill(code);
  await form.getByLabel('Название').fill('Попросить снимок экрана');
  await form.getByLabel('Текст на русском').fill('Пришлите, пожалуйста, снимок экрана с ошибкой.');
  // Переменная встаёт на место курсора, предпросмотр показывает пример, неизвестная не сохраняется (план HDR2, 1.4).
  await form.getByLabel('Текст на русском').press('End');
  await form.getByRole('button', { name: 'Вставить переменную' }).click();
  await adminPage.getByRole('menuitem', { name: 'Номер обращения' }).click();
  await expect(form.getByLabel('Текст на русском')).toHaveValue('Пришлите, пожалуйста, снимок экрана с ошибкой.{{ticket_number}}');
  await expect(form.locator('[data-template-preview]')).toContainText('ошибкой.SUP-1024');
  await form.getByLabel('Текст на русском').fill('Пришлите снимок {{ticket_nomer}}');
  await expect(form.getByText('Такой переменной нет: {{ticket_nomer}}')).toBeVisible();
  await form.getByLabel('Текст на русском').fill('Пришлите, пожалуйста, снимок экрана с ошибкой. {{ticket_number}}');
  await form.getByLabel('Текст на узбекском').fill('Iltimos, xato bilan ekran rasmini yuboring.');
  await form.getByRole('button', { name: 'Добавить шаблон' }).click();
  await expect(adminPage.getByRole('status').filter({ hasText: 'Шаблон сохранён' })).toBeVisible();
  await expect(adminPage.getByText(`/${code}`)).toBeVisible();
  await admin.close();

  const number = await clientTicket(browser, `Шаблон ${Date.now()}`);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  const field = composer.getByLabel('Текст ответа');
  await field.click();
  await field.pressSequentially(`Добрый день! /${code.slice(0, 8)}`);
  const list = composer.getByRole('listbox', { name: 'Шаблоны ответов' });
  await expect(list.getByRole('option', { name: new RegExp(code) })).toBeVisible();
  // Поле связано со списком подсказок (план HDR1, В; WCAG 4.1.2). Роль combobox у textarea не допускается (ARIA in
  // HTML), поэтому связь держат aria-autocomplete и aria-controls, а состав списка объявляет живая область.
  await expect(field).toHaveAttribute('aria-autocomplete', 'list');
  await expect(field).toHaveAttribute('aria-controls', 'composer-templates');
  await field.press('Enter');
  await expect(field).toHaveValue(`Добрый день! Пришлите, пожалуйста, снимок экрана с ошибкой. SUP-${number}`);
  await expect(list).toHaveCount(0);
  await expect(field).not.toHaveAttribute('aria-controls');
  // Поиск по названию кириллицей и озвученный пустой результат.
  await field.pressSequentially(' /Попросить сни');
  await expect(list).toHaveCount(0);
  await field.press('Backspace');
  await field.press('Backspace');
  await field.press('Backspace');
  await field.press('Backspace');
  await expect(list.getByRole('option', { name: new RegExp(code) })).toBeVisible();
  await field.pressSequentially('ничегоподобного');
  await expect(composer.getByRole('status').filter({ hasText: 'Шаблона с таким кодом или названием нет' })).toBeVisible();
});

test('обращение рядом со списком: последняя запись, если это заметка, помечена "Заметка" (M3, мелкое 8)', async ({ page, browser }) => {
  const stamp = `Заметка рядом ${Date.now()}`;
  const number = await clientTicket(browser, stamp);
  await dbRows(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source)
     select org_id, ticket_id, null, 'system', 'Только для сотрудников', true, 'email' from hdt_tickets where number = ${number}`,
  );
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}&open=${number}`);
  const pane = page.getByRole('complementary', { name: 'Обращение рядом со списком' });
  await expect(pane).toContainText('Только для сотрудников');
  await expect(pane.locator('[data-internal]')).toContainText('Заметка');
});

test('agent sees similar tickets by signature and opens one', async ({ page, browser }) => {
  // Похожие обращения (волна 9, задача 2; FR-AG-05): два обращения клиента с одной сигнатурой ошибки. Сигнатура
  // случайная: база браузерных тестов переживает прогоны, других обращений с ней нет.
  const older = await clientTicket(browser, `Похожее раньше ${Date.now()}`);
  const current = await clientTicket(browser, `Похожее сейчас ${Date.now()}`);
  const signature = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  await dbRows(`update hdt_tickets set error_signature = $1 where number = any($2)`, [signature, [older, current]]);
  await page.goto(`/ru/agent/tickets/SUP-${current}`);
  const block = page.getByTestId('similar-tickets');
  await expect(block.getByRole('heading', { name: 'Похожие обращения' })).toBeVisible();
  const row = block.getByRole('listitem').filter({ hasText: `SUP-${older}` });
  await expect(row).toContainText('та же ошибка');
  await expect(row).toContainText('своя организация');
  await expect(row).toContainText('ACME Trade');
  await expect(block).not.toContainText(`SUP-${current}`);
  await row.getByRole('link', { name: `SUP-${older}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${older}$`));
  await expect(page.getByTestId('similar-tickets').getByRole('link', { name: `SUP-${current}`, exact: true })).toBeVisible();
});
