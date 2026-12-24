import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { fillSummary } from './helpers/kb';

// Повторно используемый блок в двух статьях (веха K1, задачи 1 и 6; KB-27, KB-66; решения 0201 и 0206). Автор создаёт
// блок и публикует его, вставляет командой "/" и окном выбора в две статьи, статьи публикуются; затем автор правит
// блок в одном месте, публикующий публикует его, и обе страницы клиента показывают новый текст. Вторая линия
// (agent_l2) пишет и публикует в пространстве "Для клиентов".

const MODULE_CODE = 'e2e-kb-reusable';
const tag = Math.random().toString(36).slice(2, 8);
const blockName = `Перезапуск кассы ${tag}`;
const editorArea = (page: Page) => page.locator('.doc-editor').first();
const saveStatus = (page: Page) => page.getByTestId('save-status');

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

async function staffPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  return context.newPage();
}

async function clientText(browser: Browser, number: number): Promise<string> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto(`/ru/help/a/${number}`);
  const text = (await page.getByTestId('solution-page').textContent()) ?? '';
  await context.close();
  return text;
}

/** Статья с блоком: "/" в пустом абзаце, окно выбора, шаг, публикация. */
async function articleWithBlock(page: Page, title: string, beyondPage?: string): Promise<number> {
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Касса (блоки)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.type('Чек не печатается после обновления');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/повтор');
  await expect(page.getByRole('listbox', { name: 'Вставить блок' }).getByRole('option', { selected: true })).toHaveAttribute('data-key', 'reusableBlock');
  await page.keyboard.press('Enter');
  const picker = page.getByTestId('reusable-picker');
  await expect(picker).toBeVisible();
  if (beyondPage) {
    await expect(picker.getByRole('button', { name: `Вставить: ${blockName}` })).toHaveCount(0);
    await picker.getByLabel('Поиск по названию').fill('missing-' + tag);
    await expect(picker.locator('[data-empty]')).toBeVisible();
  }
  await picker.getByLabel('Поиск по названию').fill(tag);
  await picker.getByRole('button', { name: `Вставить: ${blockName}` }).click();
  await expect(picker).toHaveCount(0);
  // Заставка блока в редакторе: название, содержимого нет.
  await expect(editorArea(page).locator('[data-reusable-block]')).toContainText(blockName);
  await editorArea(page).locator('.node-step p').first().click();
  await page.keyboard.type('Откройте раздел Касса');
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  if (beyondPage) {
    await page.reload();
    const block = editorArea(page).locator('[data-reusable-block]');
    await expect(block).toContainText(blockName);
    await expect(block.getByRole('link')).toHaveAttribute('href', new URL(beyondPage).pathname);
  }
  await fillSummary(page, number);
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  return number;
}

test('author creates a block, inserts it with slash into two articles, publisher publishes the block and both help pages change', async ({ browser }) => {
  // Самый длинный сценарий рабочего места: две статьи, блок, публикация и проверка клиента. На медленной машине (Docker
  // Desktop, приёмка KA) все шаги проходят, но не укладываются в 30 секунд по умолчанию.
  test.slow();
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса (блоки)", "uz": "Kassa (bloklar)", "en": "Till (blocks)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const page = await staffPage(browser);

  // Блок пространства "Для клиентов": создание, черновик, публикация.
  await page.goto('/ru/agent/kb/blocks');
  await page.getByLabel('Название').fill(blockName);
  await page.getByRole('button', { name: 'Создать блок' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/blocks\/[0-9a-f-]{36}/);
  const blockPage = page.url().split('?')[0]!;
  const draft = page.getByTestId('block-draft-ru');
  await draft.locator('.doc-editor').click();
  await page.keyboard.type('Перезапустите кассу и дождитесь обмена');
  await draft.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(draft.getByText('Черновик сохранён')).toBeVisible();
  await page.getByRole('button', { name: 'Опубликовать черновик: Русский' }).click();
  await expect(page.getByText('Блок опубликован, статьи с ним обновлены.')).toBeVisible();

  // У первого выбора нужный блок остаётся за порцией, загруженной вместе со статьёй.
  const later = await dbRows<{ block_id: string }>(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
    select space_id, 'Подсказка ' || n, 'clients', 'ru' from hdk_spaces cross join generate_series(1, 200) n
    where code = 'clients' returning block_id`);
  let first: number;
  try {
    expect(later).toHaveLength(200);
    first = await articleWithBlock(page, `Чек не печатается, первая ${tag}`, blockPage);
  } finally {
    await dbRows('delete from hdk_reusable_blocks where block_id = any($1)', [later.map(row => row.block_id)]);
  }
  const second = await articleWithBlock(page, `Чек не печатается, вторая ${tag}`);
  for (const number of [first, second]) {
    const text = await clientText(browser, number);
    expect(text).toContain('Перезапустите кассу и дождитесь обмена');
    // Название блока читателю не показывается: только его текст.
    expect(text).not.toContain(blockName);
  }

  // Правка в одном месте: черновик блока не виден клиенту до публикации, публикация меняет обе статьи.
  await page.goto(blockPage);
  await expect(page.getByTestId('block-draft-ru')).toBeVisible();
  await page.getByTestId('block-draft-ru').locator('.doc-editor p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' (версия 2)');
  await page.getByTestId('block-draft-ru').getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(page.getByTestId('block-draft-ru').getByText('Черновик сохранён')).toBeVisible();
  expect(await clientText(browser, first)).not.toContain('(версия 2)');
  await page.getByRole('button', { name: 'Опубликовать черновик: Русский' }).click();
  await expect(page.getByText('Блок опубликован, статьи с ним обновлены.')).toBeVisible();
  for (const number of [first, second]) expect(await clientText(browser, number)).toContain('Перезапустите кассу и дождитесь обмена (версия 2)');
  // Страница блока со списком использований: без серьёзных замечаний axe, ссылки в тексте различимы (проверка K1-K2, F7).
  await page.goto(blockPage);
  await expect(page.getByRole('main').getByRole('link', { name: new RegExp(`${first}$`) }).first()).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await page.context().close();
});
