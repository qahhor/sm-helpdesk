import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Пространства базы знаний (веха K0, задача 5; ТЗ 18.5, 18.11, KB-25, KB-33; решение 0193): управляющий меняет
// уровни (свежий вход, журнал аудита) и разделы; первая линия экрана не видит; автор кладёт решение в раздел и находит
// его фильтром списка. Изменения общих пространств в этих тестах безвредны для параллельных тестов: уровень agent_l1
// поднимается на шаг (рецензент включает права автора) и возвращается, разделы создаются в Справке и удаляются.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке; узкие ширины задаёт тест доступности');
});

const main = (page: Page) => page.getByRole('main');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
const spaceId = async (code: string) => (await dbRows<{ space_id: string }>(`select space_id from hdk_spaces where code = $1`, [code]))[0]!.space_id;
const roleLevel = async (code: string, role: string) =>
  (await dbRows<{ level: number }>(`select m.level from hdk_space_members m join hdk_spaces s using (space_id) where s.code = $1 and m.role = $2`, [code, role]))[0]?.level;

/** Уровень роли в строке таблицы уровней: выбор и "Сохранить" этой строки. */
async function setRoleLevel(page: Page, role: string, level: string) {
  const row = page.getByTestId('space-role-levels').getByRole('row', { name: new RegExp(role) });
  await row.getByRole('combobox').selectOption({ label: level });
  await row.getByRole('button', { name: 'Сохранить' }).click();
}

test('admin changes agent_l1 level in Internal and the change is in the audit log', async ({ page }) => {
  // Свежий вход: уровни меняются только после входа не старше 15 минут.
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent');
  await page.getByRole('button', { name: 'Знания' }).click();
  await page.getByRole('menuitem', { name: 'Пространства базы знаний' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/spaces$/);
  await expect(page.getByTestId('kb-spaces').locator('[data-space]')).toHaveCount(await dbRows(`select 1 from hdk_spaces`).then((r) => r.length));
  await page.getByRole('link', { name: 'Внутреннее' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Внутреннее');
  // Администратор всегда управляющий: его уровень не меняется.
  await expect(page.getByTestId('space-role-levels').getByRole('row', { name: /Администратор/ })).toContainText('Администратор всегда управляет пространством');
  await expect(page.getByTestId('space-role-levels').getByRole('row', { name: /Администратор/ }).getByRole('combobox')).toHaveCount(0);

  const since = new Date();
  try {
    await setRoleLevel(page, 'Первая линия', 'Рецензент');
    await expect(main(page).getByRole('status').first()).toContainText('Уровень роли сохранён');
    await expect(page.getByLabel('Уровень: Первая линия')).toHaveValue('3');
    expect(await roleLevel('internal', 'agent_l1')).toBe(3);
    const [entry] = await dbRows<{ diff: Record<string, unknown>; object_id: string }>(
      `select diff, object_id from hdc_audit_log where action = 'kb.level_changed' and created_on >= $1 order by created_on desc limit 1`,
      [since],
    );
    expect(entry?.object_id).toBe(await spaceId('internal'));
    expect(entry?.diff).toMatchObject({ code: 'internal', role: 'agent_l1', from: 2, to: 3 });
    // Журнал аудита в настройках показывает запись словами.
    await page.goto('/ru/agent/settings/audit');
    await expect(main(page)).toContainText('Изменён уровень доступа роли к пространству');
  } finally {
    await page.goto('/ru/agent/kb/spaces/internal');
    await setRoleLevel(page, 'Первая линия', 'Автор');
    await expect(main(page).getByRole('status').first()).toContainText('Уровень роли сохранён');
  }
  expect(await roleLevel('internal', 'agent_l1')).toBe(2);
});

test('admin creates a section two levels deep and reorders it', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/kb/spaces/help');
  const id = unique();
  const parent = `Заказы ${id}`;
  const first = `Возвраты ${id}`;
  const second = `Обмены ${id}`;
  const addSection = async (name: string, parentName?: string) => {
    const form = page.getByRole('form', { name: 'Новый раздел' });
    await form.getByLabel('Название: Русский').fill(name);
    if (parentName) await form.getByLabel('Родитель').selectOption({ label: parentName });
    await form.getByRole('button', { name: 'Добавить раздел' }).click();
    await expect(main(page).getByRole('status').first()).toContainText('Раздел сохранён');
  };
  await addSection(parent);
  await addSection(first, parent);
  await addSection(second, parent);
  const tree = page.getByTestId('space-sections');
  // Выбор родителя в каждом разделе перечисляет все разделы: раздел находится по своей кнопке, а не по тексту.
  const parentItem = tree.locator('li[data-depth="1"]').filter({ has: page.getByRole('button', { name: `Удалить раздел: ${parent}` }) });
  const children = parentItem.locator('li[data-depth="2"]');
  await expect(children).toHaveCount(2);
  await expect(children.nth(0)).toContainText(first);
  await expect(children.nth(1)).toContainText(second);
  // "Обмены" выше "Возвратов": порядок вручную, первый раздел выше не двигается.
  await expect(page.getByRole('button', { name: `Выше: ${first}` })).toBeDisabled();
  await page.getByRole('button', { name: `Выше: ${second}` }).click();
  await expect(main(page).getByRole('status').first()).toContainText('Раздел перемещён');
  await expect(children.nth(0)).toContainText(second);
  await expect(children.nth(1)).toContainText(first);
  const moved = await dbRows(`select 1 from hdc_audit_log where action = 'kb.section_moved' and diff->>'direction' = 'up' and created_on > now() - interval '5 minutes'`);
  expect(moved.length).toBeGreaterThan(0);
  // Раздел с вложенными разделами не удаляется; пустые удаляются, затем и родитель.
  await page.getByRole('button', { name: `Удалить раздел: ${parent}` }).click();
  await expect(main(page).getByRole('alert')).toContainText('в нём есть статьи или вложенные разделы');
  for (const name of [first, second, parent]) {
    await page.getByRole('button', { name: `Удалить раздел: ${name}` }).click();
    await expect(main(page).getByRole('status').first()).toContainText('Раздел удалён');
  }
  await expect(tree).not.toContainText(id);
});

test.describe('first line', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('agent_l1 gets not found on spaces settings', async ({ page }) => {
    for (const path of ['/ru/agent/kb/spaces', '/ru/agent/kb/spaces/internal', '/ru/agent/kb/spaces/help']) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { name: 'Страница не найдена' })).toBeVisible();
    }
    // Пункта меню у первой линии нет.
    await page.goto('/ru/agent');
    await page.getByRole('button', { name: 'Знания' }).click();
    await expect(page.getByRole('menuitem', { name: 'Решения' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Пространства базы знаний' })).toHaveCount(0);
  });

  test('author moves a solution to a section and sees it in the list filter', async ({ page }) => {
    // Раздел в "Для клиентов" готовит база (раздел создаёт управляющий; его экран проверяет тест выше).
    const id = unique();
    const sectionName = `Склад ${id}`;
    const [section] = await dbRows<{ section_id: string }>(`insert into hdk_sections (space_id, position) values ($1, 999) returning section_id`, [await spaceId('clients')]);
    await dbRows(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [section!.section_id, sectionName, `sklad-${id}`]);
    try {
      await page.goto('/ru/agent/solutions/new');
      await page.getByLabel('Заголовок').fill(`Инструкция по складу ${id}`);
      await page.getByLabel('Вид статьи').selectOption({ label: 'Инструкция' });
      // В выборе пространства только пространства, где первая линия автор (все три при уровнях по умолчанию).
      await expect(page.getByLabel('Пространство', { exact: true }).locator('option')).toHaveText(['По видимости: "Для клиентов" или "Внутреннее"', 'Справка', 'Для клиентов', 'Внутреннее']);
      await page.getByLabel('Пространство', { exact: true }).selectOption({ label: 'Для клиентов' });
      await page.getByRole('button', { name: 'Создать' }).click();
      await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
      const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
      // Заготовка инструкции: "Что сделать" и первый шаг.
      await expect(page.locator('.doc-editor h2')).toHaveText(['Что сделать']);
      await expect(page.getByLabel('Вид статьи')).toHaveValue('instruction');
      await expect(page.getByLabel('Пространство', { exact: true })).toHaveValue('clients');
      await page.getByLabel('Раздел', { exact: true }).selectOption({ label: sectionName });
      await expect
        .poll(async () => (await dbRows<{ section_id: string | null }>(`select section_id from hdk_articles where number = $1`, [number]))[0]?.section_id)
        .toBe(section!.section_id);
      const [audit] = await dbRows<{ diff: Record<string, unknown> }>(`select diff from hdc_audit_log where action = 'solution.space_changed' and diff->>'number' = $1`, [String(number)]);
      expect(audit?.diff).toMatchObject({ toSection: section!.section_id });

      await page.goto('/ru/agent/solutions');
      await page.getByLabel('Пространство', { exact: true }).selectOption({ label: 'Для клиентов' });
      await page.getByLabel('Раздел', { exact: true }).selectOption({ label: sectionName });
      await page.getByRole('button', { name: 'Показать' }).click();
      await expect(page).toHaveURL(new RegExp(`space=clients&section=${section!.section_id}`));
      const all = page.getByTestId('solutions-all');
      await expect(all.locator('[data-solution]')).toHaveCount(1);
      await expect(all.locator(`[data-solution="${number}"] [data-column="space"]`)).toHaveText(`Для клиентов / ${sectionName}`);
      // В другом пространстве этого раздела нет: фильтр по "Внутреннему" решение не показывает.
      await page.getByLabel('Пространство', { exact: true }).selectOption({ label: 'Внутреннее' });
      await page.getByRole('button', { name: 'Показать' }).click();
      await expect(all.locator(`[data-solution="${number}"]`)).toHaveCount(0);
    } finally {
      // Раздел снимается со статей теста и удаляется: список разделов в общих тестах не растёт.
      await dbRows(`update hdk_articles set section_id = null where section_id = $1`, [section!.section_id]);
      await dbRows(`delete from hdk_sections where section_id = $1`, [section!.section_id]);
    }
  });
});

test.describe('tags', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('author creates a tag in the editor, ticks it and finds the solution with the tag filter', async ({ page }) => {
    // Веха K0, задача 4 (решение 0192): тег ставится в редакторе сразу, фильтр "Тег" списка находит решение.
    const id = unique();
    const tagName = `Склад e2e ${id}`;
    await page.goto('/ru/agent/solutions/new');
    await page.getByLabel('Заголовок').fill(`С тегом ${id}`);
    await page.getByRole('button', { name: 'Создать' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
    const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
    try {
      const tags = page.getByTestId('solution-tags');
      await tags.getByLabel('Название тега').fill(tagName);
      await tags.getByRole('button', { name: 'Создать тег' }).click();
      await expect(tags.getByRole('checkbox', { name: tagName })).toBeChecked();
      await expect(tags.getByRole('status')).toHaveText('Тег сохранён');
      const tagged = await dbRows(`select 1 from hdk_article_tags t join hdk_articles a using (article_id) where a.number = $1`, [number]);
      expect(tagged).toHaveLength(1);
      // Тег с тем же названием второй раз не создаётся.
      await tags.getByLabel('Название тега').fill(tagName.toUpperCase());
      await tags.getByRole('button', { name: 'Создать тег' }).click();
      await expect(tags.getByRole('alert')).toHaveText('Тег с таким названием уже есть');

      await page.goto('/ru/agent/solutions');
      await page.getByLabel('Тег', { exact: true }).selectOption({ label: tagName });
      await page.getByRole('button', { name: 'Показать' }).click();
      const all = page.getByTestId('solutions-all');
      await expect(all.locator('[data-solution]')).toHaveCount(1);
      await expect(all.locator(`[data-solution="${number}"]`)).toBeVisible();
      // Снять тег: фильтр решения больше не находит.
      await page.goto(`/ru/agent/solutions/${number}`);
      await page.getByTestId('solution-tags').getByRole('checkbox', { name: tagName }).uncheck();
      await expect(page.getByTestId('solution-tags').getByRole('status')).toHaveText('Тег сохранён');
      await page.goto('/ru/agent/solutions');
      await page.getByLabel('Тег', { exact: true }).selectOption({ label: tagName });
      await page.getByRole('button', { name: 'Показать' }).click();
      await expect(all.locator('[data-solution]')).toHaveCount(0);
    } finally {
      await dbRows(`delete from hdk_tags where name->>'ru' = $1`, [tagName]);
    }
  });
});

test('spaces screens: axe without findings and no horizontal scroll at 360, 768 and 1280', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/ru/agent/kb/spaces', '/ru/agent/kb/spaces/internal', '/ru/agent/solutions?space=internal']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await fits(page), `${path} ${width}`).toBe(true);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations, `${path} ${width}`).toEqual([]);
      if (process.env.K0_SHOTS) await page.screenshot({ path: `${process.env.K0_SHOTS}/${width}-${path.replace(/[/?=]/g, '_')}.png`, fullPage: true });
    }
  }
});
