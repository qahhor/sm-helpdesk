import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Сценарий S4 "Передача в разработку", ручной режим (ТЗ 7.9, FR-DEV-02, 05; план M8, задача 7): агент второй линии
// передаёт обращение в разработку, вводя номер и ссылку задачи; клиент видит статус "В разработке" и не видит ни
// номера, ни ссылки, ни названия задачи; агент отмечает задачу готовой и получает напоминание сообщить клиенту;
// обращение остаётся "В разработке". База браузерных тестов общая: номер задачи теста с меткой времени.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l2') });

// Тесты файла идут по очереди: очистка после одного не должна убрать задачу другого.
test.describe.configure({ mode: 'serial' });
const cleanup = async () => {
  await dbRows(`delete from hdw_dev_task_links where dev_task_id in (select dev_task_id from hdw_dev_tasks where external_id like 'E2E-%')`);
  await dbRows(`delete from hdw_dev_tasks where external_id like 'E2E-%'`);
};
test.beforeAll(cleanup);
test.afterEach(cleanup);

const resetLimits = () => dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%'`);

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
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('S4: вторая линия передаёт обращение в разработку; клиент видит только статус; задача закрыта: агенту напоминание, статус обращения прежний', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  const ref = `E2E-${stamp}`;
  const url = `https://tracker.smartup.example/tasks/${ref}`;
  const title = `Накладная не проводится при пустом складе ${stamp}`;
  const number = await clientTicket(browser, `Не проводится накладная ${stamp}`);

  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const details = page.getByRole('complementary', { name: 'Сведения об обращении' });
  const block = details.locator('[data-dev-task]');
  await expect(block).toContainText('Не передано');
  // Из "Нового" перехода в разработку нет: кнопки нет, пока обращение не взято в работу.
  await expect(block.getByRole('button', { name: 'Передать в разработку' })).toHaveCount(0);
  // "Взять себе" основной кнопкой в шапке обращения (решение 0300).
  await page.getByRole('main').getByRole('button', { name: 'Взять себе' }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();

  // Окно передачи: номер, ссылка, название. Открывается и заполняется с клавиатуры.
  const open = block.getByRole('button', { name: 'Передать в разработку' });
  await open.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Передать в разработку' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Передать', exact: true })).toBeDisabled();
  await dialog.getByLabel('Номер задачи').fill(ref);
  await dialog.getByLabel('Ссылка на задачу').fill(url);
  await dialog.getByLabel('Название задачи').fill(title);
  expect(await seriousAxe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Передать', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Обращение передано в разработку' })).toBeVisible();
  await expect(main(page).getByText('Обращение передано в разработку')).toBeVisible();

  // Блок задачи: номер обычной внешней ссылкой, название, статус задачи; статус обращения "В разработке".
  const link = block.getByRole('link', { name: `Задача ${ref}` });
  await expect(link).toHaveAttribute('href', url);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(block).toContainText(title);
  await expect(block).toContainText('Не начата');
  await expect(main(page).locator('[data-event="dev_task"]')).toContainText(`передано в разработку, задача ${ref}`);
  await expect(main(page).locator('[data-event="status"]').last()).toContainText('В работе > В разработке');
  expect(await dbRows(`select status from hdt_tickets where number = $1`, [number])).toEqual([{ status: 'in_development' }]);
  expect(await seriousAxe(page)).toEqual([]);

  // Клиент видит статус "В разработке" и не видит ни номера, ни ссылки, ни названия задачи.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main').getByText('В разработке').first()).toBeVisible();
  const html = await client.content();
  for (const secret of [ref, 'tracker.smartup.example', title, 'Задача разработки', 'передано в разработку']) expect(html).not.toContain(secret);
  await clientContext.close();

  // Агент отмечает задачу готовой и указывает версию. Форма статуса за раскрытием (HDW1, У8).
  await block.getByText('Изменить статус', { exact: true }).click();
  await block.getByLabel('Статус задачи', { exact: true }).selectOption({ label: 'Готова' });
  await block.getByLabel('Версия с исправлением').fill('5.14.2');
  await block.getByRole('button', { name: 'Сохранить статус' }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Статус задачи сохранён' })).toBeVisible();
  await expect(block).toContainText('Готова');
  await expect(block).toContainText('Версия: 5.14.2');
  await expect(main(page).locator('[data-event="dev_task"]').last()).toContainText(`Задача разработки ${ref} закрыта (Готова)`);
  // Обращение не решается само (FR-DEV-05): статус прежний.
  expect(await dbRows(`select status from hdt_tickets where number = $1`, [number])).toEqual([{ status: 'in_development' }]);
  await expect(main(page).getByText('В разработке').first()).toBeVisible();

  // Напоминание агенту в портале ведёт на обращение.
  await page.goto('/ru/agent/notifications');
  const notice = main(page).getByRole('link', { name: new RegExp(`Задача разработки закрыта: проверьте и сообщите клиенту\\. Обращение SUP-${number}`) });
  await expect(notice).toBeVisible();
  expect(await seriousAxe(page)).toEqual([]);
  await notice.click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}`));
  // Письмо исполнителю стоит в очереди исходящих, клиенту о закрытии задачи ничего не ушло.
  expect(
    await dbRows(`select o.template from hdn_outbox o join hdt_tickets t on t.ticket_id = o.ticket_id where t.number = $1 and o.template like '%dev_task%'`, [number]),
  ).toEqual([{ template: 'staff_dev_task_closed' }]);
});

test('вебхук таск-менеджера в ручном режиме не существует: 404 и для запроса с подписью', async ({ request }) => {
  // Браузерные тесты идут в ручном режиме (DEV_TRACKER не задан): адрес вебхука отвечает "не найдено".
  const response = await request.post('/api/webhooks/tracker', {
    data: { event: 'task.status_changed', ref: 'E2E-1', status: 'done' },
    headers: { 'x-tracker-timestamp': String(Math.floor(Date.now() / 1000)), 'x-tracker-signature': `sha256=${'0'.repeat(64)}` },
  });
  expect(response.status()).toBe(404);
  expect(response.headers()['content-type']).toContain('application/problem+json');
});

test('HDW1 Е: экран "Задачи разработки": вторая линия находит задачу, закрывает её с версией, исполнитель получает напоминание', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const ref = `E2E-${stamp}`;
  const number = await clientTicket(browser, `Задача со списка ${stamp}`);
  const [l2] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);
  // Обращение в разработке у второй линии, задача привязана: как после передачи со страницы обращения.
  await dbRows(`update hdt_tickets set status = 'in_development', queue = 'l2', assignee_id = $2 where number = $1`, [number, l2?.id]);
  const [task] = await dbRows<{ dev_task_id: string }>(`insert into hdw_dev_tasks (tracker, external_id, url, title) values ('manual', $1, $2, $3) returning dev_task_id`, [ref, `https://tracker.smartup.example/tasks/${ref}`, `Список задач ${stamp}`]);
  await dbRows(`insert into hdw_dev_task_links (org_id, dev_task_id, ticket_id) select org_id, $2, ticket_id from hdt_tickets where number = $1`, [number, task?.dev_task_id]);
  await dbRows(`delete from hdn_notifications where kind = 'dev_task_closed' and user_id = $1`, [l2?.id]);

  await page.goto('/ru/agent/dev-tasks');
  await page.getByLabel('Номер или название задачи').fill(ref);
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL(new RegExp(`q=${ref}`));
  const row = main(page).locator(`tr[data-dev-task-row="${ref}"]`);
  await expect(row).toContainText('Не начата');
  await expect(row).toContainText('обращений: 1');
  expect(await seriousAxe(page)).toEqual([]);
  await row.getByRole('link', { name: `Список задач ${stamp}` }).click();
  const panel = page.getByTestId('dev-panel');
  await expect(panel.getByRole('link', { name: `SUP-${number}` })).toBeVisible();
  await panel.getByRole('button', { name: 'Отвязать', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
  await panel.getByRole('link', { name: 'Закрыть', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('#dev-tasks-q')).toHaveValue(ref);
  await row.getByText('Изменить статус', { exact: true }).click();
  await row.getByLabel('Статус задачи', { exact: true }).selectOption({ label: 'Готова' });
  await row.getByLabel('Версия с исправлением').fill('5.14.3');
  await row.getByRole('button', { name: 'Сохранить' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Статус задачи сохранён' })).toBeVisible();
  // Отбор сохранился, строка показывает новый статус и версию.
  await expect(page).toHaveURL(new RegExp(`q=${ref}`));
  await expect(main(page).locator(`tr[data-dev-task-row="${ref}"]`)).toContainText('Готова');
  await expect(main(page).locator(`tr[data-dev-task-row="${ref}"]`)).toContainText('Версия: 5.14.3');
  expect(await dbRows(`select count(*)::int as n from hdn_notifications where kind = 'dev_task_closed' and user_id = $1`, [l2?.id])).toEqual([{ n: 1 }]);
  // Со страницы обращения ссылка "Все задачи разработки" ведёт сюда.
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await page.getByRole('complementary', { name: 'Сведения об обращении' }).getByRole('link', { name: 'Все задачи разработки' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/dev-tasks$/);
});
