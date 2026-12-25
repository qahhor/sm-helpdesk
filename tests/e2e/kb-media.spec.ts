import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Медиатека (веха K1, задача 4; KB-41; решение 0204): снимок загружается в медиатеку, получает описание на трёх языках
// и вставляется в две статьи из окна снимка без повторной загрузки. Статья для клиентов с изображением без описания
// не публикуется: пункт готовности "Изображения описаны на языке статьи".

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'медиатека проверяется на ноутбуке сотрудника');
});

const editorArea = (page: Page) => page.locator('.doc-editor');
const resetUploads = () => dbRows(`delete from hdc_rate_limits where code like 'kb-upload-%'`);

/** PNG, нарисованный в браузере: цвет делает снимок своим для каждого теста (повтор по хешу его не находит). */
async function png(page: Page, shade: number): Promise<Buffer> {
  const bytes = await page.evaluate(async (value) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `rgb(${value % 256}, 80, 160)`;
    ctx.fillRect(0, 0, 320, 200);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, shade);
  return Buffer.from(bytes);
}

async function createSolution(page: Page, title: string): Promise<number> {
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  await expect(editorArea(page)).toBeVisible();
  return Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
}

/** Изображение из медиатеки в шаг: окно снимка, "Из медиатеки", поиск по имени, "Вставить". */
async function insertFromLibrary(page: Page, fileName: string) {
  await editorArea(page).locator('.node-step p').first().click();
  await page.getByRole('toolbar', { name: 'Оформление текста' }).getByRole('button', { name: 'Изображение' }).click();
  const dialog = page.getByRole('dialog', { name: 'Снимок экрана' });
  await dialog.getByRole('button', { name: 'Из медиатеки' }).click();
  const picker = dialog.getByTestId('media-picker');
  await picker.getByLabel('Поиск по имени или описанию').fill(fileName);
  const item = picker.locator('li', { hasText: 'Окно склада' });
  await expect(item).toHaveCount(1);
  await item.getByRole('button', { name: 'Вставить' }).click();
  await expect(dialog).toBeHidden();
  await expect(editorArea(page).locator('.node-step img[data-file-id]')).toBeVisible();
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
}

test.describe('author', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('author uploads a screenshot, fills alt in three languages and inserts it into two articles', async ({ page }) => {
    // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
    test.setTimeout(90_000);
    await resetUploads();
    const fileName = `sklad-${Date.now()}.png`;
    await page.goto('/ru/agent/kb/media');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Медиатека');
    await page.getByLabel('Пространство загрузки').selectOption('clients');
    await page.getByLabel('Файл изображения').setInputFiles({ name: fileName, mimeType: 'image/png', buffer: await png(page, Date.now()) });
    await page.getByRole('button', { name: 'Загрузить' }).click();
    await expect(page.getByText('Изображение загружено и проверено.')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Имя файла или описание').fill(fileName);
    await page.getByRole('button', { name: 'Показать' }).click();
    const card = page.getByTestId('kb-media').locator('li[data-media]', { hasText: fileName });
    await expect(card).toHaveCount(1);
    const mediaId = (await card.getAttribute('data-media'))!;
    await card.getByLabel('Описание: Русский').fill('Окно склада с остатком');
    await card.getByLabel('Описание: Узбекский').fill('Ombor oynasi');
    await card.getByLabel('Описание: Английский').fill('Warehouse window');
    await card.getByLabel('Версия Smartup').fill('5.12');
    await card.getByRole('button', { name: 'Сохранить описание' }).click();
    await expect(page.getByText('Описание сохранено.')).toBeVisible();
    const [row] = await dbRows<{ alt: Record<string, string>; product_version: string }>(`select alt, product_version from hdk_media where media_id = $1`, [mediaId]);
    expect(row).toEqual({ alt: { ru: 'Окно склада с остатком', uz: 'Ombor oynasi', en: 'Warehouse window' }, product_version: '5.12' });

    const first = await createSolution(page, `Склад один ${Date.now()}`);
    await insertFromLibrary(page, fileName);
    const second = await createSolution(page, `Склад два ${Date.now()}`);
    await insertFromLibrary(page, fileName);
    const usages = await dbRows<{ number: string }>(
      `select distinct a.number::text from hdk_media_usages u join hdk_articles a on a.article_id = u.article_id where u.media_id = $1 order by 1`,
      [mediaId],
    );
    expect(usages.map((u) => Number(u.number)).sort()).toEqual([first, second].sort());
    // Хранится один раз: одна строка медиатеки с этим именем.
    expect((await dbRows(`select 1 from hdk_media where file_name = $1`, [fileName])).length).toBe(1);
    await page.goto(`/ru/agent/kb/media?q=${encodeURIComponent(fileName)}`);
    await expect(page.getByTestId('kb-media').locator(`li[data-media="${mediaId}"]`)).toContainText('Статей: 2');
  });
});

test.describe('publisher', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('clients article with an image without alt is not ready until the alt is filled', async ({ page }) => {
    await resetUploads();
    const fileName = `bez-opisaniya-${Date.now()}.png`;
    await page.goto('/ru/agent/kb/media');
    await page.getByLabel('Пространство загрузки').selectOption('clients');
    await page.getByLabel('Файл изображения').setInputFiles({ name: fileName, mimeType: 'image/png', buffer: await png(page, Date.now() + 7) });
    await page.getByRole('button', { name: 'Загрузить' }).click();
    await expect(page.getByText('Изображение загружено и проверено.')).toBeVisible({ timeout: 30_000 });
    const [media] = await dbRows<{ media_id: string }>(`select media_id from hdk_media where file_name = $1`, [fileName]);
    await createSolution(page, `Без описания ${Date.now()}`);
    await editorArea(page).locator('.node-step p').first().click();
    await page.getByRole('toolbar', { name: 'Оформление текста' }).getByRole('button', { name: 'Изображение' }).click();
    const dialog = page.getByRole('dialog', { name: 'Снимок экрана' });
    await dialog.getByRole('button', { name: 'Из медиатеки' }).click();
    await dialog.getByTestId('media-picker').getByLabel('Поиск по имени или описанию').fill(fileName);
    await dialog.getByTestId('media-picker').locator(`li[data-media="${media!.media_id}"]`).getByRole('button', { name: 'Вставить' }).click();
    await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
    const item = page.getByTestId('solution-review').locator('[data-item="mediaAlt"]');
    await expect(item).toHaveAttribute('data-ok', 'no');
    await expect(item).toHaveAttribute('data-blocking', 'yes');
    const url = page.url();
    // Описание в медиатеке закрывает пункт.
    await page.goto(`/ru/agent/kb/media?q=${encodeURIComponent(fileName)}`);
    const card = page.getByTestId('kb-media').locator(`li[data-media="${media!.media_id}"]`);
    await card.getByLabel('Описание: Русский').fill('Окно настроек');
    await card.getByRole('button', { name: 'Сохранить описание' }).click();
    await expect(page.getByText('Описание сохранено.')).toBeVisible();
    await page.goto(url);
    await expect(page.getByTestId('solution-review').locator('[data-item="mediaAlt"]')).toHaveAttribute('data-ok', 'yes');
  });
});
