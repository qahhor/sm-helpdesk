import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { chooseImpact } from './helpers/tickets';

// Форма нового обращения после неудачной отправки (проверка интерфейса, U3-U5; UX-C-10): фокус встаёт на поле с
// ошибкой и оно видно на экране, ошибка снимается при вводе, выбранные значения остаются выбранными.

test.use({ storageState: CLIENT_STATE });

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'кабинет клиента проверяется на телефоне и ноутбуке');
});

async function openForm(page: import('@playwright/test').Page) {
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  // Черновик прежнего теста не должен заполнять описание.
  await page.getByLabel('Что случилось?').fill('');
}

test('вопрос из поиска, ручная тема и пояснение видимости в форме обращения', async ({ page }) => {
  const question = 'Как уточнить количество упаковок?';
  await page.goto('/ru/tickets/new?q=' + encodeURIComponent(question) + '&open=1');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  const description = page.getByLabel('Что случилось?');
  const title = page.getByLabel('Тема обращения');
  await expect(description).toHaveValue(question);
  await expect(title).toHaveValue('Как уточнить количество упаковок');
  await expect(title).toHaveAccessibleDescription(/из описания/i);
  await title.fill('Упаковки в накладной');
  await description.fill(question + ' На складе два вида упаковок.');
  await expect(title).toHaveValue('Упаковки в накладной');
  await expect(title).toHaveAccessibleDescription('');

  const access = page.getByRole('group', { name: 'Кто видит' });
  await expect(access).toHaveAccessibleDescription(/коллеги/);
  await access.getByRole('radio', { name: 'Моя организация' }).press('ArrowRight');
  await expect(access.getByRole('radio', { name: 'Только я' })).toBeChecked();
  await expect(access).toHaveAccessibleDescription(/только вы и администратор/);
  await expect(page.locator('input[name="impact"]:required')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('пустая отправка: фокус на описании, поле видно, ошибка снимается при вводе', async ({ page }) => {
  await openForm(page);
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  const description = page.getByLabel('Что случилось?');
  await expect(description).toHaveAttribute('aria-invalid', 'true');
  await expect(description).toBeFocused();
  await expect(description).toBeInViewport();
  await description.pressSequentially('Не проводится накладная');
  await expect(description).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#field-description-error')).toHaveCount(0);
});

test('после неудачной отправки влияние, тип и видимость остаются выбранными', async ({ page }) => {
  await openForm(page);
  const impact = page.getByRole('group', { name: 'Влияние на работу' });
  await chooseImpact(page, 'Неудобство');
  // "Тип" меняется на значение не по умолчанию: сброс формы вернул бы первое (второй проход, F13).
  const type = page.getByRole('group', { name: 'Тип' });
  await type.getByRole('radio', { name: 'Вопрос', exact: true }).check();
  await page.getByRole('radio', { name: 'Только я' }).check();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page.getByLabel('Что случилось?')).toHaveAttribute('aria-invalid', 'true');
  // Раньше сброс формы после действия сервера показывал первое значение списка: "Работа остановлена".
  await expect(impact.getByRole('radio', { name: 'Неудобство', exact: true })).toBeChecked();
  await expect(type.getByRole('radio', { name: 'Вопрос', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Только я' })).toBeChecked();
});

test('влияние не выбрано заранее: без выбора ошибка у поля и фокус на нём, выбор снимает ошибку (UX6, К3)', async ({ page }) => {
  await openForm(page);
  const impact = page.getByRole('group', { name: 'Влияние на работу' });
  await expect(impact.getByRole('radio')).toHaveCount(4);
  for (const radio of await impact.getByRole('radio').all()) await expect(radio).not.toBeChecked();
  // Пояснение под вариантом связано с ним, но не входит в его имя.
  await expect(impact.getByRole('radio', { name: 'Работа остановлена', exact: true })).toHaveAccessibleDescription('Не можете продолжать работу в Smartup');
  await page.getByLabel('Что случилось?').fill('Не печатается чек на кассе');
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(impact).toContainText('Выберите, насколько это мешает работе');
  await expect(impact.getByRole('radio').first()).toBeFocused();
  await expect(impact).toHaveAccessibleDescription(/Выберите, насколько это мешает работе/);
  await chooseImpact(page, 'Неудобство');
  await expect(impact).not.toContainText('Выберите, насколько это мешает работе');
  await page.getByLabel('Что случилось?').fill('');
});

test('во время отправки виден статус, действие можно повторить после ошибки', async ({ page }) => {
  await openForm(page);
  let release!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/ru/tickets/new', async (route) => {
    if (route.request().method() === 'POST') await paused;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  try {
    await expect(page.getByText('Отправляем обращение...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Отправить обращение' })).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByLabel('Что случилось?')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Отправить обращение' })).toBeEnabled();
});

test('без черновика форма после загрузки не пересоздаётся, с черновиком текст подставляется', async ({ page }) => {
  // План W15, B1.5 (TBT страницы /ru/tickets/new). После гидратации форма пересоздавала все поля заново, чтобы
  // подставить черновик и подсказки виджета, даже когда подставлять нечего: вторая полная отрисовка формы одной долгой
  // задачей на телефоне. Теперь поля пересоздаются, только если есть черновик или подсказки.
  await openForm(page);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('hub:draft:') && key.endsWith(':new-ticket')))).toEqual([]);
  // Счётчик удалённых из документа форм: пересоздание полей заменяет элемент формы новым.
  await page.addInitScript(() => {
    const state = window as unknown as { __formsRemoved: number };
    state.__formsRemoved = 0;
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes) if (node instanceof Element && (node.matches('form') || node.querySelector('form'))) state.__formsRemoved += 1;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
  expect(await page.evaluate(() => (window as unknown as { __formsRemoved: number }).__formsRemoved)).toBe(0);
  // Черновик есть: после загрузки он в поле, как раньше (FR-TK-16).
  const description = page.getByLabel('Что случилось?');
  await description.fill('Не проводится накладная, черновик B1.5');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hub:draft:') && key.endsWith(':new-ticket')))).toBe(true);
  await page.reload();
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await expect(page.getByLabel('Что случилось?')).toHaveValue('Не проводится накладная, черновик B1.5');
  await page.getByLabel('Что случилось?').fill('');
});

test('текст, начатый до подстановки черновика, не затирается черновиком', async ({ page }) => {
  // Проверка W15, M1 (решение 0228). Черновик подставляется переходом после гидратации; пока переход не применён,
  // клиент уже может печатать, и пересоздание полей с черновиком стирало набранное. Момент воспроизводится точно:
  // когда форма читает черновик из хранилища (это и есть начало подстановки), в поле приходит ввод клиента.
  await openForm(page);
  const description = page.getByLabel('Что случилось?');
  await description.fill('Старый черновик о накладной');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hub:draft:') && key.endsWith(':new-ticket')))).toBe(true);
  await page.addInitScript(() => {
    const read = Storage.prototype.getItem;
    let typed = false;
    Storage.prototype.getItem = function (key: string) {
      if (!typed && this === window.localStorage && key.startsWith('hub:draft:') && key.endsWith(':new-ticket')) {
        const field = document.querySelector<HTMLTextAreaElement>('textarea[name="description"]');
        if (field) {
          typed = true;
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Не печатается чек');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      return read.call(this, key);
    };
  });
  await page.reload();
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
  await expect(page.getByLabel('Что случилось?')).toHaveValue('Не печатается чек');
  // Набранное становится черновиком, как любой ввод.
  await expect
    .poll(() => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('hub:draft:') && key.endsWith(':new-ticket')).map(([, value]) => (JSON.parse(value) as { description: string }).description)))
    .toEqual(['Не печатается чек']);
  await page.getByLabel('Что случилось?').fill('');
});
