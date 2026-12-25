import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dbRows } from './helpers/db';
import { kbArticle, kbHelpSite, kbSection, paragraph, runMark, table } from './helpers/kb-reader';
import { signInStaff, staffAccount } from './helpers/staff';

// План HDK3, части В и Д1: администратор заводит базу "Документация API" мастером, загружает файл OpenAPI и публикует
// версию одной кнопкой, посетитель читает методы деревом. Ширины 360 и 1280, axe без находок.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширины задаёт сам тест');
});

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const findings = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((violation) => `${violation.id}: ${violation.nodes[0]?.target.join(' ')}`);
const screen = async (page: Page, name: string) => {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await fits(page), `${name} ${width}`).toBe(true);
    expect(await findings(page), `${name} ${width}`).toEqual([]);
    await page.screenshot({ path: `test-results/hdk3-${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
};

test('база API: мастер, загрузка файла, публикация, чтение методов', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const mark = runMark();
  // Адрес сервера из файла должен быть в списке разрешённых доменов: список общий, после теста возвращается прежний.
  const [before] = await dbRows<{ value: unknown }>(`select value from hdc_settings where code = 'kb.allowed_domains'`);
  await dbRows(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["example.test"]') on conflict (code) do update set value = excluded.value`);
  let code = '';
  try {
    await signInStaff(page, staffAccount('admin'));
    await page.goto('/ru/agent/kb/spaces');
    await page.getByRole('link', { name: 'Новая база' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Новая база' })).toBeVisible();
    await screen(page, 'new-base');
    await page.getByLabel('Как назвать базу').fill(`API ${mark}`);
    await page.getByRole('radio', { name: /Документация API/ }).check();
    await page.getByRole('button', { name: 'Создать базу' }).click();
    await expect(page.getByTestId('kb-api-docs')).toBeVisible();
    code = /spaces\/([a-z0-9_]+)\/api/.exec(page.url())![1]!;
    // Второго и третьего проверяющего в этом тесте нет: согласование проверяет hdk3-api-docs (интеграционный). Правило
    // "Без проверки" открытую статью не открывает, поэтому база клиентская с публикацией сразу.
    await dbRows(`delete from hdk_help_sites where space_id = (select space_id from hdk_spaces where code = $1)`, [code]);
    await dbRows(`update hdk_spaces set max_audience = 'clients', approval_policy = '{"steps":1,"self_publish":true}' where code = $1`, [code]);
    await page.getByLabel('Файл OpenAPI 3.0 или 3.1').setInputFiles({ name: 'readme.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
    await expect(page.getByText('Это не файл OpenAPI')).toBeVisible();

    await page.getByLabel('Файл OpenAPI 3.0 или 3.1').setInputFiles({ name: 'api.yaml', mimeType: 'text/yaml', buffer: Buffer.from(readFileSync('tests/fixtures/openapi/smartup-sample.yaml', 'utf8').replace('description: Заказ создан', 'description: Заказ создан, вопросы на help@example.test')) });
    await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
    await expect(page.getByTestId('api-draft')).toContainText('Изменится статей');
    await screen(page, 'api-draft');
    await page.getByRole('button', { name: 'Опубликовать версию' }).click();
    // В файле есть находка проверки текста: публикация просит посмотреть статью и поставить отметку.
    await expect(page.getByText('В тексте есть находки')).toBeVisible();
    await page.getByRole('checkbox', { name: /Находки проверки/ }).check();
    await page.getByRole('button', { name: 'Опубликовать версию' }).click();
    await expect(page.getByText('Версия опубликована')).toBeVisible({ timeout: 30_000 });

    // Читатель: база открывается всем, чтобы проверить открытую страницу; согласование для этого пройдено в базе данных.
    const [method] = await dbRows<{ number: string; slug: string }>(
      `select p.article_number as number, p.slug from hdk_published p join hdk_spaces s using (space_id) where s.code = $1 and p.api_operation = 'POST /orders'`, [code]);
    await page.goto(`/ru/agent/kb/read/a/${method!.number}-${method!.slug}`);
    const doc = page.getByTestId('kb-read-article');
    await expect(doc).toContainText('Тело запроса');
    await expect(doc.locator('[data-token="keyword"]').first()).toBeVisible();
    await doc.getByRole('tab', { name: 'Python' }).click();
    await expect(doc.getByText('import requests')).toBeVisible();
    await screen(page, 'api-method-staff');
    expect(browser.isConnected()).toBe(true);
  } finally {
    // База остаётся в общей базе тестов: без уровней ролей её видит только администратор, списки других тестов прежние.
    if (code) await dbRows(`delete from hdk_space_members where role <> 'admin' and space_id = (select space_id from hdk_spaces where code = $1)`, [code]);
    if (before) await dbRows(`update hdc_settings set value = $1::jsonb where code = 'kb.allowed_domains'`, [JSON.stringify(before.value)]);
    else await dbRows(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  }
});

test('посетитель: дерево методов на главной базы и рядом с методом, статья и метод в одном дереве', async ({ page }) => {
  const mark = runMark();
  const site = await kbHelpSite(`Открытый API ${mark}`);
  await dbRows(`update hdk_spaces set kind = 'api' where code = $1`, [site.space]);
  const orders = await kbSection(site.space, { ru: `Заказы ${mark}` });
  const clients = await kbSection(site.space, { ru: `Клиенты ${mark}` });
  const guide = await kbArticle({ title: `Начало работы ${mark}`, section: orders, space: site.space });
  const list = await kbArticle({ title: `Список заказов ${mark}`, section: orders, space: site.space, blocks: [paragraph('GET /orders'), table([['Поле', 'Тип', 'Обязательный', 'Описание'], ['filter.organization_code', 'string', 'да', 'Код организации']])] });
  const create = await kbArticle({ title: `Создать клиента ${mark}`, section: clients, space: site.space });
  for (const [article, operation] of [[list, 'GET /orders'], [create, 'POST /clients']] as const) {
    await dbRows(`insert into hdk_api_methods (space_id, article_id, operation_key, operation) select space_id, article_id, $2, $2 from hdk_articles where number = $1`, [article.number, operation]);
    // Метод и путь в копию ставит база.
    await dbRows(`update hdk_published set api_operation = null where article_number = $1`, [article.number]);
  }
  await page.goto(`/ru/kb/${site.code}`);
  const tree = page.getByTestId('api-tree').filter({ visible: true });
  await expect(tree.getByRole('link', { name: new RegExp(`GET Список заказов ${mark}`) })).toBeVisible();
  await screen(page, 'api-home-public');
  await tree.getByRole('link', { name: new RegExp(`Список заказов ${mark}`) }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(list.title);
  await expect(tree.locator('[aria-current="page"]')).toContainText(list.title);
  await expect(tree.getByRole('link', { name: guide.title })).toBeVisible();
  // Чужая группа свёрнута, раскрывается без перехода.
  await expect(tree.getByRole('link', { name: new RegExp(create.title) })).toBeHidden();
  await tree.getByText(`Клиенты ${mark}`).click();
  await expect(tree.getByRole('link', { name: new RegExp(`POST ${create.title}`) })).toBeVisible();
  await screen(page, 'api-method-public');
  // На телефоне дерево раскрывается над текстом.
  await page.setViewportSize({ width: 360, height: 900 });
  await expect(tree).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Методы API' }).filter({ visible: true }).getByText('Методы API').click();
  await expect(tree.getByRole('link', { name: guide.title })).toBeVisible();
});
