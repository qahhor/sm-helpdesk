import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { parseSolutionDoc } from '../../src/modules/hdk/doc-schema';
import { fromEditorJson } from '../../src/ui/doc/editor/convert';

// Вкладки и колонки в статье (план EXT1-4, шаг 4b; решение 0345). Автор вставляет их командой "/" на странице пробы
// редактора (/ru/dev/editor, тот же редактор, что у статьи), сервер принимает документ схемой и рисует его той же
// отрисовкой, что у читателя. Вкладки переключаются мышью и с клавиатуры (WAI-ARIA Tabs), колонки на телефоне идут
// одна под другой, на ноутбуке рядом.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'редактор статьи работает на ноутбуке сотрудника; ширину телефона тест ставит сам');
});

type Json = Parameters<typeof fromEditorJson>[0];
type Win = { __solutionEditor: { getJSON(): unknown; commands: { clearContent(): void; setContent(json: unknown): void } } };

async function open(page: Page) {
  await page.goto('/ru/dev/editor');
  await expect(page.locator('.doc-editor')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as unknown as { __solutionEditor?: unknown }).__solutionEditor));
}
const editorDoc = async (page: Page) => fromEditorJson((await page.evaluate(() => (window as unknown as Win).__solutionEditor.getJSON())) as Json);

test('author inserts tabs and columns, the reader switches tabs by keyboard, columns stack on a phone', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as Win).__solutionEditor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph' }] }));

  // Вкладки: "/вкладки", названия и текст каждой вкладки.
  await page.locator('.doc-editor > *').nth(0).click();
  await page.keyboard.type('/вкладки');
  const menu = page.getByRole('listbox', { name: 'Вставить блок' });
  await expect(menu.getByRole('option').first()).toHaveAttribute('data-key', 'tabs');
  await page.keyboard.press('Enter');
  const tabs = page.locator('.doc-editor .doc-tab');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.first().locator('.doc-tab-title')).toHaveAttribute('data-placeholder', 'Название вкладки');
  for (const [index, [title, text]] of [['Windows', 'Запустите установщик'], ['Android', 'Скачайте из магазина']].entries()) {
    await tabs.nth(index).locator('.doc-tab-title').click();
    await page.keyboard.type(title!);
    await tabs.nth(index).locator('p').first().click();
    await page.keyboard.type(text!);
  }
  // Третья вкладка кнопкой панели и обратно.
  const toolbar = page.getByRole('toolbar', { name: 'Оформление текста' });
  await toolbar.getByRole('button', { name: 'Добавить вкладку' }).click();
  await expect(tabs).toHaveCount(3);
  await toolbar.getByRole('button', { name: 'Убрать вкладку' }).click();
  await expect(tabs).toHaveCount(2);
  // Вкладок внутри вкладки нет: кнопка недоступна.
  await toolbar.getByRole('button', { name: 'Ещё', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Вкладки' })).toBeDisabled();

  // Колонки во втором абзаце.
  await page.locator('.doc-editor > p').last().click();
  await page.keyboard.type('/колонки');
  await page.keyboard.press('Enter');
  const columns = page.locator('.doc-editor .doc-column');
  await expect(columns).toHaveCount(2);
  for (const [index, text] of ['Было: вручную', 'Стало: само'].entries()) {
    await columns.nth(index).locator('p').first().click();
    await page.keyboard.type(text);
  }

  const doc = parseSolutionDoc(await editorDoc(page));
  expect(doc.blocks.map((b) => b.type)).toEqual(expect.arrayContaining(['tabs', 'columns']));

  // Сервер проверяет документ схемой и рисует его.
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page).toHaveURL(/\?doc=/);
  await expect(page.getByText('Документ сохранён и проверен схемой.')).toBeVisible();
  const preview = page.getByTestId('doc-preview');
  const tablist = preview.getByRole('tablist');
  await expect(tablist.getByRole('tab')).toHaveText(['Windows', 'Android']);
  await expect(preview.getByText('Запустите установщик')).toBeVisible();
  await expect(preview.getByText('Скачайте из магазина')).toBeHidden();

  // Клавиатура: Tab на выбранную вкладку, стрелка вправо открывает вторую, End и Home крайние.
  await tablist.getByRole('tab', { name: 'Windows' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tablist.getByRole('tab', { name: 'Android' })).toHaveAttribute('aria-selected', 'true');
  await expect(tablist.getByRole('tab', { name: 'Android' })).toBeFocused();
  await expect(preview.getByText('Скачайте из магазина')).toBeVisible();
  await expect(preview.getByText('Запустите установщик')).toBeHidden();
  await page.keyboard.press('Home');
  await expect(tablist.getByRole('tab', { name: 'Windows' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tablist.getByRole('tab', { name: 'Android' })).toHaveAttribute('aria-selected', 'true');
  await tablist.getByRole('tab', { name: 'Windows' }).click();
  await expect(preview.getByText('Запустите установщик')).toBeVisible();

  // Колонки: на ноутбуке рядом, на телефоне одна под другой.
  const before = preview.getByText('Было: вручную');
  const after = preview.getByText('Стало: само');
  await page.setViewportSize({ width: 1280, height: 900 });
  let [a, b] = [await before.boundingBox(), await after.boundingBox()];
  expect(b!.x).toBeGreaterThan(a!.x + 100);
  expect(Math.abs(b!.y - a!.y)).toBeLessThan(5);
  await page.setViewportSize({ width: 360, height: 800 });
  [a, b] = [await before.boundingBox(), await after.boundingBox()];
  expect(Math.abs(b!.x - a!.x)).toBeLessThan(5);
  expect(b!.y).toBeGreaterThan(a!.y);
  // Вкладки и колонки на телефоне не шире статьи: лишнее прокручивается внутри полосы вкладок.
  expect(await preview.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const strip = await tablist.boundingBox();
  const box = await preview.boundingBox();
  expect(strip!.x + strip!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);

  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const axe = await new AxeBuilder({ page }).include('[data-testid="doc-preview"]').analyze();
    expect(
      axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
      `${width}`,
    ).toEqual([]);
  }
});
