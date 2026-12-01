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

// Рецензент выбирается по идентификатору, а не по имени: на базе, где браузерные тесты уже шли, есть сотрудники прошлого
// прогона с теми же именами, и выбор по имени отправлял запрос одному из них (второй прогон на той же базе).
const userId = async (key: StaffKey) => (await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount(key).email]))[0]!.id;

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
  await panel(author).getByLabel('Рецензент первого шага').selectOption(await userId('l2'));
  await panel(author).getByRole('button', { name: 'Отправить на проверку' }).click();
  await expect(author.getByText('Блок отправлен на проверку.')).toBeVisible();
  await expect(panel(author).getByText('ждёт решения')).toBeVisible();
  // Автор не публикует: кнопки публикации у него нет ни до, ни после отправки (проверка W15, M5).
  await expect(author.getByRole('button', { name: 'Опубликовать черновик: Русский' })).toHaveCount(0);
  await author.context().close();

  // Вторая линия: шаг 1, следующий рецензент Customer Care (последний шаг Справки утверждает только эта роль).
  // Запрос виден и в "Моих задачах" рецензента, как задача проверки статьи (решение 0228, пункт 4).
  const tech = await as(browser, 'l2', '/ru/agent/kb/tasks');
  const task = tech.locator('section[data-group="blockReviews"]').locator(`[data-block-task="${blockId}"]`);
  await expect(task).toContainText('Шаг 1 из 2');
  await expect(task.getByRole('link', { name: blockName })).toHaveAttribute('href', `/ru/agent/kb/blocks/${blockId}#block-ru`);
  await tech.goto('/ru/agent/notifications');
  await tech.getByRole('button', { name: 'Повторно используемый блок ждёт вашей проверки' }).first().click();
  await expect(tech).toHaveURL(new RegExp(`/ru/agent/kb/blocks/${blockId}`));
  // Вторая линия утверждает шаг, но не публикует.
  await expect(tech.getByRole('button', { name: 'Опубликовать черновик: Русский' })).toHaveCount(0);
  await panel(tech).getByLabel('Следующий рецензент').selectOption(await userId('care'));
  await panel(tech).getByRole('button', { name: 'Утвердить' }).click();
  await expect(tech.getByText('Шаг проверки утверждён.')).toBeVisible();
  await expect(tech.getByRole('button', { name: 'Опубликовать черновик: Русский' })).toHaveCount(0);
  await tech.goto('/ru/agent/kb/tasks');
  await expect(tech.locator('section[data-group="blockReviews"]').locator(`[data-block-task="${blockId}"]`)).toHaveCount(0);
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
  await archive(blockId, articleId);
});

/** Блок и статья теста уходят в архив: в списках общей базы браузерных тестов их не остаётся (проверка W15, M5). */
async function archive(blockId: string, articleId: string) {
  await dbRows(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1 and status <> 'archived'`, [articleId]);
  // Архив блока триггер пускает по уровню публикации: суперпользователь ставит актора system.
  await dbRows(
    `with actor as (select set_config('app.actor_type', 'system', true))
     update hdk_reusable_blocks b set status = 'archived' from actor where b.block_id = $1 and b.status <> 'archived'`,
    [blockId],
  );
}

// Проверка W15 (решение 0228): находки I1, M3 и M5. Блок принадлежит пространству, где у рецензента нет уровня
// автора: правило берёт рецензента по пространствам публичных статей блока (решение 0225, пункты 2 и 4), а не по
// пространству блока. Раньше такой рецензент видел только опубликованный текст и кнопку "Утвердить".
test('reviewer without the author level in the space of the block reads the draft, returns it, and cannot approve a text changed after the request', async ({ browser }) => {
  const code = `e2e_blk_${tag}`;
  const name = `Блок чужого пространства ${tag}`;
  const [space] = await dbRows<{ space_id: string }>(`insert into hdk_spaces (code, max_audience, position) values ($1, 'internal', 901) returning space_id`, [code]);
  await dbRows(`insert into hdk_space_translations (space_id, locale, name) values ($1, 'ru', $2)`, [space!.space_id, `Пространство ${code}`]);
  const ids = Object.fromEntries(
    await Promise.all(
      (['l1', 'l2', 'care'] as const).map(async (key) => [key, (await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount(key).email]))[0]!.id] as const),
    ),
  );
  // Автор блока в этом пространстве первая линия; рецензенты видят блок только через статью Справки.
  await dbRows(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2), ($1, $3, 0), ($1, $4, 0)`, [space!.space_id, ids.l1, ids.l2, ids.care]);
  const [{ block_id: blockId }] = await dbRows<{ block_id: string }>(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale) values ($1, $2, 'public', 'ru') returning block_id`, [
    space!.space_id,
    name,
  ]);
  await dbRows(
    `with actor as (select set_config('app.actor_type', 'system', true))
     insert into hdk_reusable_block_versions (block_id, locale, number, doc, state) select $1, 'ru', 1, $2, 'published' from actor`,
    [blockId, JSON.stringify({ version: 1, blocks: [paragraph('blockpara01', 'Перезапустите весы')] })],
  );
  const [{ article_id: articleId }] = await dbRows<{ article_id: string }>(
    `insert into hdk_articles (audience, original_locale, space_id) select 'public', 'ru', space_id from hdk_spaces where code = 'help' returning article_id`,
  );
  await dbRows(
    `with actor as (select set_config('app.actor_type', 'system', true))
     insert into hdk_article_versions (article_id, locale, number, title, doc, state) select $1, 'ru', 1, $2, $3, 'draft' from actor`,
    [articleId, `Весы с блоком ${tag}`, JSON.stringify({ version: 1, blocks: [paragraph('pwhat00001', 'Вес не передаётся'), { type: 'reusableBlock', attrs: { id: 'reuse00001', blockId } }] })],
  );
  const path = `/ru/agent/kb/blocks/${blockId}`;
  const panel = (page: Page) => page.getByTestId('block-review-ru');
  const publishButton = (page: Page) => page.getByRole('button', { name: 'Опубликовать черновик: Русский' });
  const edit = async (page: Page, text: string) => {
    const draft = page.getByTestId('block-draft-ru');
    // Итог прошлого действия ("Блок отправлен на проверку") после загрузки страницы забирает фокус себе. Ввод, начатый
    // раньше этого, ушёл бы мимо редактора: при трёх воркерах так упал второй прогон. Сначала фокус встаёт на итог.
    const done = page.locator('[data-focus-notice]');
    if ((await done.count()) > 0) await expect(done.first()).toBeFocused();
    await draft.locator('.doc-editor p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(text);
    await expect(draft.locator('.doc-editor')).toContainText(text.trim());
    await draft.getByRole('button', { name: 'Сохранить черновик' }).click();
    await expect(draft.getByText('Черновик сохранён')).toBeVisible();
  };
  const send = async (page: Page) => {
    await page.reload();
    await panel(page).getByLabel('Рецензент первого шага').selectOption(await userId('l2'));
    await panel(page).getByRole('button', { name: 'Отправить на проверку' }).click();
    await expect(page.getByText('Блок отправлен на проверку.')).toBeVisible();
  };
  try {
    const author = await as(browser, 'l1', path);
    await edit(author, ' и дождитесь связи');
    await send(author);
    await expect(publishButton(author)).toHaveCount(0);

    // Рецензент: черновик виден только для чтения, с новым текстом; редактора и кнопки публикации нет.
    const tech = await as(browser, 'l2', path);
    const view = tech.getByTestId('block-draft-view-ru');
    await expect(view).toContainText('Черновик на проверке');
    await expect(view).toContainText('Перезапустите весы и дождитесь связи');
    await expect(tech.getByTestId('block-draft-ru')).toHaveCount(0);
    await expect(tech.getByRole('button', { name: 'Сохранить черновик' })).toHaveCount(0);
    await expect(publishButton(tech)).toHaveCount(0);
    await expect(panel(tech).getByRole('button', { name: 'Утвердить' })).toBeVisible();

    // Не назначенный сотрудник (Customer Care на шаге 1) видит ход проверки и текст, но форм решения у него нет.
    const care = await as(browser, 'care', path);
    await expect(panel(care).getByText('ждёт решения')).toBeVisible();
    await expect(care.getByTestId('block-draft-view-ru')).toContainText('и дождитесь связи');
    await expect(panel(care).getByRole('button', { name: 'Утвердить' })).toHaveCount(0);
    await expect(panel(care).getByRole('button', { name: 'Вернуть автору' })).toHaveCount(0);
    await expect(panel(care).getByRole('button', { name: 'Отправить на проверку' })).toHaveCount(0);
    await expect(publishButton(care)).toHaveCount(0);
    await care.context().close();

    // Возврат с причиной: автор видит причину и отправляет заново.
    await panel(tech).getByLabel('Причина возврата').fill('Уточните, какой связи ждать');
    await panel(tech).getByRole('button', { name: 'Вернуть автору' }).click();
    await expect(tech.getByText('Блок возвращён автору.')).toBeVisible();
    await author.reload();
    await expect(panel(author).getByText('Причина возврата: Уточните, какой связи ждать')).toBeVisible();
    await edit(author, ' с сервером');
    await send(author);

    // Автор правит текст после отправки: рецензент видит, что запрос устарел, и утвердить не может; вернуть может.
    await edit(author, ' весов');
    await tech.goto(path);
    await expect(tech.getByTestId('block-draft-view-ru')).toContainText('и дождитесь связи с сервером весов');
    await expect(panel(tech).getByText('Автор изменил текст после отправки')).toBeVisible();
    await expect(panel(tech).getByRole('button', { name: 'Утвердить' })).toHaveCount(0);
    await expect(panel(tech).getByRole('button', { name: 'Вернуть автору' })).toBeVisible();
    // В задачах устаревшего запроса нет: утверждать нечего до новой отправки.
    await tech.goto('/ru/agent/kb/tasks');
    await expect(tech.locator('section[data-group="blockReviews"]').locator(`[data-block-task="${blockId}"]`)).toHaveCount(0);
    await tech.context().close();
    await author.context().close();
  } finally {
    await archive(blockId, articleId);
    await dbRows(`delete from hdk_space_members where space_id = $1`, [space!.space_id]);
  }
});
