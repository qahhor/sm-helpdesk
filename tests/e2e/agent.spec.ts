import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, type Request, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { staffAccount, storageStateOf } from './helpers/staff';
import { NOTICE_TIMEOUT, openSettledTicket, ticketAction, waitTicketJobs } from './helpers/ticket-page';
import { chooseImpact } from './helpers/tickets';

// Рабочее место агента (план M3): очереди, обращение, действия. Проверяется на ноутбуке.
// Сотрудник первой линии из сохранённой сессии, клиент Алишер (ACME Trade) из своей.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

const resetLimits = () =>
  dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%' or code like 'ticket-reply:user:%' or code like 'ticket-action:user:%'`);

/** Обращение, как его создаёт клиент на портале. Возвращает номер. */
async function clientTicket(browser: Browser, description: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(description);
  await chooseImpact(page);
  await resetLimits();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

const main = (page: Page) => page.getByRole('main');
/** Меню шапки обращения ("Статус", "Ещё", "Решено"; решение 0300): раскрыть и вернуть его панель. */
const headerMenu = async (page: Page, name: 'status' | 'more' | 'resolve') => {
  const menu = main(page).locator(`[data-menu="${name}"]`);
  await menu.locator('summary').click();
  return menu;
};

test('очереди: новое обращение клиента в "Новых" со сроком, поиск по номеру, без серьёзных нарушений доступности', async ({ page, browser }) => {
  const description = `Очередь агента ${Date.now()}`;
  const number = await clientTicket(browser, description);
  await page.goto('/ru/agent');
  // В очереди есть обращения: подсказки "Начните с очередей" нет, в очередь ведёт карточка счётчика (UX8-б, Р-10).
  await main(page).locator('[data-queue="new"]').click();
  await expect(page).toHaveURL(/\/ru\/agent\/queues/);
  await expect(main(page).getByRole('link', { name: /^Новые/ })).toHaveAttribute('aria-current', 'page');
  await main(page).getByLabel('Поиск').fill(`SUP-${number}`);
  await main(page).getByRole('button', { name: 'Показать' }).click();
  const row = main(page).locator(`tr[data-number="${number}"]`);
  await expect(row).toContainText(description.slice(0, 20));
  await expect(row).toContainText('ACME Trade');
  // Срок показан текстом и цветом (UX-A-08): у нового обращения он ещё не нарушен.
  await expect(row.locator('[data-sla]')).toHaveAttribute('data-sla', /calm|soon/);
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Номер из другой очереди находится одним вводом: поиск продолжается во всех обращениях (FR-AG-10; аудит 06.12.2026, Р-1).
  await page.goto('/ru/agent/queues?queue=mine');
  await main(page).getByLabel('Поиск').fill(`SUP-${number}`);
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('queue') === 'all' && url.searchParams.get('from') === 'mine');
  await expect(main(page).locator('[data-searched-all]')).toContainText('ничего не нашлось');
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toContainText(description.slice(0, 20));
});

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
  await ticketAction(page, number, () => status.getByRole('button', { name: 'Ждём клиента', exact: true }).click());
  await expect(main(page).getByText('Пока страница была открыта, обращение изменилось')).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).getByText('новых сообщений: 1')).toBeVisible();
  expect((await dbRows(`select status from hdt_tickets where number = $1`, [number]))[0]).toEqual({ status: 'new' });
  // Страница уже свежая (итог действия перечитал её): повтор проходит. Живое обновление снова включено.
  await unfreeze?.();
  const again = await headerMenu(page, 'status');
  await ticketAction(page, number, () => again.getByRole('button', { name: 'Ждём клиента', exact: true }).click());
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
  const warning = main(page).getByRole('alert').filter({ hasText: 'Пока вы писали' });
  await expect(warning).toContainText('новых сообщений: 1', { timeout: NOTICE_TIMEOUT });
  await expect(main(page).locator('article:not([data-internal])').last()).not.toContainText('Ответ, написанный до сообщения клиента');
  await warning.getByRole('button', { name: 'Отправить всё равно' }).click();
  await expect(main(page).locator('article:not([data-internal])').last()).toContainText('Ответ, написанный до сообщения клиента', { timeout: NOTICE_TIMEOUT });
});

test('передача на вторую линию: кнопка неактивна без трёх полей, памятка с флажками, возврат с пояснением; клиент линий не видит', async ({ page, browser }) => {
  // Общая памятка для ошибок, как её вела вторая линия (care) на этапе 1. С вехи K4 памятки только читаются и
  // переносятся в регламенты (KB-54, решение 0237): памятка кладётся в базу, а экран показывает её без формы правки.
  const [careUser] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('care').email]);
  await dbRows(
    `insert into hdr_l1_playbooks (module_id, ticket_type, body, owner_id) values (null, 'bug', $1, $2)
     on conflict (module_id, ticket_type) do update set body = excluded.body, owner_id = excluded.owner_id`,
    ['- Уточнён период отчёта\n- Проверено на другом пользователе', careUser!.id],
  );
  const care = await browser.newContext({ storageState: storageStateOf('care') });
  const carePage = await care.newPage();
  await carePage.goto('/ru/agent/playbooks');
  await expect(carePage.getByRole('main')).toContainText('Проверено на другом пользователе');
  await expect(carePage.getByLabel('Пункты памятки')).toHaveCount(0);

  const number = await clientTicket(browser, `Передача ${Date.now()}`);
  await openSettledTicket(page, number);
  await page.getByRole('button', { name: 'Передать на вторую линию' }).click();
  const dialog = page.getByRole('dialog', { name: 'Передать на вторую линию' });
  const submit = dialog.getByRole('button', { name: 'Передать на вторую', exact: true });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Причина').selectOption({ label: 'Похоже на ошибку в продукте' });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Что уже проверено').fill('Период месяц, у другого пользователя отчёт строится');
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Что требуется от второй линии').fill('Проверить права на склады');
  await expect(submit).toBeEnabled();
  await expect(dialog).toContainText('Срок перед клиентом не меняется');
  await dialog.getByLabel('Уточнён период отчёта').check();
  await ticketAction(page, number, () => submit.click());
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение передано на вторую линию' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).locator('[data-event="queue"]')).toContainText('Проверено: Период месяц');
  const details = page.getByRole('complementary', { name: 'Сведения об обращении' });
  // Сведения парами InfoList (решение 0306): название в dt, значение в соседнем dd.
  await expect(details.locator('dt:text-is("Линия") + dd')).toHaveText('Вторая линия');
  await expect(details.locator('dt:text-is("Взять в работу до") + dd [data-pickup]')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Передать на вторую линию' })).toHaveCount(0);

  // Передача ставит фоновые задачи (уведомления, правила): страница care открывается после них.
  await openSettledTicket(carePage, number);
  // Возврат на первую линию в меню "Ещё" шапки (решение 0300).
  await (await headerMenu(carePage, 'more')).getByRole('button', { name: 'Вернуть на первую линию' }).click();
  const back = carePage.getByRole('dialog', { name: 'Вернуть на первую линию' });
  await expect(back.getByRole('button', { name: 'Вернуть', exact: true })).toBeDisabled();
  await back.getByLabel('Пояснение для первой линии').fill('Права в порядке, уточните склад у клиента');
  await ticketAction(carePage, number, () => back.getByRole('button', { name: 'Вернуть', exact: true }).click());
  await expect(carePage.getByRole('main').getByRole('status').filter({ hasText: 'Обращение возвращено на первую линию' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await care.close();

  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).not.toContainText(/линия|эскалац/i);
  await expect(client.getByRole('main')).not.toContainText('Права в порядке');
  await clientContext.close();
});

test('регламент первой линии (KB-54): опубликованный регламент модуля в окне передачи вместо памятки, со ссылкой на статью', async ({ page, browser }) => {
  test.setTimeout(150_000);
  // Свой модуль: регламент этого модуля не трогает общую памятку теста выше.
  const code = `e2e-reg-${Date.now().toString(36)}`;
  const moduleName = `Регламент ${code}`;
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, jsonb_build_object('ru', $2::text, 'uz', $2::text, 'en', $2::text))`, [code, moduleName]);
  const title = `Что проверить до передачи: ${code}`;

  // Регламент пишет и публикует care (уровень 4 во "Внутреннем"), "Коротко" пишет человек.
  const care = await browser.newContext({ storageState: storageStateOf('care') });
  const carePage = await care.newPage();
  await carePage.goto('/ru/agent/solutions/new');
  await carePage.getByLabel('Заголовок').fill(title);
  await carePage.getByLabel('Модуль').selectOption({ label: moduleName });
  await carePage.getByLabel('Вид статьи').selectOption('regulation');
  await carePage.getByRole('checkbox', { name: /Только через сотрудника/ }).check();
  await carePage.getByRole('button', { name: 'Создать' }).click();
  await expect(carePage).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(carePage.url())?.[1]);
  // Пункт регламента это элемент списка: из него окно передачи делает флажок.
  await carePage.locator('.doc-editor > p').first().click();
  await carePage.getByRole('toolbar', { name: 'Оформление текста' }).getByRole('button', { name: 'Список', exact: true }).click();
  await carePage.keyboard.type('Уточнён склад и период документа');
  await expect(carePage.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(carePage, number, 'Что проверить до передачи ошибки на вторую линию.');
  await carePage.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(carePage.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });

  // Привязка к модулю и типу на экране памяток.
  await carePage.goto('/ru/agent/playbooks');
  const bind = carePage.locator('form').filter({ has: carePage.getByRole('button', { name: 'Привязать' }) });
  await bind.getByLabel('Номер статьи').fill(String(number));
  await bind.getByLabel('Модуль').selectOption({ label: moduleName });
  await bind.getByLabel('Тип обращения').selectOption('bug');
  await bind.getByRole('button', { name: 'Привязать' }).click();
  await expect(carePage.getByRole('status').filter({ hasText: 'Регламент привязан' })).toBeVisible();
  await expect(carePage.getByTestId('regulations')).toContainText(title);
  await care.close();

  // Обращение этого модуля на первой линии: в окне передачи регламент, флажок из его пункта и ссылка на статью.
  const ticket = await clientTicket(browser, `Регламент ${code}`);
  await dbRows(`update hdt_tickets set module_id = (select module_id from hdr_product_modules where code = $1), type = 'bug' where number = $2`, [code, ticket]);
  await page.goto(`/ru/agent/tickets/SUP-${ticket}`);
  await page.getByRole('button', { name: 'Передать на вторую линию' }).click();
  const dialog = page.getByRole('dialog', { name: 'Передать на вторую линию' });
  await expect(dialog).toContainText(`Регламент первой линии: ${title}`);
  await expect(dialog.getByLabel('Уточнён склад и период документа')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Открыть регламент' })).toHaveAttribute('href', new RegExp(`/agent/solutions/${number}`));
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});

test('шаблоны: администратор добавляет, агент набирает "/код" и вставляет текст на языке обращения', async ({ page, browser }) => {
  const code = `e2e-${Date.now().toString(36)}`;
  const admin = await browser.newContext({ storageState: storageStateOf('admin') });
  const adminPage = await admin.newPage();
  await adminPage.goto('/ru/agent/settings/templates');
  const form = adminPage.locator('form').filter({ has: adminPage.getByRole('button', { name: 'Добавить шаблон' }) });
  await form.getByLabel('Код после "/"').fill(code);
  await form.getByLabel('Название').fill('Попросить снимок экрана');
  await form.getByLabel('Текст на русском').fill('Пришлите, пожалуйста, снимок экрана с ошибкой.');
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
  await field.press('Enter');
  await expect(field).toHaveValue('Добрый день! Пришлите, пожалуйста, снимок экрана с ошибкой.');
  await expect(list).toHaveCount(0);
});

test('объединение дублей: дубль закрыт со ссылкой, клиент видит основное и не может открыть дубль заново', async ({ page, browser }) => {
  const mainNumber = await clientTicket(browser, `Основное ${Date.now()}`);
  const dup = await clientTicket(browser, `Дубль ${Date.now()}`);
  await waitTicketJobs(mainNumber);
  await openSettledTicket(page, dup);
  await (await headerMenu(page, 'more')).getByRole('button', { name: 'Объединить с основным' }).click();
  const dialog = page.getByRole('dialog', { name: 'Объединить дубли' });
  await dialog.getByLabel('Номер основного обращения').fill(`SUP-${mainNumber}`);
  await ticketAction(page, dup, () => dialog.getByRole('button', { name: 'Объединить', exact: true }).click());
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение закрыто как дубль' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(page.getByRole('complementary', { name: 'Сведения об обращении' }).locator('[data-merged]')).toContainText(`SUP-${mainNumber}`);

  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${dup}`);
  await expect(client.locator('[data-merged]')).toContainText(`Обращение объединено с SUP-${mainNumber}`);
  await expect(client.getByRole('button', { name: 'Открыть снова' })).toHaveCount(0);
  await client.locator('[data-merged]').getByRole('link').click();
  await expect(client).toHaveURL(new RegExp(`/ru/tickets/SUP-${mainNumber}$`));
  await clientContext.close();
});

test('массовое назначение из очереди: итог по каждому обращению', async ({ page, browser }) => {
  const stamp = `Массовое ${Date.now()}`;
  const first = await clientTicket(browser, `${stamp} первое`);
  const second = await clientTicket(browser, `${stamp} второе`);
  await page.goto(`/ru/agent/queues?queue=all&q=${encodeURIComponent(stamp)}`);
  await main(page).getByLabel(`Выбрать SUP-${first}`).check();
  await main(page).getByLabel(`Выбрать SUP-${second}`).check();
  const bar = main(page).getByRole('form', { name: 'Действия с выбранными' });
  await bar.getByLabel('Действие').selectOption('assign');
  await bar.getByLabel('Исполнитель').selectOption({ label: 'Камила' });
  await bar.getByRole('button', { name: 'Применить к выбранным' }).click();
  await expect(bar.getByRole('status')).toContainText('Готово: 2');
  await expect(main(page).locator(`tr[data-number="${first}"]`)).toContainText('Камила');
  await expect(main(page).locator(`tr[data-number="${second}"]`)).toContainText('Камила');
});

test('обращение за клиента: организация, участник, клиент видит "создал сотрудник поддержки"', async ({ page, browser }) => {
  const description = `Звонок клиента ${Date.now()}: не печатаются накладные`;
  await page.goto('/ru/agent/queues');
  await page.getByRole('link', { name: 'Обращение за клиента' }).click();
  await main(page).getByLabel('Организация или участник').fill('ACME Trade');
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await main(page).getByRole('link', { name: 'ACME Trade' }).click();
  const author = main(page).getByLabel('От чьего имени');
  await author.selectOption((await author.locator('option', { hasText: 'Алишер' }).first().getAttribute('value')) ?? '');
  await main(page).getByLabel('Откуда пришло').selectOption('phone');
  // Приоритет и другие поля под "Подробнее" (план UX8, решение 7).
  await main(page).getByText('Подробнее', { exact: true }).click();
  await main(page).getByLabel('Приоритет').selectOption('p2');
  await main(page).getByLabel('Что случилось').fill('   ');
  await main(page).getByRole('button', { name: 'Создать обращение' }).click();
  await expect(main(page).getByRole('alert')).toBeVisible();
  await expect(main(page).getByLabel('Откуда пришло')).toHaveValue('phone');
  await expect(main(page).getByLabel('Приоритет')).toHaveValue('p2');
  await expect(main(page).getByLabel('Что случилось')).toHaveValue('   ');
  await main(page).getByLabel('Что случилось').fill(description);
  await main(page).getByRole('button', { name: 'Создать обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/tickets\/SUP-\d+\?done=created/);
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение создано' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Сведения об обращении' })).toContainText('создано сотрудником');
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);

  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText(description);
  await expect(client.getByRole('main')).toContainText('создал сотрудник поддержки');
  await clientContext.close();
});

const keysReady = (page: Page) => expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);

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
  await ticketAction(page, number, () => page.keyboard.press('Enter'));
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
  await composer.getByRole('button', { name: 'Отправить и к следующему' }).click();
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
  await expect(main(page).getByRole('status').filter({ hasText: 'Ответ отправлен' })).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'Палитра команд' }).getByRole('combobox').fill('Ждём');
  await page.keyboard.press('Enter');
  await expect(main(page).getByText('Ждём клиента', { exact: true }).first()).toBeVisible();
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
  await expect(main(page).locator('[data-queue-table] th[data-column="client"]')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${second}`);
  // Рядом с панелью таблица компактная: без колонок клиента и исполнителя.
  await expect(main(page).locator('[data-queue-table] th[data-column="client"]')).toHaveCount(0);
  await expect(main(page).locator(`tr[data-number="${second}"]`)).toHaveAttribute('data-selected', '');
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${first}`);
  // Нажатие на строку (не на номер) открывает её рядом; "Закрыть" убирает панель.
  await main(page).locator(`tr[data-number="${second}"] td`).nth(2).click();
  await expect(pane).toContainText(`SUP-${second}`);
  await pane.getByRole('link', { name: 'Закрыть' }).click();
  await expect(pane).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${second}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(pane).toBeHidden();
});

test('очереди по образцу "Список": отбор в адресе, сортировка в заголовке, строка итогов, карточки статусов (решение 0303)', async ({ page, browser }) => {
  const stamp = `Отбор ${Date.now()}`;
  const urgent = await clientTicket(browser, `${stamp} срочное`);
  const calm = await clientTicket(browser, `${stamp} обычное`);
  await dbRows(`update hdt_tickets set priority = 'p1' where number = $1`, [urgent]);
  await dbRows(`update hdt_tickets set priority = 'p4' where number = $1`, [calm]);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  const table = main(page).locator('[data-queue-table]');
  await expect(table.locator(`tr[data-number="${urgent}"]`)).toContainText(`SUP-${urgent}`);
  await expect(table.locator(`tr[data-number="${urgent}"] [data-priority="p1"]`)).toHaveText('P1');
  await expect(table.locator('[data-queue-summary]')).toContainText('Итого на странице: 2');
  await expect(table.locator('[data-queue-summary] [data-summary="priority"]')).toHaveText('P1: 1');
  // Отбор по приоритету: сервер отдаёт только P1, отбор в адресе страницы.
  await main(page).getByLabel('Приоритет').selectOption('p1');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('priority') === 'p1');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator(`tr[data-number="${urgent}"]`)).toBeVisible();
  // Отбор, по которому ничего нет: пустое состояние со сбросом, а не переход во все обращения.
  await main(page).getByLabel('Канал').selectOption('phone');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('channel') === 'phone' && url.searchParams.get('queue') === 'all');
  await expect(main(page).locator('[data-empty="no-results"]')).toBeVisible();
  await main(page).locator('[data-empty="no-results"]').getByRole('link', { name: 'Сбросить фильтры' }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has('priority') && !url.searchParams.has('channel') && !url.searchParams.has('q'));
  // Сортировка в заголовке: "Срок" сортирует по ближайшему сроку и отмечается aria-sort.
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await main(page).getByRole('columnheader', { name: 'Срок' }).getByRole('link').click();
  await expect(page).toHaveURL((url) => url.searchParams.get('sort') === 'sla');
  await expect(main(page).getByRole('columnheader', { name: 'Срок' })).toHaveAttribute('aria-sort', 'ascending');
  // Рабочая очередь: карточки статусов со счётчиками, карточка отбирает по статусу.
  await page.goto(`/ru/agent/queues?queue=new&q=${encodeURIComponent(stamp)}`);
  const counters = main(page).getByRole('group', { name: 'Обращения по статусам' });
  await expect(counters.locator('[data-counter="new"]')).toContainText('2');
  await counters.locator('[data-counter="new"]').click();
  await expect(page).toHaveURL((url) => url.searchParams.get('status') === 'new');
  await expect(counters.locator('[data-counter="new"]')).toHaveAttribute('aria-current', 'true');
  expect(await seriousViolations(page)).toEqual([]);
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

test('вернувшееся из отложенных помечено в очереди и на странице обращения (FR-AG-13)', async ({ page, browser }) => {
  const stamp = `Возврат из отложенных ${Date.now()}`;
  const number = await clientTicket(browser, stamp);
  await dbRows(`update hdt_tickets set snooze_returned_on = now() where number = $1`, [number]);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await expect(main(page).locator('[data-snooze-returned]')).toHaveText('вернулось из отложенных');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page).getByText('Вернулось из отложенных')).toBeVisible();
});

/** Нет прокрутки вбок: содержимое помещается в окно (UX-C-12 для рабочего места). */
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const seriousViolations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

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
