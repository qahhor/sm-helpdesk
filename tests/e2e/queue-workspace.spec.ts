import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('admin') });

test('Очередь сохраняет поиск и остальные условия при снятии одного фильтра', async ({ page }) => {
  await page.goto('/ru/agent/queues?queue=all&view=dialogs&sort=client_waiting&priority=p2&channel=phone&assignee=none&q=SUP-123456');
  const main = page.getByRole('main');
  const form = main.getByRole('search', { name: 'Отбор очереди' });
  await main.locator('[data-remove-filter="priority"]').click();
  await expect(page).not.toHaveURL(/priority=/);
  await expect(form.locator('[name=q]')).toHaveValue('SUP-123456');
  await expect(form.locator('[name=channel]')).toHaveValue('phone');
  await expect(form.locator('[name=assignee]')).toHaveValue('none');
  await expect(form.locator('[name=sort]')).toHaveValue('client_waiting');
  await expect(form.locator('[name=view]')).toHaveValue('dialogs');
  await main.locator('[data-remove-filter="q"]').click();
  await expect(form.locator('[name=q]')).toHaveValue('');
  await main.locator('[data-reset-filters]').first().click();
  await expect(form.locator('[name=channel]')).toHaveValue('');
  await expect(form.locator('[name=assignee]')).toHaveValue('');
  await expect(form.locator('[name=sort]')).toHaveValue('client_waiting');
  await expect(page).toHaveURL(/queue=all/);
});

test('Очередь на телефоне раскрывает дополнительные фильтры и показывает применённые условия', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/ru/agent/queues?queue=new');
  const form = page.getByRole('search', { name: 'Отбор очереди' });
  const toggle = form.getByRole('button', { name: 'Фильтры' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(form.locator('#queue-priority')).toBeHidden();
  await toggle.click();
  await form.locator('#queue-priority').selectOption('p1');
  await form.locator('#queue-assignee').selectOption('none');
  await form.getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL(/priority=p1/);
  await expect(page.locator('[data-remove-filter="priority"]')).toContainText('P1');
  await expect(page.locator('[data-remove-filter="assignee"]')).toContainText('Без исполнителя');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('Быстрый отбор сохраняет введённый запрос, вид, сортировку и другие условия', async ({ page }) => {
  await page.goto('/ru/agent/queues?queue=all&view=dialogs&sort=client_waiting&channel=phone');
  const form = page.getByRole('search', { name: 'Отбор очереди' });
  const toggle = form.getByRole('button', { name: 'Фильтры' });
  const quick = async (key: string) => {
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    return page.locator('[data-quick-filter="' + key + '"]:visible');
  };
  await form.locator('[name=q]').fill('SUP-123456');
  await (await quick('priority')).click();
  await expect(page).toHaveURL(/priority=p1/);
  await expect(await quick('priority')).toHaveAttribute('aria-pressed', 'true');
  await (await quick('assignee')).click();
  await expect(page).toHaveURL(/assignee=none/);
  await expect(await quick('assignee')).toHaveAttribute('aria-pressed', 'true');
  await (await quick('priority')).click();
  await expect(form.locator('[name=priority]')).toHaveValue('');
  for (const [name, value] of Object.entries({ queue: 'all', view: 'dialogs', sort: 'client_waiting', channel: 'phone', assignee: 'none', q: 'SUP-123456' })) {
    await expect(form.locator('[name=' + name + ']')).toHaveValue(value);
  }
});

test('Очередь и шапка сотрудника помещаются на границе планшетной ширины', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto('/ru/agent/queues?queue=all');
  await expect(page.locator('#queue-priority')).toBeVisible();
  await page.evaluate(async () => { await document.fonts.ready; });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole('main').getByRole('navigation').locator('[aria-current=page]').filter({ hasText: 'Все' })).toBeInViewport();
  const profile = page.locator('header button[title="Меню пользователя"]');
  const name = (await profile.innerText()).trim();
  expect(name).not.toBe('');
  await profile.click();
  await expect(page.getByTestId('user-menu-who')).toBeVisible();
  await expect(page.getByTestId('user-menu-who')).toContainText(name);
});
