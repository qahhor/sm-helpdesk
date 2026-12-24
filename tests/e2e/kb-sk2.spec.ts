import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { fillSummary, openArticleTab } from './helpers/kb';

// Сценарий SK2 "Правка опубликованной статьи" (веха K1, задача 2; ТЗ 18.6, KB-02, KB-19, KB-61, UX-W-16, UX-W-17).
// Автор нажимает "Править": появляется черновик поверх опубликованной версии, клиент видит прежний текст. Перед
// публикацией автор видит, что изменилось. После публикации переводы помечены устаревшими, изменившиеся блоки
// подсвечены. Публикующий откатывает к версии 1, клиент видит её текст. Вторая линия (agent_l2) пишет и публикует.

const MODULE_CODE = 'e2e-kb-sk2';
const editorArea = (page: Page) => page.locator('.doc-editor');
const saveStatus = (page: Page) => page.getByTestId('save-status');
const tag = () => Math.random().toString(36).slice(2, 8);

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

let number = 0;
const title = `Остаток не пересчитывается ${tag()}`;

async function staffPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  return context.newPage();
}

async function clientText(browser: Browser): Promise<string> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto(`/ru/help/a/${number}`);
  const text = (await page.getByTestId('solution-page').textContent()) ?? '';
  await context.close();
  return text;
}

test('author presses Edit, a draft appears over the published version, the client page shows the old text', async ({ browser }) => {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (SK2)", "uz": "Ombor (SK2)", "en": "Warehouse (SK2)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const page = await staffPage(browser);
  // Версия 1: текст, "коротко", версия Smartup; публикация.
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Склад (SK2)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.type('Остаток пересчитывается ночью');
  await editorArea(page).locator('.node-step p').first().click();
  await page.keyboard.type('Откройте раздел Склад');
  await page.getByLabel('Коротко').fill('Остаток пересчитывается ночью. Утром он верный.');
  await openArticleTab(page, 'Свойства');
  await page.getByLabel('Версия Smartup').fill('5.12');
  await openArticleTab(page, 'Проверка');
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });

  // Клиент видит "коротко" первым блоком и версию Smartup.
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const clientPage = await client.newPage();
  await clientPage.goto(`/ru/help/a/${number}`);
  await expect(clientPage.getByTestId('solution-summary')).toContainText('Остаток пересчитывается ночью. Утром он верный.');
  // Первым блоком: перед первым блоком текста статьи (проверка K1-K2, F3, M3).
  const summaryFirst = await clientPage.evaluate(() => {
    const summary = document.querySelector('[data-testid="solution-summary"]');
    const block = document.querySelector('[data-testid="solution-page"] [data-block]');
    return Boolean(summary && block && summary.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(summaryFirst).toBe(true);
  await expect(clientPage.getByTestId('solution-page')).toContainText('Актуально для версии Smartup 5.12');
  await client.close();

  // Опубликованная статья открыта для чтения с кнопкой "Править".
  await page.goto(`/ru/agent/solutions/${number}`);
  await expect(page.getByTestId('start-edit')).toBeVisible();
  await expect(editorArea(page)).toHaveAttribute('contenteditable', 'false');
  let axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  await page.getByRole('button', { name: 'Править' }).click();
  await expect(page.getByTestId('draft-over-published')).toHaveText('Черновик поверх опубликованной версии 1');
  await expect(editorArea(page)).toHaveAttribute('contenteditable', 'true');
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' и утром');
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  // Клиент читает прежнюю копию (KB-19).
  const text = await clientText(browser);
  expect(text).toContain('Остаток пересчитывается ночью');
  expect(text).not.toContain('ночью и утром');
  await page.context().close();
});

test('author sees what changed before publishing', async ({ browser }) => {
  const page = await staffPage(browser);
  await page.goto(`/ru/agent/solutions/${number}`);
  await page.getByTestId('what-changed').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-diff="changed"]')).toHaveCount(1);
  await expect(dialog.locator('ins')).toContainText('и утром');
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(axe.violations).toEqual([]);
  await page.keyboard.press('Escape');
  await page.context().close();
});

test('after publishing translations are marked outdated and the changed blocks are highlighted', async ({ browser }) => {
  const page = await staffPage(browser);
  // Перевод на английский: сделан с версии 1 до публикации черновика. Черновик оригинала остаётся.
  await page.goto(`/ru/agent/solutions/${number}?locale=en`);
  await page.getByRole('button', { name: 'Перевести самому' }).click();
  await expect(editorArea(page)).toBeVisible();
  await expect(saveStatus(page)).toBeVisible();
  // Перевод начинается без "Коротко": его пишет переводчик (решение владельца 0220, пункт 6).
  await fillSummary(page, number, 'Stock is recalculated at night. In the morning it is correct.', 'en');
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });

  // Публикация черновика оригинала: сначала разница, потом подтверждение.
  await page.goto(`/ru/agent/solutions/${number}`);
  const review = page.getByTestId('solution-review');
  // С клавиатуры: фокус переходит в окно разницы, "Отмена" возвращает его на кнопку (проверка K1-K2, F6).
  const publishButton = review.getByRole('button', { name: 'Опубликовать' });
  await publishButton.focus();
  await page.keyboard.press('Enter');
  const changes = page.getByTestId('publish-changes');
  await expect(changes.getByRole('heading', { name: 'Перед публикацией: что изменилось' })).toBeFocused();
  await changes.getByRole('button', { name: 'Отмена' }).click();
  await expect(publishButton).toBeFocused();
  await publishButton.click();
  await expect(changes.locator('ins')).toContainText('и утром');
  // Правка после открытия разницы: подтвердить нельзя, пока разница не перестроена (проверка K1-K2, F2).
  await editorArea(page).locator('.node-step p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' в окне');
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const confirm = changes.getByRole('button', { name: 'Подтвердить публикацию' });
  await expect(confirm).toBeDisabled();
  await expect(changes).toContainText('После открытия разницы текст изменился');
  await changes.getByRole('button', { name: 'Обновить разницу' }).click();
  await expect(changes.locator('ins', { hasText: 'окне' }).first()).toBeVisible();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  expect(await clientText(browser)).toContain('ночью и утром');
  expect(await clientText(browser)).toContain('Откройте раздел Склад в окне');

  // Перевод устарел, изменившийся блок оригинала подсвечен у перевода.
  await expect(page.getByTestId('solution-languages')).toContainText('Устарел');
  await page.goto(`/ru/agent/solutions/${number}?locale=en`);
  // Изменились два блока: симптом ("и утром") и шаг ("в окне").
  await expect(page.getByTestId('solution-original').locator('[data-changed="yes"]')).toHaveCount(2);
  await page.context().close();
});

test('publisher rolls back to version 1 and the client sees it', async ({ browser }) => {
  const page = await staffPage(browser);
  await page.goto(`/ru/agent/solutions/${number}`);
  await openArticleTab(page, 'История');
  const history = page.getByTestId('version-history');
  await expect(history.locator('[data-version="2"]')).toContainText('Опубликована');
  // Сравнение двух версий в истории.
  await history.getByLabel('Прежняя').selectOption({ label: '1' });
  await history.getByLabel('Новая', { exact: true }).selectOption({ label: '2' });
  await history.getByRole('button', { name: 'Сравнить' }).click();
  await expect(history.getByTestId('version-comparison').locator('ins').first()).toContainText('и утром');
  // Откат: новая версия 3 с текстом версии 1, история сохранена.
  await history.getByRole('button', { name: 'Откатить к версии 1' }).click();
  // Откат это срочная правка: второй сотрудник последующей проверки обязателен (находка B5, решение 0216).
  await page.getByTestId('rollback-confirm').getByLabel('Последующая проверка').selectOption({ index: 1 });
  await page.getByTestId('rollback-confirm').getByRole('button', { name: 'Откатить и опубликовать' }).click();
  await expect(page.getByText('Опубликована новая версия с текстом прежней.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('version-history').locator('[data-version="3"]')).toContainText('Опубликована');
  await expect(page.getByTestId('version-history').locator('[data-version="1"]')).toContainText('Прежняя');
  const text = await clientText(browser);
  expect(text).toContain('Остаток пересчитывается ночью');
  expect(text).not.toContain('ночью и утром');
  const [row] = await dbRows<{ n: number }>(`select count(*)::int as n from hdc_audit_log where action = 'solution.rolled_back' and object_id = (select article_id::text from hdk_articles where number = $1)`, [number]);
  expect(row?.n).toBe(1);
  // Выбранный второй сотрудник получил последующую проверку отката (KB-44, решение 0216, п. 5).
  const followUp = await dbRows<{ state: string }>(
    `select r.state from hdk_reviews r join hdk_article_versions v on v.version_id = r.version_id
      where r.kind = 'follow_up' and v.number = 3 and v.locale = 'ru' and v.article_id = (select article_id from hdk_articles where number = $1)`,
    [number],
  );
  expect(followUp).toEqual([{ state: 'requested' }]);
  await page.context().close();
});
