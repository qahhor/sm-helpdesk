import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';
import { openArticleTab } from './helpers/kb';

// "Проверить ссылки" под редактором (веха K5, задача 12; решение 0244, U-I2 и U-M14): панель ставит проверку и сама
// опрашивает итоги, не обновляя страницу. Автор продолжает писать: фокус остаётся в редакторе, текст на месте, редактор
// не пересоздаётся (раньше router.refresh() раз в 3 секунды пересоздавал его после каждого автосохранения).

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const tag = () => Math.random().toString(36).slice(2, 8);

test('author checks links and keeps typing: the editor is not recreated, the panel shows the results itself', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(`Ссылки статьи ${tag()}`);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const editor = page.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Документация на https://smartup.uz/docs/a');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });

  // Отметка на элементе редактора: пересозданный редактор её потеряет.
  await editor.evaluate((element) => element.setAttribute('data-e2e-mark', 'kept'));
  await openArticleTab(page, 'Связи');
  const panel = page.getByTestId('solution-links');
  await panel.getByRole('button', { name: 'Проверить ссылки' }).click();
  await expect(panel.getByRole('status')).toContainText('Проверка запущена');

  // Автор пишет дальше 10 секунд, пока идут автосохранения и опрос итогов.
  await editor.locator(':scope > p').nth(1).click();
  const typed = ' и ещё одна фраза';
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.type(typed, { delay: 40 });
    await page.waitForTimeout(1500);
  }
  await expect(editor).toHaveAttribute('data-e2e-mark', 'kept');
  expect(await page.evaluate(() => document.activeElement?.closest('.doc-editor') !== null)).toBe(true);
  await expect(editor.locator(':scope > p').nth(1)).toContainText(typed.repeat(5).trim());
  await expect(page.getByText('Восстановлен текст, который не успел сохраниться.')).toHaveCount(0);

  // Итог проверки панель показала сама: внешняя ссылка без KB_LINK_CHECK=external не запрашивается.
  await expect(panel.locator('[data-link-state]')).toHaveCount(1, { timeout: 30_000 });
  await expect(panel.locator('[data-link-state]')).toHaveAttribute('data-link-state', 'skipped');
  await context.close();
});
