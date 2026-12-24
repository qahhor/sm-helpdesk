import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { clientTicket, headerMenu, main } from './helpers/agent-workplace';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { staffAccount, storageStateOf } from './helpers/staff';
import { NOTICE_TIMEOUT, openSettledTicket, ticketAction, waitTicketJobs } from './helpers/ticket-page';

// Рабочее место агента, передачи (FR-LINE, FR-AG-07, 10; KB-54): вторая линия с запиской, регламент первой линии,
// объединение дублей, обращение за клиента.
// Разнесено из agent.spec.ts (разбор модуля hdt, план MR1, пункт Г). Проверяется на ноутбуке: сотрудник первой
// линии из сохранённой сессии, клиент Алишер (ACME Trade) из своей.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

test('передача на вторую линию: пустое поле объясняет браузер у поля, памятка с флажками, возврат с пояснением; клиент линий не видит', async ({ page, browser }) => {
  // Три участника и два ожидания фоновой обработки. Сроки отдельных действий и ответов не меняются.
  test.setTimeout(120_000);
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
  const search = carePage.getByRole('searchbox', { name: 'Поиск по памяткам' });
  await search.fill('несуществующаяпроверка');
  await expect(carePage.getByText('Ничего не найдено', { exact: true })).toBeVisible();
  await search.fill('период отчета');
  await expect(carePage.locator('[data-guide-reader]')).toContainText('Уточнён период отчёта');

  const number = await clientTicket(browser, `Передача ${Date.now()}`);
  await openSettledTicket(page, number);
  await main(page).getByRole('button', { name: /^Памятка/ }).click();
  const review = page.getByRole('dialog', { name: 'Памятка', exact: true });
  await review.getByLabel('Уточнён период отчёта').check();
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  await page.getByRole('button', { name: 'Передать на вторую линию' }).click();
  const dialog = page.getByRole('dialog', { name: 'Передать на вторую линию' });
  const submit = dialog.getByRole('button', { name: 'Передать на вторую', exact: true });
  // Кнопка доступна всегда (HDT2, И24): незаполненное обязательное поле браузер отмечает и ставит в него фокус.
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Причина')).toBeFocused();
  await dialog.getByLabel('Причина').selectOption({ label: 'Похоже на ошибку в продукте' });
  await dialog.getByLabel('Что уже проверено').fill('Период месяц, у другого пользователя отчёт строится');
  await submit.click();
  await expect(dialog.getByLabel('Что требуется от второй линии')).toBeFocused();
  await dialog.getByLabel('Что требуется от второй линии').fill('Проверить права на склады');
  await expect(dialog).toContainText('Срок перед клиентом не меняется');
  await expect(dialog.getByLabel('Уточнён период отчёта')).toBeChecked();
  await ticketAction(page, number, () => submit.click());
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение передано на вторую линию' })).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(main(page).locator('[data-event="queue"]')).toContainText('Проверено: Период месяц');
  const details = page.getByRole('complementary', { name: 'Сведения об обращении' });
  // Сведения парами InfoList (решение 0306): название в dt, значение в соседнем dd.
  await expect(details.locator('dt:text-is("Линия") + dd')).toHaveText('Вторая линия');
  await expect(details.locator('dt:text-is("Взять в работу до") + dd [data-pickup]')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Передать на вторую линию' })).toHaveCount(0);

  // Если сигнал пришёл во время обработки, следующее чтение очереди событий
  // выполнит минутное расписание automation.process (src/worker/main.ts).
  await waitTicketJobs(number, 75_000);
  await carePage.goto(`/ru/agent/tickets/SUP-${number}`);
  // Возврат на первую линию в меню "Ещё" шапки (решение 0300).
  await (await headerMenu(carePage, 'more')).getByRole('button', { name: 'Вернуть на первую линию' }).click();
  const back = carePage.getByRole('dialog', { name: 'Вернуть на первую линию' });
  await back.getByRole('button', { name: 'Вернуть', exact: true }).click();
  await expect(back.getByLabel('Пояснение для первой линии')).toBeFocused();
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

test('объединение дублей: дубль закрыт со ссылкой, клиент видит основное и не может открыть дубль заново', async ({ page, browser }) => {
  const mainNumber = await clientTicket(browser, `Основное ${Date.now()}`);
  const dup = await clientTicket(browser, `Дубль ${Date.now()}`);
  await waitTicketJobs(mainNumber);
  await openSettledTicket(page, dup);
  await (await headerMenu(page, 'more')).getByRole('button', { name: 'Объединить с основным' }).click();
  const dialog = page.getByRole('dialog', { name: 'Объединить дубли' });
  // Отказ внутри окна (HDT2, И13): окно остаётся открытым, текст отказа в нём и с фокусом, номер можно исправить.
  await dialog.getByLabel('Номер основного обращения').fill('SUP-999999');
  await dialog.getByRole('button', { name: 'Объединить', exact: true }).click();
  const refusal = dialog.locator('[data-dialog-refusal]');
  await expect(refusal.getByRole('alert')).toBeVisible({ timeout: NOTICE_TIMEOUT });
  await expect(refusal).toBeFocused();
  // Введённый номер остаётся в поле: его исправляют, а не набирают заново.
  await expect(dialog.getByLabel('Номер основного обращения')).toHaveValue('SUP-999999');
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

test('обращение за клиента: организация, участник, клиент видит "создал сотрудник поддержки"', async ({ page, browser }) => {
  const description = `Звонок клиента ${Date.now()}: не печатаются накладные`;
  await page.goto('/ru/agent/queues');
  // Ссылка есть и в меню группы слева (план U2, шаг U2-3): берём кнопку страницы очереди.
  await main(page).getByRole('link', { name: 'Обращение за клиента' }).click();
  await main(page).getByLabel('Организация или участник').fill('ACME Trade');
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await main(page).getByRole('link', { name: 'ACME Trade' }).click();
  const author = main(page).getByLabel('От чьего имени');
  // Черновик на устройстве (HDT2, И16): текст остаётся после "Изменить организацию" и возврата. Ввод после загрузки
  // скриптов формы, как у человека.
  await expect(main(page).locator('form[data-ready]', { has: page.getByLabel('Что случилось') })).toBeVisible();
  await main(page).getByLabel('Что случилось').fill('Начато до смены организации');
  await main(page).getByRole('link', { name: 'Другая организация' }).click();
  await main(page).getByLabel('Организация или участник').fill('ACME Trade');
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await main(page).getByRole('link', { name: 'ACME Trade' }).click();
  await expect(main(page).getByLabel('Что случилось')).toHaveValue('Начато до смены организации');
  const formUrl = page.url();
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
  // Обращение создано: черновик снят, новая форма пустая.
  await page.goto(formUrl);
  await expect(main(page).getByLabel('Что случилось')).toHaveValue('');

  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText(description);
  await expect(client.getByRole('main')).toContainText('создал сотрудник поддержки');
  await clientContext.close();
});
