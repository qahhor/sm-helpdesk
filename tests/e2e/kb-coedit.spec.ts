import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';

// Правка статьи вдвоём (план EXT1-4, шаг 4c, KX-5; решение 0346). Два сотрудника в двух браузерах: первый держит
// черновик, второй нажимает "Править вместе". Каждый правит свой блок, оба изменения сохраняются в одном черновике.
// Блок, который правит другой, подписан "Правит {имя}" и не меняется: набранное в нём не попадает в документ.

const editorArea = (page: Page) => page.locator('.doc-editor');
const saveStatus = (page: Page) => page.getByTestId('save-status');
const tag = () => Math.random().toString(36).slice(2, 8);

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место на ноутбуке');
});

async function open(browser: Browser, key: 'l1' | 'l2'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

test('two staff edit different blocks of one article, the busy block is closed with a clear label', async ({ browser }) => {
  test.setTimeout(150_000);
  const first = await open(browser, 'l1');
  await first.goto('/ru/agent/solutions/new');
  const title = `Правка вдвоём ${tag()}`;
  await first.getByLabel('Заголовок').fill(title);
  await first.getByRole('button', { name: 'Создать' }).click();
  await expect(first).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(first.url())?.[1]);
  await editorArea(first).locator(':scope > p').first().click();
  await first.keyboard.type('Первый абзац');
  await first.keyboard.press('Enter');
  await first.keyboard.type('Второй абзац');
  await expect(saveStatus(first)).toHaveText(/Сохранено в/, { timeout: 15_000 });

  // Второй видит, кто правит, и входит соавтором.
  const second = await open(browser, 'l2');
  await second.goto(`/ru/agent/solutions/${number}`);
  const banner = second.getByTestId('lock-banner');
  await expect(banner).toContainText(`Правит ${staffAccount('l1').name} с`);
  await banner.getByRole('button', { name: 'Править вместе' }).click();
  await expect(second.getByTestId('coedit-joined')).toBeVisible();
  await expect(editorArea(second)).toHaveAttribute('contenteditable', 'true');

  // Первый занимает первый абзац, второй второй.
  await editorArea(first).locator(':scope > p').first().click();
  await first.keyboard.press('End');
  await first.waitForTimeout(1500);
  await editorArea(second).locator(':scope > p').nth(1).click();
  await second.keyboard.press('End');

  // Второй видит занятый блок с подписью и не может в нём писать.
  // Сигнал о переходе в другой блок уходит через секунду покоя: подпись переезжает на первый абзац.
  const busy = editorArea(second).locator(':scope > p').first();
  await expect(busy).toHaveClass(/doc-block-busy/, { timeout: 10_000 });
  await expect(busy).toHaveAttribute('data-busy-by', `Правит ${staffAccount('l1').name}`);
  await expect(editorArea(second).locator('.doc-block-busy')).toHaveCount(1);
  await expect(second.getByTestId('coedit-presence')).toContainText(staffAccount('l1').name);
  await busy.click();
  await second.keyboard.type(' чужое');
  await expect(busy).not.toContainText('чужое');

  // Каждый пишет в свой блок.
  await editorArea(second).locator(':scope > p').nth(1).click();
  await second.keyboard.press('End');
  await second.keyboard.type(' от второго');
  await editorArea(first).locator(':scope > p').first().click();
  await first.keyboard.press('End');
  await first.keyboard.type(' от первого');

  // Оба изменения в одном черновике, у обоих на экране.
  await expect
    .poll(
      async () => {
        const [row] = await dbRows<{ doc: { blocks: { content?: { text: string }[] }[] } }>(
          `select doc from hdk_article_versions where article_id = (select article_id from hdk_articles where number = $1) and state = 'draft'`,
          [number],
        );
        return (row?.doc.blocks ?? []).map((block) => block.content?.map((t) => t.text).join('') ?? '');
      },
      { timeout: 40_000 },
    )
    .toEqual(expect.arrayContaining(['Первый абзац от первого', 'Второй абзац от второго']));
  await expect(editorArea(first).locator(':scope > p').nth(1)).toHaveText('Второй абзац от второго', { timeout: 40_000 });
  await expect(editorArea(second).locator(':scope > p').first()).toHaveText('Первый абзац от первого', { timeout: 40_000 });
  await first.context().close();
  await second.context().close();
});
