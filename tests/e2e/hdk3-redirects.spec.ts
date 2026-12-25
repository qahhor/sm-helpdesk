import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

// План HDK3, Ж2 (решение 0676): администратор добавляет прежний адрес справки, посетитель по старой ссылке попадает на статью.
// Отказ не стирает введённое, удаление спрашивает. Управляющему без роли администратора вкладки и страницы нет.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места, ширины проверяет сам');
});

test('прежний адрес: отказ с причиной, добавление, переход посетителя, удаление', async ({ browser }) => {
  const mark = runMark();
  const target = await kbArticle({ title: `Новый заказ ${mark}`, section: await kbSection('help', { ru: `Заказы ${mark}` }) });
  const old = `/kb/staryi-zakaz-${mark}`;
  const page = await (await browser.newContext({ storageState: storageStateOf('admin') })).newPage();
  try {
    await page.goto('/ru/agent/kb/tags');
    await page.getByRole('link', { name: 'Прежние адреса', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Прежние адреса справки');
    const form = page.getByRole('form', { name: 'Новый адрес' });
    await form.getByLabel('Прежний адрес').fill(`https://example.com${old}`);
    await form.getByLabel('Куда ведёт').fill(`№${target.number}`);
    await form.getByRole('button', { name: 'Добавить' }).click();
    await expect(form.getByRole('alert')).toContainText('Проверьте адреса');
    await expect(form.getByLabel('Куда ведёт')).toHaveValue(`№${target.number}`);
    // Ссылка целиком, как в адресной строке.
    await form.getByLabel('Прежний адрес').fill(new URL(`/ru${old}`, page.url()).href);
    await form.getByRole('button', { name: 'Добавить' }).click();
    await expect(page.getByText('Адрес добавлен.')).toBeVisible();
    const row = page.locator(`[data-redirect="${old}"]`);
    await expect(row).toContainText(target.title);
    await expect(row).not.toContainText('Не открывается без входа');

    const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
    await visitor.goto(`/ru${old}`);
    await expect(visitor).toHaveURL(new RegExp(`/ru/kb/a/${target.ref}$`));
    await page.reload();
    await expect(row.getByRole('cell', { name: '1', exact: true })).toBeVisible();

    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `ширина ${width}`).toBe(true);
      await page.screenshot({ path: `test-results/hdk3-redirects-${width}.png`, fullPage: true });
    }
    expect((await new AxeBuilder({ page }).analyze()).violations.map((item) => item.id)).toEqual([]);

    await row.getByRole('button', { name: `Удалить адрес ${old}` }).click();
    await expect(row).toContainText('Старая ссылка перестанет открываться');
    await row.getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(page.getByText('Адрес удалён.')).toBeVisible();
    await expect(row).toHaveCount(0);
    expect((await visitor.goto(`/ru${old}`))!.status()).toBe(404);
  } finally {
    await dbRows(`delete from hdk_redirects where from_path = $1`, [old]);
  }
});

test('без роли администратора вкладки и страницы нет', async ({ browser }) => {
  const page = await (await browser.newContext({ storageState: storageStateOf('care') })).newPage();
  await page.goto('/ru/agent/kb');
  await expect(page.getByRole('link', { name: 'Прежние адреса', exact: true })).toHaveCount(0);
  expect((await page.goto('/ru/agent/kb/redirects'))!.status()).toBe(404);
});
