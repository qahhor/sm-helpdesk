import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Глоссарий статей (веха K5, поток Б, задачи 5 и 6; KB-40, UX-W-15; решения 8-10 плана K5, решение 0241). Управляющий
// добавляет термин с запрещённым вариантом; автор видит подсветку слова в тексте ссылки, заменяет его термином одним
// нажатием, ссылка в абзаце сохраняется, в блоке кода подсветки нет; в пункте списка заменяет вариант клавишами
// Alt+Enter (решение 0244, U-I4). Пункт готовности предупреждает, пока вариант в тексте, и выполнен после замены.
//
// Термин и вариант свои на каждый прогон, тест удаляет только свою строку (решение 0244, U-I7): проекты phone и narrow
// идут параллельно с desktop, а "заказ" из glossary.csv может быть в базе прогона.

const cyrillic = () => Array.from({ length: 5 }, () => 'бвгджзклмнпрстфхцчшщ'[Math.floor(Math.random() * 20)]).join('');
const SUFFIX = cyrillic();
const TERM = `заказ${SUFFIX}`;
const VARIANT = `заявка${SUFFIX}`;
const HREF = 'https://smartup.uz/zayavka';
const tag = () => Math.random().toString(36).slice(2, 8);
const editorArea = (page: Page) => page.locator('.doc-editor');
const saveStatus = (page: Page) => page.getByTestId('save-status');
/** Только своя строка этого прогона. */
const dropTerm = () => dbRows(`delete from hdk_glossary_terms where terms ->> 'ru' = $1`, [TERM]);
/** Серьёзные и критичные нарушения доступности страницы. */
const seriousAxe = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место на ноутбуке');
});

async function open(browser: Browser, key: 'l1' | 'admin'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

test('manager adds a term, the author replaces the highlighted variant in a link with one click, code stays as is', async ({ browser }) => {
  test.setTimeout(120_000);
  try {
    await addTermAndReplace(browser);
  } finally {
    await dropTerm();
  }
});

async function addTermAndReplace(browser: Browser): Promise<void> {
  // Управляющий (admin, уровень 5) добавляет термин формой экрана глоссария.
  const manager = await open(browser, 'admin');
  await manager.goto('/ru/agent/kb/glossary');
  const form = manager.getByTestId('glossary-form');
  await form.locator('#glossary-term-ru').fill(TERM);
  await form.locator('#glossary-term-uz').fill('buyurtma');
  await form.locator('#glossary-forbidden-ru').fill(VARIANT);
  await form.locator('#glossary-note').fill('Документ клиента в Smartup');
  await form.getByRole('button', { name: 'Добавить термин' }).click();
  await expect(manager.getByText('Термин добавлен.')).toBeVisible();
  await expect(manager.getByTestId('kb-glossary')).toContainText(VARIANT);
  expect(await seriousAxe(manager)).toEqual([]);
  await manager.context().close();

  // Автор (первая линия, уровень 2) пишет абзац со ссылкой на слове "заявка" и блок кода с тем же словом.
  const page = await open(browser, 'l1');
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(`Заказ не проводится ${tag()}`);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(`Откройте ${VARIANT}`);
  await page.keyboard.press('Shift+Control+ArrowLeft');
  page.once('dialog', (dialog) => void dialog.accept(HREF));
  await page.getByRole('button', { name: 'Ссылка', exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' по ссылке.');
  await page.keyboard.press('Enter');
  await page.getByRole('toolbar', { name: 'Оформление текста' }).getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByRole('button', { name: 'Текст ошибки или код' }).click();
  await page.keyboard.type(`select * from ${VARIANT}`);
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });

  // Подсветка только в тексте ссылки, в блоке кода её нет; пункт готовности предупреждает.
  const highlight = editorArea(page).locator('.doc-glossary');
  await expect(highlight).toHaveCount(1);
  await expect(highlight).toHaveText(VARIANT);
  await expect(editorArea(page).locator('pre .doc-glossary')).toHaveCount(0);
  await expect(editorArea(page).locator(`a[href="${HREF}"]`)).toHaveText(VARIANT);
  const item = page.getByTestId('solution-review').locator('[data-item="glossary"]');
  await expect(item).toHaveAttribute('data-ok', 'no');
  await expect(item).toHaveAttribute('data-blocking', 'no');

  // Курсор на слове: подсказка с термином и пояснением, замена одним нажатием.
  await highlight.click();
  const hint = page.getByTestId('glossary-hint');
  await expect(hint).toContainText(`«${VARIANT}» не по глоссарию.`);
  await expect(hint).toContainText(`Термин: «${TERM}».`);
  await expect(hint).toContainText('Документ клиента в Smartup');
  expect(await seriousAxe(page)).toEqual([]);
  await hint.getByRole('button', { name: `Заменить на «${TERM}»` }).click();
  await expect(highlight).toHaveCount(0);
  await expect(editorArea(page).locator(`a[href="${HREF}"]`)).toHaveText(TERM);
  await expect(editorArea(page).locator('pre')).toHaveText(`select * from ${VARIANT}`);
  await expect(hint).toHaveCount(0);

  // Замена сохранена автосохранением: ссылка в абзаце на месте, код не тронут; пункт выполнен.
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await expect(item).toHaveAttribute('data-ok', 'yes');
  const [saved] = await dbRows<{ doc: unknown }>(
    `select v.doc from hdk_article_versions v join hdk_articles a on a.article_id = v.article_id where a.number = $1 and v.locale = 'ru' order by v.modified_on desc limit 1`,
    [number],
  );
  type Node = { type?: string; text?: string; marks?: { type: string; attrs?: { href?: string } }[]; content?: Node[] };
  const texts = (node: Node): Node[] => [...(node.type === 'text' ? [node] : []), ...(node.content ?? []).flatMap(texts)];
  const all = ((saved?.doc as { blocks: Node[] }).blocks ?? []).flatMap(texts);
  expect(all.find((node) => node.marks?.some((mark) => mark.type === 'link'))).toEqual({ type: 'text', text: TERM, marks: [{ type: 'link', attrs: { href: HREF } }] });
  expect(JSON.stringify(saved?.doc)).toContain(`select * from ${VARIANT}`);

  // Пункт списка: Shift+Tab поднимает пункт, до кнопки подсказки с клавиатуры не дойти; замена клавишами Alt+Enter.
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByRole('toolbar', { name: 'Оформление текста' }).getByRole('button', { name: 'Список', exact: true }).click();
  await page.keyboard.type(`Создайте ${VARIANT}`);
  const inList = editorArea(page).locator('li .doc-glossary');
  await expect(inList).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(hint).toContainText(`Термин: «${TERM}».`);
  await page.keyboard.press('Alt+Enter');
  await expect(inList).toHaveCount(0);
  await expect(editorArea(page).locator('li')).toContainText(`Создайте ${TERM}`);
  await page.context().close();
}
