import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { createClientTicket } from './helpers/tickets';

// Текст, набранный до загрузки скриптов, не теряется (план TQ1, задача В; решение 0390). Раньше ответ в обращении и
// форма новой идеи после гидратации пересоздавали поля ключом: на медленном телефоне клиент начинал печатать, поле
// очищалось, а "Отправить" давало "Проверьте поля формы" (отсюда падения email.spec.ts в полном прогоне).
// Скрипты страницы задерживаются, пока тест печатает в поле, отрисованное сервером.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'поведение формы не зависит от ширины');
});

test.use({ storageState: CLIENT_STATE });

/** Задерживает скрипты Next.js страницы, пока не вызвана возвращённая функция. */
async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  // Только скрипты: стили тоже лежат в chunks и задерживают первую отрисовку.
  await page.route((url) => url.pathname.startsWith('/_next/static/chunks/') && url.pathname.endsWith('.js'), async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

/** Дождаться, пока форма станет рабочей, и ещё двух кадров: черновик и пересоздание полей уже применены. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
}

test('ответ в обращении, набранный до загрузки скриптов, остаётся в поле и уходит', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  const release = await holdScripts(page);
  await page.goto(`/ru/tickets/SUP-${number}`, { waitUntil: 'commit' });
  const text = `Ответ до загрузки скриптов ${Date.now()}`;
  await page.getByLabel('Ответ').fill(text);
  release();
  await settled(page);
  await expect(page.getByLabel('Ответ')).toHaveValue(text);
  await page.getByRole('button', { name: 'Отправить' }).click();
  // Ответ в переписке, поле снова пустое (отметка done=replied убирается из адреса после показа).
  await expect(page.getByRole('main')).toContainText(text);
  await expect(page.getByLabel('Ответ')).toHaveValue('');
});

test('ответ, набранный до загрузки скриптов, не заменяется старым черновиком', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  await page.goto(`/ru/tickets/SUP-${number}`);
  await settled(page);
  await page.getByLabel('Ответ').fill('Старый черновик ответа');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hub:draft:') && key.includes('reply-')))).toBe(true);
  const release = await holdScripts(page);
  await page.reload({ waitUntil: 'commit' });
  await page.getByLabel('Ответ').fill('Новый текст до загрузки');
  release();
  await settled(page);
  await expect(page.getByLabel('Ответ')).toHaveValue('Новый текст до загрузки');
});

test('описание новой идеи, набранное до загрузки скриптов, остаётся в поле', async ({ page }) => {
  const release = await holdScripts(page);
  await page.goto('/ru/ideas/new', { waitUntil: 'commit' });
  const title = page.getByRole('textbox').first();
  await title.fill('Фильтр по складу в отчёте остатков');
  release();
  await settled(page);
  await expect(title).toHaveValue('Фильтр по складу в отчёте остатков');
  await title.fill('');
});

test('описание нового обращения, набранное до загрузки скриптов, не заменяется черновиком', async ({ page }) => {
  await page.goto('/ru/tickets/new');
  await settled(page);
  await page.getByLabel('Что случилось?').fill('Старый черновик о накладной');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hub:draft:') && key.endsWith(':new-ticket')))).toBe(true);
  const release = await holdScripts(page);
  await page.reload({ waitUntil: 'commit' });
  await page.getByLabel('Что случилось?').fill('Не печатается чек после обновления');
  release();
  await settled(page);
  await expect(page.getByLabel('Что случилось?')).toHaveValue('Не печатается чек после обновления');
  await page.getByLabel('Что случилось?').fill('');
});
