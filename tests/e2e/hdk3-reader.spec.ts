import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { openArticleTab } from './helpers/kb';
import { indexed, kbArticle, kbHelpSite, kbSection, runMark, step } from './helpers/kb-reader';
import { signInStaff, staffAccount } from './helpers/staff';

// План HDK3, очередь 3: дерево справки, отбор релизов, "изменено в версии", подсветка найденного, список справок и кнопки
// владельца, актуальности и архива по дате. Ширины 360 и 1280, axe без находок.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширины задаёт сам тест');
});

const screen = async (page: Page, name: string) => {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${width}`).toBe(true);
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`), `${name} ${width}`).toEqual([]);
    await page.screenshot({ path: `test-results/hdk3-${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
};

test('справка: дерево, соседний раздел в одно нажатие, версия выпуска, подсветка, другие справки', async ({ page }) => {
  const mark = runMark();
  const site = await kbHelpSite(`Дилеры ${mark}`);
  await kbArticle({ title: `Дилерам ${mark}`, section: await kbSection(site.space, { ru: `Старт ${mark}` }), space: site.space });
  const [cash, stock] = [await kbSection('help', { ru: `Касса ${mark}` }), await kbSection('help', { ru: `Склад ${mark}` })];
  const shift = await kbArticle({ title: `Закрытие смены ${mark}`, section: cash });
  await kbArticle({ title: `Возврат чека ${mark}`, section: cash });
  await kbArticle({ title: `Пересчёт ${mark}`, section: stock });
  await indexed(shift);
  const [version, older] = [`91.${Math.floor(Math.random() * 900) + 100}`, `90.${Math.floor(Math.random() * 900) + 100}`];
  for (const [number, kind, day] of [[version, 'new', '2026-12-05'], [older, 'fixed', '2026-11-05']] as const) {
    const [row] = await dbRows<{ release_id: string }>(`insert into hdk_releases (version, released_at, audience) values ($1, $2, 'public') returning release_id`, [number, day]);
    await dbRows(`insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, '')`, [row!.release_id, `Выпуск ${number}`]);
    const [item] = await dbRows<{ item_id: string }>(`insert into hdk_release_items (release_id, kind, position, article_id) values ($1, $2, 0, $3) returning item_id`, [row!.release_id, kind, shift.articleId]);
    await dbRows(`insert into hdk_release_item_translations (item_id, locale, text) values ($1, 'ru', 'Смена закрывается быстрее')`, [item!.item_id]);
    await dbRows(`update hdk_releases set status = 'published' where release_id = $1`, [row!.release_id]);
  }

  await page.goto('/ru/kb');
  await expect(page.getByTestId('reader-sites').getByRole('link', { name: new RegExp(`Дилеры ${mark}`) })).toHaveAttribute('href', `/ru/kb/${site.code}`);
  await page.goto(`/ru/kb/a/${shift.ref}`);
  const tree = page.getByTestId('reader-tree').filter({ visible: true });
  await expect(tree.locator('[aria-current="page"]')).toHaveText(shift.title);
  await expect(tree.getByRole('link', { name: `Возврат чека ${mark}` })).toBeVisible();
  await expect(tree.getByText(`Пересчёт ${mark}`)).toHaveCount(0);
  await screen(page, 'reader-article');
  await tree.getByRole('link', { name: `Склад ${mark}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Склад ${mark}`);
  await expect(tree.getByRole('link', { name: `Пересчёт ${mark}` })).toBeVisible();
  await screen(page, 'reader-section');

  await page.goto(`/ru/kb/a/${shift.ref}`);
  await page.getByTestId('article-changed-in').click();
  await expect(page).toHaveURL(new RegExp(`/ru/releases/${version.replace('.', '\\.')}$`));
  await expect(page.getByText('05.12.2026')).toBeVisible();
  await expect(page.locator('[data-kind="new"]').getByRole('heading', { name: 'Новое' })).toBeVisible();
  await page.goto('/ru/releases');
  await page.getByTestId('release-filters').getByRole('link', { name: 'Исправлено' }).click();
  await expect(page).toHaveURL(/kind=fixed/);
  await expect(page.getByRole('link', { name: `Выпуск ${older}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Выпуск ${version}` })).toHaveCount(0);
  await screen(page, 'releases');

  await page.goto(`/ru/kb/search?q=${encodeURIComponent(`закрыть смену ${mark}`)}`);
  await expect(page.getByRole('link', { name: new RegExp(shift.title) }).first().locator('mark').first()).toHaveText('Закрытие');
});

test('сотрудник: владелец, проверка актуальности, архив по дате с заменой', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('internal', { ru: `Сроки ${mark}` });
  const make = (title: string) => kbArticle({ title: `${title} ${mark}`, section, space: 'internal', audience: 'internal', blocks: [step('Проверьте')] });
  const [old, fresh] = [await make('Старая'), await make('Новая')];
  await signInStaff(page, staffAccount('admin'));
  await page.goto(`/ru/agent/solutions/${old.number}`);
  await openArticleTab(page, 'Свойства');
  const plan = page.getByTestId('solution-plan');
  await plan.getByLabel('Владелец статьи').selectOption({ index: 1 });
  await plan.getByRole('button', { name: 'Сменить' }).click();
  await expect(plan).toContainText('Владелец сменён.');
  await plan.getByRole('button', { name: 'На проверку актуальности' }).click();
  await expect(plan).toContainText('Ждёт проверки');
  await plan.getByLabel('День снятия').fill('2027-03-01');
  await plan.getByLabel('Статья на замену').fill(`#${fresh.number}`);
  await plan.getByRole('button', { name: 'Назначить дату' }).click();
  await expect(plan).toContainText(`Статья уйдёт в архив 01.03.2027, вместо неё откроется статья №${fresh.number}.`);
  await screen(page, 'plan');
  await plan.getByRole('button', { name: 'Снять дату' }).click();
  await expect(plan).toContainText('Дата архива снята.');
  const [row] = await dbRows<{ archive_at: Date | null; owner_id: string | null; needs_review_reason: string | null }>(`select archive_at, owner_id, needs_review_reason from hdk_articles where number = $1`, [old.number]);
  expect(row).toMatchObject({ archive_at: null, needs_review_reason: 'manual' });
  expect(row!.owner_id).not.toBeNull();
});

test('теги: создать, переименовать, удалить с вопросом', async ({ page }) => {
  const mark = runMark();
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/kb/tags');
  const list = page.getByTestId('kb-tags');
  const added = list.getByRole('form', { name: 'Добавить тег' });
  await added.getByLabel('Название на русском').fill(`Сверка ${mark}`);
  await added.getByRole('button', { name: 'Создать тег' }).click();
  await expect(list).toContainText('Тег сохранён');
  const row = list.locator('[data-tag]').filter({ hasText: mark });
  await row.locator('summary').click();
  await screen(page, 'tags');
  await row.getByLabel('Название на русском').fill(`Сверка банка ${mark}`);
  await row.getByRole('button', { name: 'Переименовать' }).click();
  await expect(row.locator('summary')).toContainText(`Сверка банка ${mark}`);
  await row.locator('summary').click();
  await row.getByRole('button', { name: /Удалить тег/ }).click();
  await expect(row).toContainText('Он снимется со всех решений (0)');
  await row.getByRole('button', { name: 'Удалить тег' }).click();
  await expect(list).toContainText('Тег удалён');
  await expect(row).toHaveCount(0);
});

test('импорт: ссылка из дерева открывает форму с разделом, файл на раздел дерева создаёт черновик в нём; пустой поиск предлагает дальше', async ({ page }) => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
  test.setTimeout(90_000);
  const mark = runMark();
  const section = await kbSection('help', { ru: `Импорт ${mark}` });
  await indexed(await kbArticle({ title: `Опора ${mark}`, section }));
  await signInStaff(page, staffAccount('admin'));
  await page.goto(`/ru/agent/kb/read/s/${section.ref}`);
  const tree = page.getByRole('navigation', { name: 'Пространства и разделы' }).last();
  await tree.getByRole('link', { name: 'Импорт сюда' }).click();
  await expect(page.locator('#import-section')).toHaveValue(section.sectionId);
  await screen(page, 'import');
  await page.goto(`/ru/agent/kb/read/s/${section.ref}`);
  const files = await page.evaluateHandle((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'lesson.md', { type: 'text/markdown' }));
    return data;
  }, `# Урок ${mark}\n\nПрочитайте.\n`);
  const row = tree.getByRole('link', { name: new RegExp(`Импорт ${mark}`) });
  // Событие, отправленное до запуска скриптов страницы, теряется. Браузер при перетаскивании шлёт dragover непрерывно,
  // поэтому и тест повторяет его, пока дерево не ответит.
  await expect(async () => {
    await row.dispatchEvent('dragover', { dataTransfer: files });
    await expect(tree.getByRole('status')).toContainText(`Импорт ${mark}`, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await row.dispatchEvent('drop', { dataTransfer: files });
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/imports\?run=/);
  await expect(page.getByRole('link', { name: `Урок ${mark}` })).toBeVisible();
  const rows = await dbRows(`select a.section_id from hdk_articles a join hdk_article_versions v using (article_id) where v.title = $1`, [`Урок ${mark}`]);
  expect(rows).toEqual([{ section_id: section.sectionId }]);

  // Отбор выдачи по базе (Е2): статья Справки есть в Справке и пропадает во "Внутреннем".
  await expect(async () => {
    await page.goto(`/ru/agent/kb/read/search?q=${encodeURIComponent(`Опора ${mark}`)}`);
    await expect(page.getByTestId('kb-read-found')).toContainText(`Опора ${mark}`, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await page.locator('[data-filter="help"]').click();
  await expect(page).toHaveURL(/space=help/);
  await expect(page.getByTestId('kb-read-found')).toContainText(`Опора ${mark}`);
  await screen(page, 'search-space');
  await page.locator('[data-filter="internal"]').click();
  await expect(page.getByRole('main').getByText(/ничего не нашлось/)).toBeVisible();

  await page.goto(`/ru/agent/kb/read/search?q=неттакого${mark}`);
  await screen(page, 'search-empty');
  await expect(page.getByRole('main').getByRole('link', { name: 'К базе знаний' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Новая статья' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/new\?title=/);
});

test('отказ не стирает набранное: термин глоссария, раздел и новая база', async ({ page }) => {
  const mark = runMark();
  await kbSection('help', { ru: `Занято ${mark}` });
  await signInStaff(page, staffAccount('admin'));

  await page.goto('/ru/agent/kb/glossary');
  const term = page.getByTestId('glossary-form');
  await term.locator('#glossary-term-ru').fill(`Накладная ${mark}`);
  await term.locator('#glossary-forbidden-ru').fill(`Накладная ${mark}`);
  await term.locator('#glossary-note').fill('Пояснение на месте');
  await term.getByRole('button').last().click();
  await expect(term.getByRole('alert')).toContainText('Вариант не совпадает с термином');
  await expect(term.locator('#glossary-term-ru')).toHaveValue(`Накладная ${mark}`);
  await expect(term.locator('#glossary-note')).toHaveValue('Пояснение на месте');

  await page.goto('/ru/agent/kb/spaces/help');
  const form = page.locator('form[aria-labelledby="section-add-title"]');
  await form.locator('#section-name-ru').fill(`Занято ${mark}`);
  await form.locator('#section-name-en').fill(`Taken ${mark}`);
  await form.getByRole('button', { name: 'Добавить раздел' }).click();
  await expect(form.getByRole('alert')).toContainText('уже есть раздел с таким названием');
  await expect(form.locator('#section-name-en')).toHaveValue(`Taken ${mark}`);
  // Исправленное название проходит с тем же вводом.
  await form.locator('#section-name-ru').fill(`Свободно ${mark}`);
  await form.getByRole('button', { name: 'Добавить раздел' }).click();
  // В полном прогоне 25.12.2026 раздел не появился за 5 с, при повторе появился. Предположительно, нагрузка.
  await expect(page.getByTestId('space-sections')).toContainText(`Свободно ${mark}`, { timeout: 15_000 });

  await page.goto('/ru/agent/kb/spaces/new');
  const base = page.getByTestId('new-base');
  await base.locator('#base-name').fill(`Копия ${mark}`);
  await base.getByRole('radio', { name: /^Клиенты|Для клиентов|клиент/i }).first().check();
  await base.locator('#base-address').fill('help');
  await base.getByRole('button').last().click();
  await expect(base.getByRole('alert')).toContainText('Этот адрес уже занят');
  await expect(base.locator('#base-name')).toHaveValue(`Копия ${mark}`);
  await expect(base.getByRole('radio', { checked: true }).first()).toHaveAttribute('value', 'clients');
});
