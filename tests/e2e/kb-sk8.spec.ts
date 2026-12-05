import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { storageStateOf } from './helpers/staff';

// Сценарий SK8 "Перенос материалов" (веха KA, задача 2; ТЗ 18.6, 18.15; KB-06, KB-29; решения 0247-0249, 0253, 0260).
// Шаг 1: управляющий загружает учебный Markdown через форму импорта. Шаг 2: импорт создаёт черновик с сохранением
// структуры, отчёт показывает итог и ведёт в редактор. Шаг 3: черновик проходит обычный путь до публикации (полный
// SK1 с рецензией проверяет kb-sk1.spec.ts). Шаг 4: после публикации прежний адрес из импорта становится
// перенаправлением на статью. Загрузка страниц сайта по HTTPS (откуда берётся прежний адрес) в браузерном тесте
// недоступна: её проверяет kb-imports.test.ts с заглушкой загрузки, здесь прежний адрес ставится строке импорта так
// же, как его ставит импорт сайта.

const tag = Math.random().toString(36).slice(2, 8);
const MODULE_CODE = 'e2e-kb-sk8';

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

test('SK8: Markdown import creates a structured draft and a report, the draft is published, the old address redirects to it', async ({ browser }) => {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (SK8)", "uz": "Ombor (SK8)", "en": "Warehouse (SK8)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const context = await browser.newContext({ storageState: storageStateOf('admin') });
  const page = await context.newPage();
  const title = `Памятка по пересорту ${tag}`;
  const markdown = [`# ${title}`, '', 'Пересорт исправляется одним документом.', '', '## Шаги', '', '1. Откройте раздел Склад.', '2. Создайте документ пересорта.', ''].join('\n');

  // Шаг 1: форма импорта, источник Markdown, пространство "Для клиентов".
  await page.goto('/ru/agent/kb/imports');
  await page.getByLabel('Источник').selectOption({ label: 'Markdown' });
  await page.locator('#import-space').selectOption('clients');
  await page.locator('#import-locale').selectOption('ru');
  await page.locator('#import-upload').setInputFiles({ name: `pamyatka-${tag}.md`, mimeType: 'text/markdown', buffer: Buffer.from(markdown, 'utf8') });
  await page.getByRole('button', { name: 'Начать импорт' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/imports\?run=/, { timeout: 15_000 });

  // Шаг 2: фоновый процесс разбирает файл; отчёт показывает созданный черновик со ссылкой в редактор.
  const report = page.locator('[aria-labelledby="import-report"]');
  await expect
    .poll(
      async () => {
        await page.reload();
        return (await report.textContent()) ?? '';
      },
      { timeout: 60_000, intervals: [2_000] },
    )
    .toContain('Черновик создан');
  await report.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+\?locale=ru/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  // Структура сохранена: заголовок раздела и нумерованный список шагов.
  const editor = page.locator('.doc-editor');
  await expect(editor.locator('h2')).toContainText('Шаги');
  await expect(editor.locator('ol li')).toHaveCount(2);

  // Прежний адрес строки импорта (его ставит импорт страниц сайта): после публикации он начнёт перенаправлять.
  const oldPath = `/kb/staraya-pamyatka-${tag}`;
  await dbRows(`update hdk_import_items set old_path = $2 where article_id = (select article_id from hdk_articles where number = $1)`, [number, oldPath]);
  await dbRows(`update hdk_articles set module_id = (select module_id from hdr_product_modules where code = $2) where number = $1`, [number, MODULE_CODE]);

  // Шаг 3: обычный путь автора. Импорт создаёт инструкцию, а нумерованный список остаётся списком: шаг, без которого
  // инструкция не публикуется, автор добавляет командой "/шаг" (найдено при приёмке KA, решение 0260). Публикация в
  // пространстве "Для клиентов" без рецензии (решение 0144).
  await page.reload();
  await editor.locator('p', { hasText: 'Пересорт исправляется одним документом.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/шаг');
  await expect(page.getByRole('listbox', { name: 'Вставить блок' }).getByRole('option', { selected: true })).toHaveAttribute('data-key', 'step');
  await page.keyboard.press('Enter');
  await page.keyboard.type(`Проведите документ пересорта ${tag}`);
  await fillSummary(page, number, `Пересорт исправляется одним документом ${tag}.`);
  const review = page.getByTestId('solution-review');
  await expect(review).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  await review.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });

  // Шаг 4: прежний адрес записан в журнал перенаправлений на эту статью. Статья для клиентов: посетитель без входа
  // по прежнему адресу получает "не найдено" и не узнаёт заголовок (K-I14); 308 для публичной цели проверяет
  // kb-public.spec.ts.
  const [redirect] = await dbRows<{ number: string }>(
    `select a.number from hdk_redirects r join hdk_articles a on a.article_id = r.to_article_id where r.from_path = $1`,
    [oldPath],
  );
  expect(Number(redirect?.number)).toBe(number);
  const anonymous = await browser.newContext();
  const visitor = await anonymous.request.get(`/ru${oldPath}`, { maxRedirects: 0 });
  expect(visitor.status()).toBe(404);
  expect(await visitor.text()).not.toContain(title);
  await anonymous.close();
  await context.close();
});
