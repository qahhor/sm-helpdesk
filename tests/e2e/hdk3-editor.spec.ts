import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// План HDK3, А4: редактор на странице пробы /dev/editor. Команда "/" внутри шага и после текста, ручка у любого блока,
// вставка Markdown, короткая панель кнопок.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'перетаскивание и ручка только с мышью');
});

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };
type Exposed = { __solutionEditor: { getJSON(): Json; commands: { setContent(json: unknown): void; focus(at?: string): void } } };
const docOf = (page: Page) => page.evaluate(() => (window as unknown as Exposed).__solutionEditor.getJSON().content ?? []);
const typesOf = async (page: Page) => (await docOf(page)).map((node) => node.type);
const p = (text = '') => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) });

async function open(page: Page, content: unknown[]) {
  await page.goto('/ru/dev/editor');
  await expect(page.locator('.doc-editor')).toBeVisible();
  await page.waitForFunction(() => '__solutionEditor' in window);
  await page.evaluate((json) => (window as unknown as Exposed).__solutionEditor.commands.setContent({ type: 'doc', content: json }), content);
}

async function paste(page: Page, data: Record<string, string>) {
  await page.evaluate((entries) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) transfer.setData(type, value);
    document.querySelector('.doc-editor')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

test('"/" после текста ставит блок под абзацем, а таблица из шага встаёт после шага', async ({ page }) => {
  await open(page, [p('Сверьте остаток'), { type: 'step', content: [p('Откройте склад')] }, p('Конец')]);
  await page.locator('.doc-editor > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' /загол');
  await expect(page.getByTestId('slash-menu').getByRole('option').first()).toHaveAttribute('data-key', 'heading2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Что дальше');
  expect(await typesOf(page)).toEqual(['paragraph', 'heading', 'step', 'paragraph']);
  await page.locator('.doc-editor .node-step p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/табл');
  await page.keyboard.press('Enter');
  expect(await typesOf(page)).toEqual(['paragraph', 'heading', 'step', 'table', 'paragraph']);
  // Дробь остаётся текстом.
  await page.locator('.doc-editor > p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' 1 / 2');
  await expect(page.getByTestId('slash-menu')).toHaveCount(0);
});

test('ручка появляется у абзаца под мышью, блок переносится за неё целиком', async ({ page }) => {
  await open(page, [p('Первый'), p('Второй'), p('Третий')]);
  const blocks = page.locator('.doc-editor > p');
  const before = await docOf(page);
  await blocks.nth(2).hover();
  const handle = page.getByTestId('block-handle');
  await expect(handle).toBeVisible();
  const [from, to] = [(await handle.boundingBox())!, (await blocks.nth(0).boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 4, to.y + 12, { steps: 8 });
  await page.mouse.move(to.x + 4, to.y + 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await docOf(page)).map((node) => node.content?.[0]?.text)).toEqual(['Третий', 'Первый', 'Второй']);
  // Идентификаторы блоков переезжают вместе с ними.
  expect((await docOf(page)).map((node) => node.attrs?.id).sort()).toEqual(before.map((node) => node.attrs?.id).sort());
});

test('Markdown из буфера становится блоками, обычный текст и вставка без оформления остаются текстом', async ({ page }) => {
  const markdown = '## Поля\n\n| Поле | Тип |\n|---|---|\n| id | string |\n\n- раз\n- **два**\n\n```json\n{"a":1}\n```\n';
  await open(page, [p()]);
  await page.locator('.doc-editor').click();
  await paste(page, { 'text/plain': markdown });
  await expect.poll(async () => (await typesOf(page)).filter((type) => type !== 'paragraph')).toEqual(['heading', 'table', 'bulletList', 'codeBlock']);
  await open(page, [p()]);
  await page.locator('.doc-editor').click();
  await paste(page, { 'text/plain': 'Заказ #15 не проведён' });
  await expect(page.locator('.doc-editor > p').first()).toHaveText('Заказ #15 не проведён');
  // Опасная разметка внутри Markdown в документ не попадает.
  await open(page, [p()]);
  await page.locator('.doc-editor').click();
  await paste(page, { 'text/plain': '## Заголовок\n\n<img src=x onerror="window.__pwned=1"> [ссылка](javascript:alert(1))' });
  await expect(page.locator('.doc-editor h2')).toHaveText('Заголовок');
  expect(await page.evaluate(() => '__pwned' in window)).toBe(false);
  expect(JSON.stringify(await docOf(page))).not.toContain('javascript:');
});

test('панель: десять кнопок и "Ещё", кнопки таблицы только в таблице, выбор помнится', async ({ page }) => {
  await open(page, [p('Текст')]);
  const toolbar = page.getByRole('toolbar', { name: 'Оформление текста' });
  await expect(toolbar.getByRole('button')).toHaveCount(11);
  await page.locator('.doc-editor > p').first().click();
  await toolbar.getByRole('button', { name: 'Таблица' }).click();
  await expect(toolbar.getByRole('button', { name: 'Добавить строку' })).toBeVisible();
  await page.locator('.doc-editor > p').first().click();
  await expect(toolbar.getByRole('button', { name: 'Добавить строку' })).toHaveCount(0);
  const more = toolbar.getByRole('button', { name: 'Ещё', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(toolbar.getByRole('button', { name: 'Предупреждение' })).toBeVisible();
  await page.reload();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  expect((await new AxeBuilder({ page }).include('[role="toolbar"]').analyze()).violations).toEqual([]);
});
