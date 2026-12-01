import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, type StaffKey, storageStateOf } from './helpers/staff';

// Согласование повторно используемого блока публичной статьи (W15, строка A2.1; решение 0225): блок Справки стоит в
// статье, открытой всем, поэтому его текст проходит оба шага правила Справки на странице блока. Автор (первая линия)
// правит черновик и выбирает рецензента, вторая линия утверждает шаг 1 и назначает Customer Care, Customer Care
// отмечает "нет данных клиентов", утверждает и публикует. До шагов кнопки публикации нет.

const tag = Math.random().toString(36).slice(2, 8);
const blockName = `Проверка блока ${tag}`;
const paragraph = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

async function as(browser: Browser, key: StaffKey, path: string): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

test('block of a public article goes through both Help steps on the block page and is then published', async ({ browser }) => {
  // Подготовка под суперпользователем: блок Справки с опубликованной версией и черновик публичной статьи с этим блоком
  // (использование блока пишет триггер версии статьи от актора system).
  const [{ block_id: blockId }] = await dbRows<{ block_id: string }>(
    `insert into hdk_reusable_blocks (space_id, name, audience, original_locale) select space_id, $1, 'public', 'ru' from hdk_spaces where code = 'help' returning block_id`,
    [blockName],
  );
  // Опубликованную версию триггер пускает от системы и публикующего: суперпользователь ставит актора system.
  await dbRows(
    `with actor as (select set_config('app.actor_type', 'system', true))
     insert into hdk_reusable_block_versions (block_id, locale, number, doc, state) select $1, 'ru', 1, $2, 'published' from actor`,
    [blockId, JSON.stringify({ version: 1, blocks: [paragraph('blockpara01', 'Перезапустите кассу')] })],
  );
  const [{ article_id: articleId }] = await dbRows<{ article_id: string }>(
    `insert into hdk_articles (audience, original_locale, space_id) select 'public', 'ru', space_id from hdk_spaces where code = 'help' returning article_id`,
  );
  await dbRows(
    `with actor as (select set_config('app.actor_type', 'system', true))
     insert into hdk_article_versions (article_id, locale, number, title, doc, state) select $1, 'ru', 1, $2, $3, 'draft' from actor`,
    [articleId, `Касса с блоком ${tag}`, JSON.stringify({ version: 1, blocks: [paragraph('pwhat00001', 'Чек не печатается'), { type: 'reusableBlock', attrs: { id: 'reuse00001', blockId } }] })],
  );
  const path = `/ru/agent/kb/blocks/${blockId}`;

  // Автор: правка черновика и отправка рецензенту второй линии.
  const author = await as(browser, 'l1', path);
  const panel = (page: Page) => page.getByTestId('block-review-ru');
  await expect(panel(author).getByText('Блок стоит в статье, открытой всем.')).toBeVisible();
  const draft = author.getByTestId('block-draft-ru');
  await draft.locator('.doc-editor p').first().click();
  await author.keyboard.press('End');
  await author.keyboard.type(' и дождитесь обмена');
  await draft.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(draft.getByText('Черновик сохранён')).toBeVisible();
  await author.reload();
  await panel(author).getByLabel('Рецензент первого шага').selectOption({ label: staffAccount('l2').name });
  await panel(author).getByRole('button', { name: 'Отправить на проверку' }).click();
  await expect(author.getByText('Блок отправлен на проверку.')).toBeVisible();
  await expect(panel(author).getByText('ждёт решения')).toBeVisible();
  await author.context().close();

  // Вторая линия: шаг 1, следующий рецензент Customer Care (последний шаг Справки утверждает только эта роль).
  const tech = await as(browser, 'l2', '/ru/agent/notifications');
  await tech.getByRole('button', { name: 'Повторно используемый блок ждёт вашей проверки' }).first().click();
  await expect(tech).toHaveURL(new RegExp(`/ru/agent/kb/blocks/${blockId}`));
  await panel(tech).getByLabel('Следующий рецензент').selectOption({ label: staffAccount('care').name });
  await panel(tech).getByRole('button', { name: 'Утвердить' }).click();
  await expect(tech.getByText('Шаг проверки утверждён.')).toBeVisible();
  await tech.context().close();

  // Customer Care: до своего решения кнопки публикации нет; отметка, утверждение, публикация.
  const care = await as(browser, 'care', path);
  await expect(care.getByRole('button', { name: 'Опубликовать черновик: Русский' })).toHaveCount(0);
  await panel(care).getByLabel('В блоке нет данных клиентов').check();
  await panel(care).getByRole('button', { name: 'Утвердить' }).click();
  await expect(care.getByText('Шаг проверки утверждён.')).toBeVisible();
  await expect(panel(care).getByText('Все шаги пройдены.')).toBeVisible();
  const axe = await new AxeBuilder({ page: care }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await care.getByRole('button', { name: 'Опубликовать черновик: Русский' }).click();
  await expect(care.getByText('Блок опубликован, статьи с ним обновлены.')).toBeVisible();
  const [version] = await dbRows<{ state: string; doc: string }>(`select state, doc::text as doc from hdk_reusable_block_versions where block_id = $1 and number = 2`, [blockId]);
  expect(version).toMatchObject({ state: 'published' });
  expect(version!.doc).toContain('и дождитесь обмена');
  await care.context().close();
});
