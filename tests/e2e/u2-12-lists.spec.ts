import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { storageStateOf } from './helpers/staff';

// План U2, шаг U2-12 (сверка UI/UX 14.12; решение 0389, пункты 20-23): подвал "Показано" с клавишами J, K и X,
// фильтры статей пилюлями, сотрудники таблицей и организация клиента в две колонки.

const main = (page: Page) => page.getByRole('main');
const seriousAxe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id);
};

test.describe('рабочее место', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'таблицы разделов сотрудника на компьютере');
  });
  test.use({ storageState: storageStateOf('admin') });

  test('подвал списка: "Показано", J и K ведут строки, Enter открывает', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/agent/kb');
    const frame = main(page).locator('[data-table-frame]').filter({ has: page.getByTestId('kb-list') });
    const footer = frame.locator('[data-table-footer]');
    const rows = await page.getByTestId('kb-list').locator('tbody tr').count();
    // Список листается по курсору (план HDK2): пока есть следующая страница, числа "из" в подвале нет.
    await expect(footer.locator('p').first()).toHaveText(new RegExp(`^Показано 1-${rows}(?: из ${rows})?$`));
    await expect(footer.locator('kbd')).toHaveText(['J', 'K', 'Enter', 'X']);
    // Подвал в той же рамке под таблицей.
    const [table, foot] = await Promise.all([page.getByTestId('kb-list').boundingBox(), footer.boundingBox()]);
    expect((foot?.y ?? 0) + 1).toBeGreaterThanOrEqual((table?.y ?? 0) + (table?.height ?? 0));

    await page.locator('html[data-hotkeys="ready"]').waitFor();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const links = page.getByTestId('kb-list').locator('tbody tr').locator('a[href]');
    await page.keyboard.press('j');
    const first = page.getByTestId('kb-list').locator('tbody tr').nth(0).locator('a[href]').first();
    await expect(first).toBeFocused();
    if (rows > 1) {
      await page.keyboard.press('j');
      await expect(page.getByTestId('kb-list').locator('tbody tr').nth(1).locator('a[href]').first()).toBeFocused();
      await page.keyboard.press('k');
      await expect(first).toBeFocused();
    }
    // X отмечает флажок строки (массовые действия), повтор снимает.
    const box = page.getByTestId('kb-list').locator('tbody tr').nth(0).locator('input[type="checkbox"]');
    await page.keyboard.press('x');
    await expect(box).toBeChecked();
    await page.keyboard.press('x');
    await expect(box).not.toBeChecked();
    // Буквы в поле ввода остаются буквами.
    const search = page.getByTestId('kb-filters').getByLabel('Поиск по заголовку');
    await search.focus();
    await page.keyboard.press('j');
    await expect(first).not.toBeFocused();
    await expect(search).toHaveValue('j');
    await expect(page).toHaveURL(/[?&]q=j(?:&|$)/);
    await search.clear();
    await expect(page).toHaveURL(/\/ru\/agent\/kb$/);
    expect(await links.count()).toBeGreaterThan(0);
    const href = await first.getAttribute('href');
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${href}$`));
  });

  test('справка клавиш называет J, K и X', async ({ page }) => {
    await page.goto('/ru/agent/kb');
    await page.locator('html[data-hotkeys="ready"]').waitFor();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Shift+?');
    const help = page.getByRole('dialog', { name: 'Клавиши рабочего места' });
    await expect(help).toContainText('Следующая строка списка');
    await expect(help).toContainText('Предыдущая строка списка');
    await expect(help).toContainText('Отметить строку');
  });

  test('фильтры статей одной строкой пилюль, "Требуют проверки" переключателем', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/agent/kb?verify=1&lang=ru');
    const search = page.getByTestId('kb-filters');
    await expect(search.locator('details')).toHaveCount(0);
    const pills = ['Пространство', 'Раздел', 'Вид', 'Язык', 'Владелец'].map((name) => search.getByLabel(name, { exact: true }));
    for (const pill of pills) await expect(pill).toBeVisible();
    await expect(search.getByLabel('Язык', { exact: true })).toHaveValue('ru');
    await expect(search.getByLabel('Требуют проверки')).toBeChecked();
    const tops = await Promise.all(pills.map(async (pill) => (await pill.boundingBox())?.y ?? -1));
    expect(Math.max(...tops) - Math.min(...tops), `верх фильтров: ${tops.join(', ')}`).toBeLessThanOrEqual(8);
    // Снять отбор и показать: параметра в адресе больше нет.
    await search.getByLabel('Язык', { exact: true }).selectOption('');
    await search.getByRole('button', { name: 'Показать' }).click();
    await expect(page).not.toHaveURL(/lang=ru/);
    expect(await seriousAxe(page)).toEqual([]);
  });

  test('сотрудники таблицей: имя открывает карточку, подвал "Показано"', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/agent/settings/staff');
    const table = main(page).locator('[data-staff-table]');
    const count = await table.locator('tbody tr').count();
    await expect(main(page).locator('[data-table-footer]')).toContainText(`Показано 1-${count} из ${count}`);
    // Шапка таблицы видна от 1024 px.
    await expect(table.getByRole('columnheader', { name: 'Роль' })).toBeVisible();
    const link = table.locator('a[data-row-link]').first();
    const name = (await link.textContent()) ?? '';
    await link.click();
    await expect(main(page).getByRole('heading', { level: 2, name: new RegExp(name.trim()) })).toBeVisible();
    await expect(table.locator('tr.bg-selected')).toHaveCount(1);
    expect(await seriousAxe(page)).toEqual([]);
  });
});

test.describe('кабинет клиента', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name === 'narrow', 'кабинет клиента проверяется на телефоне и компьютере');
    await withOwnAddress(page);
  });

  test('организация: название в заголовке, участники слева, приглашение и сводка справа', async ({ page }, info) => {
    const sub = uniqueSub();
    const org = `Компания ${sub}`;
    await signInAsCustom(page, { sub, name: 'Директор Тестов', company_id: `c${sub}`, company_name: org, role: 'director' });
    if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/org');
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(org);
    await expect(main(page)).toContainText('Организация · вы администратор');
    const members = page.getByTestId('org-members');
    const self = members.getByRole('row', { name: /Директор Тестов/ });
    await expect(self).toContainText('Это вы');
    await expect(self).toContainText('Активен');
    await expect(self.locator('[aria-hidden]').first()).toHaveText('ДТ');
    const invite = main(page).getByRole('heading', { name: 'Пригласить коллегу' });
    const summary = page.getByTestId('org-summary');
    const [membersBox, inviteBox, summaryBox] = await Promise.all([members.boundingBox(), invite.boundingBox(), summary.boundingBox()]);
    if (info.project.name === 'desktop') {
      // Две колонки: приглашение справа от участников, сводка под приглашением.
      expect(inviteBox!.x).toBeGreaterThan(membersBox!.x + membersBox!.width);
      expect(summaryBox!.y).toBeGreaterThan(inviteBox!.y);
    } else {
      // Телефон: одна колонка, сначала участники.
      expect(inviteBox!.y).toBeGreaterThan(membersBox!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    expect(await seriousAxe(page)).toEqual([]);
  });
});
