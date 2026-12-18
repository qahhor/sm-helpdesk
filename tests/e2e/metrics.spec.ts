import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { waitTicketJobs } from './helpers/ticket-page';
import { chooseImpact } from './helpers/tickets';
import { openStaffSection } from './helpers/staff-nav';

// Показатели (FR-MET-01, 03, 04, 07, 10; план M8, задача 9, решения 14-16): сотрудник открывает страницу и меняет
// период, Customer Care скачивает срез по организациям и пишет заметку о разборе низкой оценки, первая линия
// выгрузку не получает. Проверяется на ноутбуке.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const resetLimits = () =>
  dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%' or code like 'ticket-reply:user:%' or code like 'ticket-action:user:%' or code like 'metrics-export:user:%'`);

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
const stat = (page: Page, id: string) => main(page).locator(`[data-stat="${id}"] dd`).first();
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// Подразделы показателей в левой колонке (U1-5, решение 0305): у каждого свой адрес.
const sectionsNav = (page: Page) => main(page).getByRole('navigation', { name: 'Разделы показателей' });

test.describe('первая линия', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('сотрудник открывает показатели из меню, видит числа и меняет период', async ({ page, browser }) => {
    await clientTicket(browser, `Обращение для показателей ${Date.now()}`);
    await page.goto('/ru/agent');
    await openStaffSection(page, 'Аналитика', 'Показатели');
    await expect(page).toHaveURL(/\/ru\/agent\/metrics$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Показатели');
    // Без выбора показаны 30 дней: в них есть только что созданное обращение.
    await expect(main(page).getByLabel('Период')).toHaveValue('30');
    const created30 = Number((await stat(page, 'created').innerText()).replace(/\D/g, ''));
    expect(created30).toBeGreaterThan(0);
    // Рядом с созданными: завершённые за период, когда бы ни созданы (FR-MET-01).
    await expect(main(page).locator('[data-stat="finished"]')).toContainText('Завершено за период');
    await expect(stat(page, 'finished')).toHaveText(/^[\d\s]+$/);
    // Обзор: шесть главных чисел, текущий подраздел отмечен в колонке.
    await expect(main(page).locator('[data-stat]')).toHaveCount(6);
    await expect(sectionsNav(page).getByRole('link', { name: 'Обзор' })).toHaveAttribute('aria-current', 'page');
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    // Линии и сроки: период переносится в ссылку колонки.
    await sectionsNav(page).getByRole('link', { name: 'Линии и сроки' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/metrics\/lines$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Линии и сроки');
    // Линии с вехи M5b: AI-помощник, первая, вторая, разработка (FR-LINE-08); с EXT1-5 ещё продажи (решение 0348).
    await expect(main(page).locator('[data-block="lines"] tbody tr')).toHaveCount(5);
    // Среза по организациям и выгрузки у первой линии нет (решение 14).
    await expect(main(page).locator('[data-breakdown]')).toHaveCount(0);
    await expect(main(page).locator('[data-block="export"]')).toHaveCount(0);
    // Каналы FR-MET-10 (план M6, задача 8): портал, виджет, почта, созданные сотрудником, с вехи C0 мессенджеры и чат,
    // телефон; всегда в этом порядке.
    await sectionsNav(page).getByRole('link', { name: 'Каналы' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/metrics\/channels$/);
    await expect(main(page).locator('[data-block="sources"] tr[data-source="portal"]')).toBeVisible();
    await expect(main(page).locator('[data-block="channels"] tbody tr')).toHaveText([/^Портал/, /^Виджет/, /^Почта/, /^Создано сотрудником/, /^Мессенджеры и чат/, /^Телефон/]);
    await expect(main(page).locator('[data-block="export"]')).toHaveCount(0);
    // Показатели AI-помощника (FR-MET-06, план M5b, задача 10).
    await sectionsNav(page).getByRole('link', { name: 'AI и Тез' }).click();
    await expect(main(page).locator('[data-block="assistant"] [data-stat="ai-resolved"]')).toBeVisible();
    await expect(main(page).locator('[data-block="assistant"] [data-stat="ai-spend"]')).toBeVisible();
    // HDA2, У13: расход подписан месяцем (он не за период), от отмеченных ответов переход к разбору.
    const parts = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'Asia/Tashkent' }).formatToParts(new Date());
    const month = `${parts.find((p) => p.type === 'month')!.value} ${parts.find((p) => p.type === 'year')!.value}`;
    await expect(main(page).locator('[data-stat="ai-spend"]')).toContainText(`За ${month}`);
    await main(page).locator('[data-stat="ai-flagged"]').getByRole('link', { name: 'К разбору ответов' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/ai-review$/);
    await page.goto('/ru/agent/metrics');

    // Точное имя (долг W14, находка 3): в общей базе повторного прогона любая таблица страницы длиннее десяти строк
    // даёт вторую кнопку "Показать все строки: N", и поиск по части имени находил две кнопки.
    const show = main(page).getByRole('button', { name: 'Показать', exact: true });
    await main(page).getByLabel('Период').selectOption('7');
    await show.click();
    await expect(page).toHaveURL(/period=7/);
    await expect(main(page).getByLabel('Период')).toHaveValue('7');
    const created7 = Number((await stat(page, 'created').innerText()).replace(/\D/g, ''));
    expect(created7).toBeGreaterThan(0);
    // Неделя входит в 30 дней. Соседние тесты создают обращения, поэтому 30 дней читаются заново после недели.
    await main(page).getByLabel('Период').selectOption('30');
    await show.click();
    await expect(page).toHaveURL(/period=30/);
    expect(Number((await stat(page, 'created').innerText()).replace(/\D/g, ''))).toBeGreaterThanOrEqual(created7);

    // Свой период без обращений: пустое состояние вместо нулей.
    await page.goto('/ru/agent/metrics?period=custom&from=2020-01-01&to=2020-01-07');
    await expect(main(page).getByRole('heading', { name: 'За этот период обращений нет' })).toBeVisible();
    await expect(main(page).locator('[data-stat]')).toHaveCount(0);
    // Негодный период: предупреждение и последние 30 дней.
    await page.goto('/ru/agent/metrics?period=custom&from=2020-01-01&to=2026-01-07');
    await expect(main(page).getByRole('alert')).toContainText('Период задан неверно');
    await expect(main(page).getByLabel('Период')).toHaveValue('30');

    // Ширина 1100: страница не прокручивается вбок. Упрощённый вид 360: содержимое страницы не шире экрана
    // (сама верхняя панель рабочего места на 360 шире экрана на всех страницах, это не часть этой задачи).
    await page.goto('/ru/agent/metrics');
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(stat(page, 'created')).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(stat(page, 'created')).toBeVisible();
    expect(await page.evaluate(() => { const content = document.querySelector('main') as HTMLElement; return content.scrollWidth <= content.clientWidth && content.getBoundingClientRect().right <= window.innerWidth; })).toBe(true);
  });

  test('первая линия получает 403 на адресе выгрузки, без входа ответ 401', async ({ page, browser }) => {
    await resetLimits();
    const response = await page.request.get('/ru/agent/metrics/export?report=orgs&period=30');
    expect(response.status()).toBe(403);
    expect(await response.text()).toBe('');
    // Без сохранённой сессии: созданный вручную контекст иначе берёт сессию сотрудника из настроек теста.
    const anonymous = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    expect((await anonymous.request.get('/ru/agent/metrics/export?report=orgs&period=30')).status()).toBe(401);
    await anonymous.close();
    const client = await browser.newContext({ storageState: CLIENT_STATE });
    expect([401, 403, 404]).toContain((await client.request.get('/ru/agent/metrics/export?report=requests&period=30')).status());
    await client.close();
  });
});

test.describe('Customer Care', () => {
  test.use({ storageState: storageStateOf('care') });

  test('care скачивает срез по организациям: файл CSV с меткой порядка байтов, выгрузка записана в журнал', async ({ page, browser }) => {
    await clientTicket(browser, `Обращение для выгрузки ${Date.now()}`);
    await resetLimits();
    const before = Number((await dbRows<{ n: string }>(`select count(*) as n from hdc_audit_log where action = 'metrics.exported'`))[0]?.n);
    await page.goto('/ru/agent/metrics/lines');
    await expect(main(page).locator('[data-breakdown="org"] tbody tr').first()).toBeVisible();
    await expect(main(page).locator('[data-breakdown="module"]')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Организации', exact: true }).click()]);
    expect(download.suggestedFilename()).toMatch(/^smartup-hub-orgs-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);

    const response = await page.request.get('/ru/agent/metrics/export?report=orgs&period=30');
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(headers['content-disposition']).toMatch(/^attachment; filename="smartup-hub-orgs-[\d-]+\.csv"$/);
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-content-type-options']).toBe('nosniff');
    const body = await response.body();
    expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = body.toString('utf8').slice(1).split('\r\n');
    expect(lines[0]).toBe('Организация;Создано;Решено;Первый ответ в срок, %;Решение в срок, %;Оценок;Средняя оценка');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.at(-1)).toBe('');
    // Две выгрузки: по нажатию и по запросу.
    const after = Number((await dbRows<{ n: string }>(`select count(*) as n from hdc_audit_log where action = 'metrics.exported'`))[0]?.n);
    expect(after - before).toBe(2);
    // Негодный вид выгрузки и негодный период: 400, файла нет.
    expect((await page.request.get('/ru/agent/metrics/export?report=everything&period=30')).status()).toBe(400);
    expect((await page.request.get('/ru/agent/metrics/export?report=orgs&period=custom&from=2020-01-01&to=2026-01-01')).status()).toBe(400);
  });

  test('care пишет заметку о разборе низкой оценки; клиент заметки не видит', async ({ page, browser }) => {
    const stamp = Date.now();
    const number = await clientTicket(browser, `Обращение с низкой оценкой ${stamp}`);
    // Фоновый разбор нового обращения мог записать своё поверх прямой правки статуса: правка после него.
    await waitTicketJobs(number);
    // Обращение закрыто и оценено на двойку: так его оставил бы клиент после решения.
    await dbRows(`update hdt_tickets set status = 'closed', closed_on = now(), resolved_on = now(), csat_score = 2, csat_reason = 'slow', csat_comment = $2 where number = $1`, [number, `Долго ${stamp}`]);
    await page.goto('/ru/agent/metrics/lines?period=7');
    const row = main(page).locator(`tr[data-low="${number}"]`);
    await expect(row).toContainText('Ответа пришлось долго ждать');
    await expect(row).toContainText(`Долго ${stamp}`);
    await expect(row).toContainText('Разбора пока нет');
    await row.getByText('Написать заметку').click();
    const note = `Разобрали с клиентом ${stamp}: ответ задержали из-за передачи между линиями`;
    await row.getByLabel(`Заметка о разборе обращения SUP-${number}`).fill(note);
    // Ответ действия сервера, затем новый адрес с итогом: страница показателей тяжёлая, переход дольше 5 секунд.
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/agent/metrics/lines'), { timeout: 15_000 });
    await row.getByRole('button', { name: 'Сохранить заметку' }).click();
    await saved;
    await expect(page).toHaveURL(/\/metrics\/lines\?period=7&done=reviewed/, { timeout: 10_000 });
    await expect(main(page).getByRole('status').filter({ hasText: 'Заметка о разборе сохранена' })).toBeVisible();
    await expect(row.locator('[data-review-note]')).toHaveText(note);
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    // В истории обращения сотрудник видит запись о разборе, клиент на странице обращения не видит ничего.
    await page.goto(`/ru/agent/tickets/SUP-${number}`);
    await expect(main(page).locator('[data-event="csat_review"]')).toContainText('заметка о разборе оценки');
    const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
    const client = await clientContext.newPage();
    await client.goto(`/ru/tickets/SUP-${number}`);
    await expect(client.getByRole('main').getByText(`Обращение с низкой оценкой ${stamp}`).first()).toBeVisible();
    expect(await client.content()).not.toContain('Разобрали с клиентом');
    expect(await client.content()).not.toContain('разборе');
    await clientContext.close();
  });
});

// Сводка пилота и отметка "откуда пришло" (план M9, задача 3, решения 11-13).
// Проверка интерфейса, второй проход (F9): у RowsLimit не было ни одного теста, а после "Показать все строки" кнопка
// исчезала вместе с фокусом клавиатуры. Срез по организациям длиннее десяти строк готовит сам тест.
test.describe('длинная таблица', () => {
  test.use({ storageState: storageStateOf('care') });

  test('первые десять строк и "Показать все строки"; после раскрытия фокус на первой из добавленных строк', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'раскрытие таблицы проверяется на ноутбуке');
    const [author] = await dbRows<{ id: string }>(`select id from auth."user" order by "createdAt" limit 1`);
    for (let i = 1; i <= 11; i++) {
      const name = `E2E строки показателей ${String(i).padStart(2, '0')}`;
      // Организации переживают прогоны в общей базе: заводятся один раз, обращение нужно в периоде показателей.
      const found = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name = $1`, [name]);
      const [org] =
        found.length > 0
          ? found
          : await dbRows<{ org_id: string }>(
              `insert into hdu_organizations (name, server_id, external_company_id) values ($1, (select server_id from hdu_servers where code = 'mock'), $2) returning org_id`,
              [name, `e2e-rows-${i}`],
            );
      await dbRows(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source) values ($1, $2, 'question', 'minor', 'p4', 'Строка показателей', 'Строка показателей', 'ru', 'portal')`,
        [org!.org_id, author!.id],
      );
    }
    await page.goto('/ru/agent/metrics/lines');
    const table = main(page).locator('[data-breakdown="org"]');
    await expect(table.locator('tbody tr:not([data-rows-more])')).toHaveCount(10);
    const more = table.getByRole('button', { name: /Показать все строки: \d+/ });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(more).toHaveCount(0);
    expect(await table.locator('tbody tr').count()).toBeGreaterThan(10);
    // Фокус не потерян: он на первой строке, которой раньше не было видно.
    await expect(table.locator('tbody tr').nth(10)).toBeFocused();
  });
});

test.describe('пилот', () => {
  test.afterAll(async () => {
    // Удаляем из списка только участника этого сценария.
    await dbRows(`update hdc_settings set value=value - (select org_id::text from hdu_organizations
      where name='ACME Trade' limit 1) where code='pilot.org_ids'`);
    await dbRows("delete from hdc_settings where code='pilot.org_ids' and value='[]'::jsonb");
  });

  test('первая линия заводит обращение с отметкой Telegram; администратор отмечает пилот; care видит сводку', async ({ browser }) => {
    const [org] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name = 'ACME Trade' limit 1`);
    const stamp = Date.now().toString(36);
    await resetLimits();

    const l1Context = await browser.newContext({ storageState: storageStateOf('l1') });
    const l1 = await l1Context.newPage();
    await l1.goto(`/ru/agent/tickets/new?org=${org!.org_id}`);
    // Автор выбирается явно (план UX8, решение 7): первый участник не подставляется.
    const authorField = l1.getByRole('main').getByLabel('От чьего имени');
    await authorField.selectOption((await authorField.locator('option', { hasText: 'Алишер' }).first().getAttribute('value')) ?? '');
    await l1.getByLabel('Что случилось').fill(`Клиент написал в чат поддержки ${stamp}`);
    // Без отметки форма не уходит: поле обязательное.
    await l1.getByRole('button', { name: 'Создать обращение' }).click();
    await expect(l1.getByLabel('Откуда пришло')).toHaveJSProperty('validity.valueMissing', true);
    await l1.getByLabel('Откуда пришло').selectOption('telegram');
    await l1.getByRole('button', { name: 'Создать обращение' }).click();
    await expect(l1).toHaveURL(/\/ru\/agent\/tickets\/SUP-\d+/);
    const number = Number(/SUP-(\d+)/.exec(l1.url())?.[1]);
    expect((await dbRows<{ intake_channel: string }>(`select intake_channel from hdt_tickets where number = $1`, [number]))[0]?.intake_channel).toBe('telegram');
    // Первой линии вкладка пилота не видна и не открывается.
    await l1.goto('/ru/agent/metrics');
    await expect(main(l1).getByRole('link', { name: 'Пилот' })).toHaveCount(0);
    expect((await l1.goto('/ru/agent/metrics/pilot'))!.status()).toBe(404);
    await l1Context.close();

    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await signInStaff(admin, staffAccount('admin'));
    await admin.goto(`/ru/agent/organizations/${org!.org_id}?tab=settings`);
    await admin.getByRole('button', { name: 'Отметить пилотной' }).click();
    await expect(main(admin).getByRole('status')).toContainText('Организация отмечена пилотной.');
    await expect(admin.getByTestId('org-pilot')).toHaveText('Организация входит в пилот и в сводку пилота.');
    // Дата окончания договора в карточке организации (ТЗ 14.6; волна 7, T2): задаёт и снимает администратор.
    await expect(admin.getByTestId('org-contract-end')).toHaveText('Дата окончания договора не задана.');
    await admin.getByLabel('Дата окончания договора').fill('2026-12-31');
    await admin.getByRole('button', { name: 'Сохранить дату' }).click();
    await expect(main(admin).getByRole('status')).toContainText('Дата окончания договора сохранена.');
    await expect(admin.getByTestId('org-contract-end')).toContainText('2026');
    await admin.getByRole('button', { name: 'Снять дату' }).click();
    await expect(admin.getByTestId('org-contract-end')).toHaveText('Дата окончания договора не задана.');
    // Кнопка обезличивания на вкладке "Люди" ведёт на подтверждение, а не выполняет действие сразу (решение 0306).
    await admin.locator('[data-tab="people"]').click();
    await admin.getByRole('button', { name: 'Обезличить' }).first().click();
    await expect(admin.getByRole('dialog')).toContainText('Отменить это нельзя.');
    await admin.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
    await expect(admin.getByRole('dialog')).toHaveCount(0);
    await adminContext.close();

    // Вопрос пилотной организации в периоде: у второго числа решения 83 есть основание (волна W9, решение 0184).
    const [author] = await dbRows<{ id: string }>(`select id from auth."user" order by "createdAt" limit 1`);
    await dbRows(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source) values ($1, $2, 'question', 'minor', 'p4', 'Вопрос пилота', 'Вопрос пилота', 'ru', 'portal')`,
      [org!.org_id, author!.id],
    );

    const careContext = await browser.newContext({ storageState: storageStateOf('care') });
    const care = await careContext.newPage();
    await care.goto('/ru/agent/metrics?period=7');
    await main(care).getByRole('navigation', { name: 'Разделы показателей' }).getByRole('link', { name: 'Пилот' }).click();
    await expect(care).toHaveURL(/\/ru\/agent\/metrics\/pilot\?period=7/);
    await expect(main(care).getByRole('heading', { name: 'Сводка пилота' })).toBeVisible();
    await expect(main(care).getByText('Пилотные организации: ACME Trade')).toBeVisible();
    await expect(main(care).locator('[data-pilot-row]')).toHaveCount(11);
    // Две доли закрытых помощником: от обращений помощника и от всех обращений пилота (проверка M9, M3).
    await expect(main(care).locator('[data-pilot-row="ai_resolved"] th')).toContainText('из обращений, которые вёл помощник');
    await expect(main(care).locator('[data-pilot-row="ai_resolved_all"] th')).toContainText('из всех обращений пилотных клиентов');
    await expect(main(care).locator('[data-pilot-row="portal_share"]')).toContainText('не меньше 90%');
    await expect(main(care).locator('[data-pilot-row="telegram_share"] td').first()).not.toHaveText('нет данных');
    // Второе число решения 83 с разбивкой по признакам и подсказка итога правила под таблицей (волна W9, решение 0184).
    await expect(main(care).locator('[data-pilot-row="knowledge_share"] th')).toContainText('Вопросы, на которые ответ уже был в знаниях');
    await expect(main(care).locator('[data-pilot-row="knowledge_share"] [data-knowledge-parts]')).toContainText('отметка сотрудника');
    await expect(main(care).locator('[data-rule83]')).toHaveText(/^Мимо портала в Telegram [\d,]+%, вопросов с готовым ответом [\d,]+%: по правилу решения 83 сначала (Telegram \(C0-C2\)|этап 2)\. Подсказка только называет итог правила/);
    expect(await care.content()).not.toContain(`Клиент написал в чат поддержки ${stamp}`);
    const axe = await new AxeBuilder({ page: care }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    for (const width of [360, 768]) {
      await care.setViewportSize({ width, height: 800 });
      expect(await fits(care)).toBe(true);
    }
    await careContext.close();
  });
});

// Блок "AI-сотрудник" (волна 9, задача 3; FR-MET-11): заметки по видам и доля утверждённых черновиков за период.
// Набор пишется в случайную неделю прошлых лет: в ней нет других записей, повторный прогон берёт другую неделю.
test('AI staff block shows notes and approved share for the period', async ({ browser }) => {
  const start = Date.UTC(2001 + Math.floor(Math.random() * 20), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 20));
  const day = (offset: number) => new Date(start + offset * 86_400_000).toISOString().slice(0, 10);
  const on = `${day(2)}T09:00:00Z`;
  const number = await clientTicket(browser, `Обращение для блока AI-сотрудника ${Date.now()}`);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  const [bot] = await dbRows<{ id: string }>(`insert into auth."user" (name, email, "emailVerified") values ('AI-сотрудник: показатели', $1, false) returning id`, [
    `agent-bot-metrics-${Date.now()}@users.invalid`,
  ]);
  await dbRows(`insert into hdu_staff (user_id, role) values ($1, 'agent_bot')`, [bot!.id]);
  // Время создания в прошлом задаётся без триггеров отметок: одной транзакцией в режиме реплики.
  const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const [t, o, b, at] = [ticket!.ticket_id, ticket!.org_id, bot!.id, on].map(quote);
  await dbRows(`begin;
    set local session_replication_role = replica;
    insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source, agent_note_kind, created_on, modified_on)
      values (${o}, ${t}, ${b}, 'agent', 'Заметка', true, 'staff', 'note', ${at}, ${at}), (${o}, ${t}, ${b}, 'agent', 'Заметка', true, 'staff', 'note', ${at}, ${at}),
             (${o}, ${t}, ${b}, 'agent', 'Записка', true, 'staff', 'handoff_memo', ${at}, ${at});
    insert into hdk_articles (original_locale, audience, is_untrusted, is_agent_draft, created_by, created_on, modified_on, status, archived_on)
      values ('ru', 'internal', true, true, ${b}, ${at}, ${at}, 'archived', ${at}), ('ru', 'internal', true, true, ${b}, ${at}, ${at}, 'active', null);
    insert into hdp_problems (internal_title, status, is_agent_draft, draft_outcome, created_by, created_on, modified_on)
      values ('Черновик принят', 'investigating', true, 'accepted', ${b}, ${at}, ${at}), ('Черновик ждёт', 'draft', true, null, ${b}, ${at}, ${at});
    commit;`);
  const period = `period=custom&from=${day(0)}&to=${day(6)}`;

  const careContext = await browser.newContext({ storageState: storageStateOf('care') });
  const care = await careContext.newPage();
  await care.goto(`/ru/agent/metrics?${period}`);
  await sectionsNav(care).getByRole('link', { name: 'AI и Тез' }).click();
  await expect(care).toHaveURL(new RegExp(`/ru/agent/metrics/ai\\?${period}$`));
  const block = main(care).locator('[data-block="ai-staff"]');
  await expect(block.getByRole('heading', { name: 'AI-сотрудник' })).toBeVisible();
  await expect(block.locator('[data-stat="ai-staff-note"] dd')).toHaveText('2');
  await expect(block.locator('[data-stat="ai-staff-handoff_memo"] dd')).toHaveText('1');
  await expect(block.locator('[data-stat="ai-staff-code_analysis"] dd')).toHaveText('0');
  await expect(block.locator('[data-stat="ai-staff-approved"] dd').first()).toHaveText('25%');
  await expect(block.locator('[data-stat="ai-staff-approved"]')).toContainText('Утверждено 1 из 4, ждут решения: 2');
  await expect(block.locator('tr[data-drafts="solutions"] td')).toHaveText(['2', '0', '1', '1']);
  await expect(block.locator('tr[data-drafts="problems"] td')).toHaveText(['2', '1', '0', '1']);
  await expect(block.locator('[data-block="ai-staff-code"]')).toBeVisible();
  const axe = await new AxeBuilder({ page: care }).include('[data-block="ai-staff"]').analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  for (const width of [360, 768]) {
    await care.setViewportSize({ width, height: 800 });
    expect(await fits(care)).toBe(true);
  }
  await careContext.close();

  // Первая линия видит заметки и черновики, но не анализы по коду и не числа знаний из кода.
  const l1Context = await browser.newContext({ storageState: storageStateOf('l1') });
  const l1 = await l1Context.newPage();
  await l1.goto(`/ru/agent/metrics/ai?${period}`);
  const l1Block = main(l1).locator('[data-block="ai-staff"]');
  await expect(l1Block.locator('[data-stat="ai-staff-note"] dd')).toHaveText('2');
  await expect(l1Block.locator('[data-stat="ai-staff-code_analysis"]')).toHaveCount(0);
  await expect(l1Block.locator('[data-block="ai-staff-code"]')).toHaveCount(0);
  // Неделей раньше AI-сотрудник ничего не записал.
  await l1.goto(`/ru/agent/metrics/ai?period=custom&from=${day(-7)}&to=${day(-1)}`);
  await expect(main(l1).locator('[data-block="ai-staff"]')).toContainText('AI-сотрудник за период ничего не записал');
  await l1Context.close();
});

// Показатели каналов (веха C7, CH-19; план C7, задача 15; решение 0275): отчёт видят все сотрудники, расходы только
// администратор, выгрузку получают те же роли, что и остальные выгрузки.
test.describe('показатели каналов', () => {
  const NAMES = [/^Портал/, /^Виджет/, /^Почта/, /^Telegram, личный диалог/, /^Telegram, группы/, /^Онлайн-чат/, /^Чат на сайте/, /^WhatsApp/, /^Телефон/];
  const report = (page: Page) => main(page).locator('[data-block="channel-report"]');

  test('первая линия видит отчёт по каналам без расходов, пустой период показывает пустое состояние, выгрузки нет', async ({ browser }) => {
    await clientTicket(browser, `Обращение для каналов ${Date.now()}`);
    const context = await browser.newContext({ storageState: storageStateOf('l1') });
    const page = await context.newPage();
    await page.goto('/ru/agent/metrics/channels');
    await expect(report(page).getByRole('heading', { name: 'Показатели каналов' })).toBeVisible();
    await expect(sectionsNav(page).getByRole('link', { name: 'Каналы' })).toHaveAttribute('aria-current', 'page');
    await expect(report(page).locator('tbody tr')).toHaveText(NAMES);
    // Портал: только что созданное обращение и его описание первым входящим сообщением.
    const portal = report(page).locator('tr[data-channel-row="portal"] td');
    expect(Number((await portal.nth(0).innerText()).replace(/\D/g, ''))).toBeGreaterThan(0);
    expect(Number((await portal.nth(2).innerText()).replace(/\D/g, ''))).toBeGreaterThan(0);
    await expect(report(page).locator('[data-calls] [data-call-stat]')).toHaveCount(5);
    // Расходов у первой линии нет ни столбцом, ни пояснением (C7-I8).
    await expect(report(page).getByRole('columnheader', { name: 'Расходы' })).toHaveCount(0);
    await expect(report(page).locator('[data-cost], [data-cost-hint]')).toHaveCount(0);

    const axe = await new AxeBuilder({ page }).include('[data-block="channel-report"]').analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    await page.goto('/ru/agent/metrics/channels?period=custom&from=2020-01-01&to=2020-01-07');
    await expect(report(page).getByRole('heading', { name: 'За этот период в каналах пусто' })).toBeVisible();
    await expect(report(page).locator('table')).toHaveCount(0);

    await resetLimits();
    expect((await page.request.get('/ru/agent/metrics/export?report=channels&period=30')).status()).toBe(403);
    await context.close();
  });

  test('администратор видит расходы только у WhatsApp; care скачивает CSV без столбцов расходов', async ({ browser }) => {
    await clientTicket(browser, `Обращение для расходов ${Date.now()}`);
    await resetLimits();
    const adminContext = await browser.newContext({ storageState: storageStateOf('admin') });
    const admin = await adminContext.newPage();
    await admin.goto('/ru/agent/metrics/channels');
    await expect(report(admin).getByRole('columnheader', { name: 'Расходы' })).toBeVisible();
    await expect(report(admin).locator('[data-cost]')).toHaveCount(9);
    await expect(report(admin).locator('[data-cost="whatsapp"]')).toContainText('$');
    await expect(report(admin).locator('[data-cost="portal"]')).toHaveText('бесплатно');
    await expect(report(admin).locator('[data-cost-hint]')).toContainText('Расходы видит только администратор');
    const adminCsv = await admin.request.get('/ru/agent/metrics/export?report=channels&period=30');
    expect(adminCsv.status()).toBe(200);
    expect((await adminCsv.body()).toString('utf8').slice(1).split('\r\n')[0]).toBe(
      'Канал;Входящие сообщения;Исходящие сообщения;Обращения;Решено AI-помощником, %;Первый ответ в срок, %;Первый ответ в среднем, рабочих минут;Платные сообщения;Расходы, долларов',
    );
    await adminContext.close();

    const careContext = await browser.newContext({ storageState: storageStateOf('care') });
    const care = await careContext.newPage();
    await care.goto('/ru/agent/metrics/channels');
    await expect(report(care).locator('[data-cost], [data-cost-hint]')).toHaveCount(0);
    const [download] = await Promise.all([care.waitForEvent('download'), main(care).locator('[data-block="export"]').getByRole('link', { name: 'Каналы', exact: true }).click()]);
    expect(download.suggestedFilename()).toMatch(/^smartup-hub-channels-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    const response = await care.request.get('/ru/agent/metrics/export?report=channels&period=30');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    const lines = (await response.body()).toString('utf8').slice(1).split('\r\n');
    expect(lines[0]).toBe('Канал;Входящие сообщения;Исходящие сообщения;Обращения;Решено AI-помощником, %;Первый ответ в срок, %;Первый ответ в среднем, рабочих минут');
    expect(lines.slice(1, 10).map((line) => line.split(';')[0])).toEqual(['Портал', 'Виджет', 'Почта', 'Telegram, личный диалог', 'Telegram, группы', 'Онлайн-чат', 'Чат на сайте', 'WhatsApp', 'Телефон']);
    expect((await care.request.get('/ru/agent/metrics/export?report=channels&period=custom&from=2020-01-01&to=2026-01-01')).status()).toBe(400);
    await careContext.close();
  });
});
