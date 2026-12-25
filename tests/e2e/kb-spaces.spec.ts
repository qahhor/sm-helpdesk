import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { openArticleTab } from './helpers/kb';
import { dropKbSections, kbArticle, kbSection, runMark } from './helpers/kb-reader';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Пространства базы знаний (веха K0, задача 5; ТЗ 18.5, 18.11, KB-25, KB-33; решение 0193): управляющий меняет
// уровни (свежий вход, журнал аудита) и разделы; первая линия экрана не видит; автор кладёт решение в раздел и находит
// его фильтром списка. Изменения общих пространств в этих тестах безвредны для параллельных тестов: уровень agent_l1
// поднимается на шаг (рецензент включает права автора) и возвращается, разделы создаются в Справке и удаляются.
// Стабильность (план IMP1, решение 7): свежий вход нужен только изменению уровней (requireFresh в hdk/api/spaces.ts),
// остальные тесты управляющего берут сохранённую сессию; тесты уровней ролей идут по одному и возвращают уровень;
// разделы убираются и при падении теста (finally), остатки прошлых прогонов снимает tests/e2e/global-setup.ts.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке; узкие ширины задаёт тест доступности');
});

const main = (page: Page) => page.getByRole('main');
/** Страница пространства тяжёлая (дерево разделов Справки общей базы прогонов): итог действия ждём дольше 5 секунд. */
const HEAVY = 15_000;
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
const spaceId = async (code: string) => (await dbRows<{ space_id: string }>(`select space_id from hdk_spaces where code = $1`, [code]))[0]!.space_id;
const roleLevel = async (code: string, role: string) =>
  (await dbRows<{ level: number }>(`select m.level from hdk_space_members m join hdk_spaces s using (space_id) where s.code = $1 and m.role = $2`, [code, role]))[0]?.level;

/** Раздел из базы (управляющий создаёт его экраном, это проверяет тест ниже): название на русском, родитель. */
async function sectionRow(code: string, name: string, parentId: string | null = null, position = 999): Promise<string> {
  const [row] = await dbRows<{ section_id: string }>(`insert into hdk_sections (space_id, parent_id, position) values ($1, $2, $3) returning section_id`, [await spaceId(code), parentId, position]);
  await dbRows(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [row!.section_id, name, `s-${unique()}`]);
  return row!.section_id;
}
/** Разделы, созданные экраном, по метке в названии: от вложенных к родителям (три уровня, решение 0193 п. 4). */
async function dropSectionsMarked(id: string) {
  for (let depth = 0; depth < 3; depth++) {
    await dbRows(
      `delete from hdk_sections s where s.section_id in (select section_id from hdk_section_translations where name like $1)
         and not exists (select 1 from hdk_sections c where c.parent_id = s.section_id)`,
      [`% ${id}`],
    );
  }
}
/** Разделы теста удаляются от вложенных к родителям. */
async function dropSections(ids: string[]) {
  for (const id of [...ids].reverse()) await dbRows(`delete from hdk_sections where section_id = $1`, [id]);
}
/** Итог действия на экране: в окне, ниже закреплённой верхней панели и с фокусом (FocusNotice). */
async function noticeInView(page: Page, text: string | RegExp) {
  const notice = main(page).locator('[data-focus-notice]').filter({ hasText: text });
  await expect(notice).toBeInViewport({ timeout: HEAVY });
  await expect(notice).toBeFocused();
  const header = await page.locator('header').first().boundingBox();
  const box = await notice.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
  return notice;
}
/** Вход сделан 20 минут назад: для изменения уровней он уже не свежий. */
async function makeSignInStale(page: Page) {
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith('hub.session_token'));
  const token = decodeURIComponent(cookie!.value).split('.')[0];
  await dbRows(`update auth.session set "createdAt" = now() - interval '20 minutes', "freshAuthAt" = now() - interval '20 minutes' where token = $1`, [token]);
}

/** Уровень роли в строке таблицы уровней: выбор и "Сохранить" этой строки. */
async function setRoleLevel(page: Page, role: string, level: string) {
  const row = page.getByTestId('space-role-levels').getByRole('row', { name: new RegExp(role) });
  await row.getByRole('combobox').selectOption({ label: level });
  await row.getByRole('button', { name: 'Сохранить' }).click();
}

// Уровни ролей меняет только свежий вход управляющего. Оба теста меняют общие уровни ролей, поэтому идут по одному в
// одном воркере (без пропуска второго при падении первого) и возвращают уровень в finally.
test.describe('role levels', () => {
  test.describe.configure({ mode: 'default' });

  test('admin changes agent_l1 level in Internal and the change is in the audit log', async ({ page }) => {
    // Свежий вход: уровни меняются только после входа не старше 15 минут.
    await signInStaff(page, staffAccount('admin'));
    // Пространства не пункт меню (решение 0299): ссылка на странице базы знаний у управляющего.
    await page.goto('/ru/agent/kb');
    await page.getByRole('navigation', { name: 'Разделы базы знаний' }).getByRole('link', { name: 'Настройки' }).click();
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
      await expect(main(page).getByRole('status').first()).toContainText('Уровень роли сохранён', { timeout: HEAVY });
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
      await expect(main(page).getByRole('status').first()).toContainText('Уровень роли сохранён', { timeout: HEAVY });
    }
    expect(await roleLevel('internal', 'agent_l1')).toBe(2);
  });

  test('at 360 the result of a level or section action is in view and focused, sign in again link included', async ({ page }) => {
    // Проверка K0, F1: страница длиннее экрана, итог раньше стоял вверху и уходил за край.
    await page.setViewportSize({ width: 360, height: 740 });
    await signInStaff(page, staffAccount('admin'));
    const id = unique();
    const parent = await sectionRow('help', `Родитель ${id}`);
    const child = await sectionRow('help', `Вложенный ${id}`, parent);
    const productLevel = await roleLevel('help', 'product');
    try {
      await page.goto('/ru/agent/kb/spaces/help');
      await page.getByRole('button', { name: `Удалить раздел: Родитель ${id}` }).click();
      // Удаление спрашивает вопросом в строке (HDK1 У5).
      await page.getByRole('button', { name: 'Удалить раздел', exact: true }).click();
      await noticeInView(page, 'в нём есть статьи или вложенные разделы');
      await page.getByRole('button', { name: `Удалить раздел: Вложенный ${id}` }).click();
      // Удаление спрашивает вопросом в строке (HDK1 У5).
      await page.getByRole('button', { name: 'Удалить раздел', exact: true }).click();
      await noticeInView(page, 'Раздел удалён');

      await setRoleLevel(page, 'Продукт', 'Читатель');
      await noticeInView(page, 'Уровень роли сохранён');

      await makeSignInStale(page);
      await setRoleLevel(page, 'Продукт', 'Автор');
      const stale = await noticeInView(page, 'войдите заново');
      await expect(stale.getByRole('link', { name: 'Войти заново' })).toBeInViewport();
      expect(await roleLevel('help', 'product')).toBe(1);
    } finally {
      await dropSections([parent, child]);
      // Уровень продукта в Справке возвращается и тогда, когда тест упал после "Сохранить".
      if (productLevel !== undefined) await dbRows(`update hdk_space_members set level = $1 where role = 'product' and space_id = $2`, [productLevel, await spaceId('help')]);
    }
  });
});

// Разделы и экраны пространств: свежий вход не нужен, сессия управляющего сохранённая (вход заново в каждом тесте брал
// общий код второго фактора и ждал повтора).
test.describe('manager with a saved session', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('admin creates a section two levels deep and reorders it', async ({ page }) => {
    const id = unique();
    const parent = `Заказы ${id}`;
    const first = `Возвраты ${id}`;
    const second = `Обмены ${id}`;
    // Разделы создаёт экран: при падении посередине они убираются по метке в названии, а не копятся в общей базе.
    try {
      await page.goto('/ru/agent/kb/spaces/help');
      const addSection = async (name: string, parentName?: string) => {
        const form = page.getByRole('form', { name: 'Новый раздел' });
        await form.getByLabel('Название: Русский').fill(name);
        if (parentName) await form.getByLabel('Родитель').selectOption({ label: parentName });
        await form.getByRole('button', { name: 'Добавить раздел' }).click();
        // Итог прошлого добавления с тем же текстом уже на странице: ждём сам раздел, затем сброс формы.
        await expect(page.getByRole('button', { name: `Удалить раздел: ${name}` })).toBeVisible({ timeout: HEAVY });
        await expect(main(page).getByRole('status').first()).toContainText('Раздел сохранён', { timeout: HEAVY });
        await expect(form.getByLabel('Название: Русский')).toHaveValue('');
      };
      await addSection(parent);
      await addSection(first, parent);
      // То же название под тем же родителем сервер отклоняет (долг 0193, пункт 9): раздел не появляется второй раз.
      {
        const form = page.getByRole('form', { name: 'Новый раздел' });
        await form.getByLabel('Название: Русский').fill(first.toUpperCase());
        await form.getByLabel('Родитель').selectOption({ label: parent });
        await form.getByRole('button', { name: 'Добавить раздел' }).click();
        await expect(main(page).getByRole('alert')).toContainText('уже есть раздел с таким названием', { timeout: HEAVY });
        expect(await dbRows(`select 1 from hdk_section_translations where lower(name) = lower($1)`, [first])).toHaveLength(1);
      }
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
      await expect(main(page).getByRole('status').first()).toContainText('Раздел перемещён', { timeout: HEAVY });
      // Раздел стал первым: кнопка "Выше" выключена, фокус на соседней кнопке той же строки (HDK2, У21).
      await expect(page.getByRole('button', { name: `Ниже: ${second}` })).toBeFocused();
      await expect(children.nth(0)).toContainText(second);
      await expect(children.nth(1)).toContainText(first);
      const moved = await dbRows(`select 1 from hdc_audit_log where action = 'kb.section_moved' and diff->>'direction' = 'up' and created_on > now() - interval '5 minutes'`);
      expect(moved.length).toBeGreaterThan(0);
      // Раздел с вложенными разделами не удаляется; пустые удаляются, затем и родитель.
      await page.getByRole('button', { name: `Удалить раздел: ${parent}` }).click();
      // Удаление спрашивает вопросом в строке (HDK1 У5).
      await page.getByRole('button', { name: 'Удалить раздел', exact: true }).click();
      await expect(main(page).getByRole('alert')).toContainText('в нём есть статьи или вложенные разделы', { timeout: HEAVY });
      // Отказ перерисовывает дерево и закрывает вопрос; пока ответ не дошёл, кнопка вопроса ещё занята.
      await expect(page.getByTestId('confirm-submit')).toHaveCount(0, { timeout: HEAVY });
      for (const name of [first, second, parent]) {
        // Прошлое удаление закончилось, его вопрос закрыт: иначе кнопок "Удалить раздел" две.
        await expect(page.getByTestId('confirm-submit')).toHaveCount(0, { timeout: HEAVY });
        await page.getByRole('button', { name: `Удалить раздел: ${name}` }).click();
        // Удаление спрашивает вопросом в строке (HDK1 У5). Вопрос заменяет кнопку строки, поэтому ждём, пока уйдёт сам
        // вопрос: иначе следующий шаг находит две кнопки "Удалить раздел" (план AU2, И3-5).
        const ask = tree.getByTestId('confirm-submit');
        await ask.getByRole('button', { name: 'Удалить раздел', exact: true }).click();
        await expect(ask).toHaveCount(0, { timeout: HEAVY });
        // Итог прошлого удаления с тем же текстом уже на странице: ждём, что исчез сам раздел.
        await expect(page.getByRole('button', { name: `Удалить раздел: ${name}` })).toHaveCount(0, { timeout: HEAVY });
        await expect(main(page).getByRole('status').first()).toContainText('Раздел удалён');
      }
      await expect(tree).not.toContainText(id);
    } finally {
      await dropSectionsMarked(id);
    }
  });

  test('manager reorders the articles of a section and the help section page shows the new order', async ({ page }) => {
    // KB-33 (решение 0315): порядок статей раздела задаёт управляющий кнопками "Выше" и "Ниже" на странице раздела;
    // посетитель справки видит статьи в этом порядке. Статьи кладёт база (helpers/kb-reader), все с позицией 0: до
    // первой перестановки порядок по заголовку.
    const mark = runMark();
    const section = await kbSection('help', { ru: `Порядок ${mark}` });
    const a = await kbArticle({ title: `Аванс ${mark}`, section });
    const b = await kbArticle({ title: `Баланс ${mark}`, section });
    const c = await kbArticle({ title: `Возврат ${mark}`, section });
    try {
      await page.goto('/ru/agent/kb/spaces/help');
      await page.getByRole('link', { name: `Порядок статей (3): Порядок ${mark}` }).click();
      await expect(page).toHaveURL(new RegExp(`/ru/agent/kb/spaces/help/sections/${section.number}$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Порядок ${mark}`);
      const items = page.getByTestId('section-articles').locator('li');
      await expect(items).toHaveCount(3);
      await expect(items).toContainText([a.title, b.title, c.title]);
      await expect(page.getByRole('button', { name: `Выше: ${a.title}` })).toBeDisabled();
      await expect(page.getByRole('button', { name: `Ниже: ${c.title}` })).toBeDisabled();
      await page.getByRole('button', { name: `Выше: ${c.title}` }).click();
      await expect(main(page).getByRole('status').first()).toContainText('Статья перемещена', { timeout: HEAVY });
      await expect(items).toContainText([a.title, c.title, b.title]);
      await expect(page.getByRole('button', { name: `Выше: ${c.title}` })).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`/sections/${section.number}$`));
      // Сразу на место: третьим, затем обратно вторым; фокус остаётся на строке.
      for (const [place, order] of [['3', [a, b, c]], ['2', [a, c, b]]] as const) {
        await page.getByLabel(`Место: ${c.title}`).fill(place);
        await page.getByRole('button', { name: `Поставить: ${c.title}` }).click();
        await expect(items).toContainText(order.map((item) => item.title), { timeout: HEAVY });
        await expect(page.getByRole('button', { name: `Поставить: ${c.title}` })).toBeFocused();
      }
      await expect(page.getByRole('button', { name: `Ниже: ${b.title}` })).toBeDisabled();
      const moved = await dbRows<{ diff: Record<string, unknown> }>(`select diff from hdc_audit_log where action = 'kb.article_moved' and object_id = $1 order by created_on, audit_id`, [c.articleId]);
      expect(moved.map((row) => row.diff)).toEqual([{ number: c.number, sectionId: section.sectionId, direction: 'up' }, { number: c.number, sectionId: section.sectionId, position: 3 }, { number: c.number, sectionId: section.sectionId, position: 2 }]);
      // Узкий экран: без горизонтальной прокрутки, axe без замечаний.
      await page.setViewportSize({ width: 360, height: 740 });
      expect(await fits(page)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

      await page.goto(`/ru/kb/s/${section.ref}`);
      await expect(page.getByTestId('reader-articles').getByRole('link')).toHaveText([new RegExp(a.title), new RegExp(c.title), new RegExp(b.title)]);
    } finally {
      await dropKbSections([section]);
    }
  });

  test('double click adds one section and moves it one place', async ({ page }) => {
    // Проверка K0, F3: формы блокируются на время отправки.
    const id = unique();
    const parent = await sectionRow('help', `Двойной ${id}`);
    const ids = [parent];
    try {
      for (const name of ['A', 'B', 'C']) ids.push(await sectionRow('help', `${name} ${id}`, parent, ids.length));
      await page.goto('/ru/agent/kb/spaces/help');
      const form = page.getByRole('form', { name: 'Новый раздел' });
      await form.getByLabel('Название: Русский').fill(`D ${id}`);
      await form.getByRole('button', { name: 'Добавить раздел' }).dblclick();
      // Отметка итога в адресе снимается после показа (план HDK2, У17): ждём сам итог, до добавления его на странице нет.
      await expect(main(page).getByRole('status').first()).toContainText('Раздел сохранён', { timeout: HEAVY });
      await page.waitForLoadState('networkidle');
      const added = await dbRows<{ section_id: string }>(`select section_id from hdk_section_translations where name = $1`, [`D ${id}`]);
      ids.push(...added.map((row) => row.section_id));
      expect(added).toHaveLength(1);

      await page.getByRole('button', { name: `Ниже: A ${id}` }).dblclick();
      // До перемещения на странице итог "Раздел сохранён": ждём смену текста итога, отметки в адресе уже нет (план HDK2, У17).
      await expect(main(page).getByRole('status').first()).toContainText('Раздел перемещён', { timeout: HEAVY });
      await page.waitForLoadState('networkidle');
      const order = await dbRows<{ name: string }>(
        `select t.name from hdk_sections s join hdk_section_translations t on t.section_id = s.section_id and t.locale = 'ru' where s.parent_id = $1 order by s.position`,
        [parent],
      );
      expect(order.map((row) => row.name)).toEqual([`B ${id}`, `A ${id}`, `C ${id}`]);
    } finally {
      await dropSections(ids);
    }
  });

  test('the sections tree grows linearly: rename and move forms of a section open on demand', async ({ page }) => {
    // Полный прогон K5 (решение 0244, часть 4): в общей базе прогонов у Справки накопилась сотня разделов, а у каждого
    // раздела был свой выбор родителя со всеми разделами. Страница весила 4 МБ, итог действия раздела приходил позже 5
    // секунд. Теперь варианты родителя строятся только у открытой формы раздела.
    const id = unique();
    const own = await sectionRow('help', `Линейный ${id}`);
    try {
      await page.goto('/ru/agent/kb/spaces/help');
      const tree = page.getByTestId('space-sections');
      await expect(tree.getByRole('button', { name: `Удалить раздел: Линейный ${id}` })).toBeVisible();
      await expect(tree.locator('option')).toHaveCount(0);
      await tree.locator('summary', { hasText: `Переименовать: Линейный ${id}` }).click();
      const parent = page.getByLabel(`Родитель: Линейный ${id}`);
      await expect(parent).toBeVisible();
      // Разделы и варианты считаются по одной и той же отрисовке страницы, одним чтением: параллельные тесты добавляют и
      // удаляют разделы Справки, и число из базы в другой момент с вариантами не сравнить (полный прогон K5, часть 5).
      // Варианты есть только у открытой формы, их не больше, чем разделов: верхний уровень и разделы, кроме самого.
      const counts = await tree.evaluate(
        (root, sectionId) => ({
          sections: root.querySelectorAll('li[data-section]').length,
          options: root.querySelectorAll('option').length,
          parent: root.querySelector(`select[id="parent-${sectionId}"]`)?.querySelectorAll('option').length ?? -1,
        }),
        own,
      );
      expect(counts.parent).toBeGreaterThan(0);
      expect(counts.options).toBe(counts.parent);
      expect(counts.parent).toBeLessThanOrEqual(counts.sections);
      await expect(page.getByLabel('Название: Русский').and(page.locator(`[id^="rename-${own}"]`))).toHaveValue(`Линейный ${id}`);
    } finally {
      await dropSections([own]);
    }
  });

  test('a section at depth three is never offered as a parent', async ({ page }) => {
    // Проверка K0, F4 (б), решение 0193 п. 4: родитель не глубже трёх уровней, ни при создании, ни при переносе.
    const id = unique();
    const one = await sectionRow('help', `Первый ${id}`);
    const two = await sectionRow('help', `Второй ${id}`, one);
    const three = await sectionRow('help', `Третий ${id}`, two);
    const loose = await sectionRow('help', `Отдельный ${id}`);
    try {
      await page.goto('/ru/agent/kb/spaces/help');
      const options = (select: ReturnType<Page['getByLabel']>) => select.locator('option').allTextContents();
      const add = await options(page.getByRole('form', { name: 'Новый раздел' }).getByLabel('Родитель'));
      expect(add.some((text) => text.includes(`Первый ${id}`))).toBe(true);
      expect(add.some((text) => text.includes(`Второй ${id}`))).toBe(true);
      expect(add.some((text) => text.includes(`Третий ${id}`))).toBe(false);
      // Путь от корня в тексте варианта: разделы с одинаковым названием различимы.
      expect(add).toContain(`Первый ${id} / Второй ${id}`);
      // Выбор родителя раздела стоит в его форме "Переименовать": варианты появляются, когда форма открыта.
      const parentOf = async (name: string) => {
        await page.getByTestId('space-sections').locator('summary', { hasText: `Переименовать: ${name}` }).click();
        const select = page.getByLabel(`Родитель: ${name}`);
        await expect(select).toBeVisible();
        return options(select);
      };
      const move = await parentOf(`Отдельный ${id}`);
      expect(move.some((text) => text.includes(`Второй ${id}`))).toBe(true);
      expect(move.some((text) => text.includes(`Третий ${id}`))).toBe(false);
      // Раздел с двумя уровнями вложенных переносится только на верхний уровень.
      expect(await parentOf(`Первый ${id}`)).toEqual(['Верхний уровень']);
    } finally {
      await dropSections([one, two, three, loose]);
    }
  });

  test('spaces screens: axe without findings and no horizontal scroll at 360, 768 and 1280', async ({ page }) => {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of ['/ru/agent/kb/spaces', '/ru/agent/kb/spaces/internal', '/ru/agent/kb/report?space=internal']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await fits(page), `${path} ${width}`).toBe(true);
        const axe = await new AxeBuilder({ page }).analyze();
        expect(axe.violations, `${path} ${width}`).toEqual([]);
        if (process.env.K0_SHOTS) await page.screenshot({ path: `${process.env.K0_SHOTS}/${width}-${path.replace(/[/?=]/g, '_')}.png`, fullPage: true });
      }
    }
  });
});

test.describe('second line with a personal level', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('agent_l2 with a personal manager level sees the menu item and only that space', async ({ page }) => {
    // Проверка K0, F4 (а), решение 0193 п. 1: пункт меню по уровню 5, а не по роли. Вторая линия, а не первая: у неё
    // уже уровень 4 (публикует), личный уровень 5 добавляет только управление пространством. Первой линии он открыл бы
    // публикацию, и параллельные тесты прав первой линии падали бы (у l1 нет личного уровня ни в одном тесте).
    const [user] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);
    // Без личного уровня (уровень роли 4) ссылки нет. Пространства не пункт меню (решение 0299), а ссылка базы знаний.
    // Пункт "Настройки" ведёт на пространства только управляющего (план HDK3, А1), остальных на проверку ссылок.
    const spacesLink = () => page.getByRole('navigation', { name: 'Разделы базы знаний' }).locator('a[href="/ru/agent/kb/spaces"]').filter({ visible: true });
    await page.goto('/ru/agent/kb');
    await expect(page.getByRole('navigation', { name: 'Разделы базы знаний' })).toBeVisible();
    await expect(spacesLink()).toHaveCount(0);
    await dbRows(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 5)`, [await spaceId('clients'), user!.id]);
    try {
      await page.goto('/ru/agent/kb');
      await spacesLink().click();
      await expect(page).toHaveURL(/\/ru\/agent\/kb\/spaces$/);
      await expect(page.getByTestId('kb-spaces').locator('[data-space]')).toHaveCount(1);
      await expect(page.getByTestId('kb-spaces').locator('[data-space="clients"]')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Новая база' })).toHaveCount(0);
      expect((await page.goto('/ru/agent/kb/spaces/internal'))?.status()).toBe(404);
      expect((await page.goto('/ru/agent/kb/spaces/clients'))?.status()).toBe(200);
    } finally {
      await dbRows(`delete from hdk_space_members where user_id = $1`, [user!.id]);
    }
  });
});

test.describe('first line', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('agent_l1 gets not found on spaces settings', async ({ page }) => {
    for (const path of ['/ru/agent/kb/spaces', '/ru/agent/kb/spaces/internal', '/ru/agent/kb/spaces/help']) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { name: 'Страница не найдена' })).toBeVisible();
    }
    // Ссылки на пространства у первой линии нет, пункта меню нет ни у кого (решение 0299).
    await page.goto('/ru/agent/kb');
    await expect(page.getByRole('navigation', { name: 'Разделы базы знаний' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Разделы базы знаний' }).locator('a[href="/ru/agent/kb/spaces"]')).toHaveCount(0);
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
      // Одна форма создания статьи (план HDK2, У24): пространство выбирают явно, строки "По видимости" в ней нет.
      await expect(page.getByLabel('Пространство', { exact: true }).locator('option')).toHaveText(['Справка', 'Для клиентов', 'Внутреннее']);
      await page.getByLabel('Пространство', { exact: true }).selectOption({ label: 'Для клиентов' });
      await page.getByRole('button', { name: 'Создать' }).click();
      await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
      const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
      // Одна форма создания (план HDK2, У24) кладёт в статью шаблон вида: у инструкции три раздела.
      await expect(page.locator('.doc-editor h2')).toHaveText(['Что понадобится', 'Что сделать', 'Что получится']);
      await openArticleTab(page, 'Свойства');
      await expect(page.getByLabel('Вид статьи')).toHaveValue('instruction');
      await expect(page.getByLabel('Пространство', { exact: true })).toHaveValue('clients');
      await page.getByLabel('Раздел', { exact: true }).selectOption({ label: sectionName });
      await page.getByRole('button', { name: 'Перенести' }).click();
      await expect
        .poll(async () => (await dbRows<{ section_id: string | null }>(`select section_id from hdk_articles where number = $1`, [number]))[0]?.section_id)
        .toBe(section!.section_id);
      const [audit] = await dbRows<{ diff: Record<string, unknown> }>(`select diff from hdc_audit_log where action = 'solution.space_changed' and diff->>'number' = $1`, [String(number)]);
      expect(audit?.diff).toMatchObject({ toSection: section!.section_id });

      await page.goto('/ru/agent/kb/report');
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
      await openArticleTab(page, 'Свойства');
      const tags = page.getByTestId('solution-tags');
      await tags.getByLabel('Название тега').fill(tagName);
      await tags.getByRole('button', { name: 'Создать тег' }).click();
      await expect(tags.getByRole('checkbox', { name: tagName })).toBeChecked();
      await expect(tags.getByRole('status')).toHaveText('Тег сохранён');
      const tagged = await dbRows(`select 1 from hdk_article_tags t join hdk_articles a using (article_id) where a.number = $1`, [number]);
      expect(tagged).toHaveLength(1);
      // Тег с тем же названием второй раз не создаётся: Enter в поле отмечает существующий тег (проверка K0, F8).
      await tags.getByRole('checkbox', { name: tagName }).uncheck();
      await expect(tags.getByRole('status')).toHaveText('Тег сохранён');
      await tags.getByLabel('Название тега').fill(tagName.toUpperCase());
      await tags.getByLabel('Название тега').press('Enter');
      await expect(tags.getByRole('checkbox', { name: tagName })).toBeChecked();
      await expect(tags.getByRole('status')).toHaveText('Такой тег уже есть: он отмечен');
      expect(await dbRows(`select 1 from hdk_tags where lower(name->>'ru') = lower($1)`, [tagName])).toHaveLength(1);
      await expect.poll(async () => (await dbRows(`select 1 from hdk_article_tags t join hdk_articles a using (article_id) where a.number = $1`, [number])).length).toBe(1);
      // Подсказка по аудитории статьи (проверка K0, F5): клиенты видят теги статьи для клиентов после публикации.
      await expect(tags).toContainText('Клиенты видят теги после публикации');
      await page.getByRole('checkbox', { name: /Только через сотрудника/ }).check();
      await expect(page.getByTestId('solution-moved')).toBeVisible();
      await expect(tags).toContainText('Статья только для сотрудников: клиенты её теги не видят.');
      await expect(tags).not.toContainText('Клиенты видят теги после публикации');

      await page.goto('/ru/agent/kb/report');
      await page.getByLabel('Тег', { exact: true }).selectOption({ label: tagName });
      await page.getByRole('button', { name: 'Показать' }).click();
      const all = page.getByTestId('solutions-all');
      await expect(all.locator('[data-solution]')).toHaveCount(1);
      await expect(all.locator(`[data-solution="${number}"]`)).toBeVisible();
      // Снять тег: фильтр решения больше не находит.
      await page.goto(`/ru/agent/solutions/${number}`);
      await page.getByTestId('solution-tags').getByRole('checkbox', { name: tagName }).uncheck();
      await expect(page.getByTestId('solution-tags').getByRole('status')).toHaveText('Тег сохранён');
      await page.goto('/ru/agent/kb/report');
      await page.getByLabel('Тег', { exact: true }).selectOption({ label: tagName });
      await page.getByRole('button', { name: 'Показать' }).click();
      await expect(all.locator('[data-solution]')).toHaveCount(0);
    } finally {
      await dbRows(`delete from hdk_tags where name->>'ru' = $1`, [tagName]);
    }
  });
});
