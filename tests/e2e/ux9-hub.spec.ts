import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { clientTicket } from './helpers/agent-workplace';
import { CLIENT_STATE } from './helpers/client';
import { storageStateOf } from './helpers/staff';

// UX9. На большом экране пользователь может дать больше места очереди и таблицам.
// Выбор ширины рабочего места не меняет настройку узкого окна.
test.describe('UX9. Рабочее место', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('заголовок таблицы SLA сохраняет разметку после загрузки скриптов', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // На новой базе без обращений вместо таблицы показывается пустое состояние.
    await clientTicket(browser, 'В отчёте за сегодня не вижу продажи по новому маршруту.');
    await page.goto('/ru/agent/metrics/lines');
    const head = page.locator('[data-block="sla-categories"] thead');
    await expect(head.locator(':scope > tr > th')).toHaveCount(5);
    // Рабочая кнопка подтверждает, что обработчики уже подключены.
    const menu = page.locator('[data-side-nav]');
    await menu.getByRole('button', { name: 'Свернуть меню' }).click();
    await expect(menu.getByRole('button', { name: 'Развернуть меню' })).toBeVisible();
    await expect(head.locator(':scope > tr > th')).toHaveCount(5);
    expect(errors).toEqual([]);
  });

  test('сворачивание меню на широком экране, независимость двух ширин, переход с клавиатуры', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop');
    await page.goto('/ru/agent/kb');
    const menu = page.locator('[data-side-nav]');
    const size = () => menu.evaluate((el) => el.clientWidth);
    const width = await size();
    const toggle = menu.getByRole('button', { name: 'Свернуть меню' });
    await expect(toggle).toBeVisible();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect.poll(size).toBeLessThan(width);
    await page.reload();
    await expect(menu.getByRole('button', { name: 'Развернуть меню' })).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 800 });
    await menu.getByRole('button', { name: 'Развернуть меню' }).click();
    await expect.poll(size).toBe(width);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(size).toBeLessThan(width);
    await menu.getByRole('button', { name: 'Развернуть меню' }).click();
    await expect.poll(size).toBe(width);
  });
});

test.describe('UX9. Кабинет', () => {
  test.use({ storageState: CLIENT_STATE });
  test('главная и помощь доступны на телефоне с длинным вопросом', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop');
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/ru');
    const form = page.getByTestId('home-describe');
    const box = form.getByRole('textbox');
    await expect(box).toBeVisible();
    await expect(form.getByRole('button', { name: 'Сообщить о проблеме' })).toBeInViewport();
    await expect(form.getByRole('button', { name: 'Найти' })).toBeInViewport();
    await expect(page.getByRole('main').locator('[data-tez]').first()).toBeVisible();
    const question = 'Что делать, если не загружаются заказы? ' + 'Проверка '.repeat(40).trim();
    await box.fill(question);
    await expect(form.getByRole('link', { name: 'Чат с поддержкой' })).toHaveAttribute('href', /chat\?q=/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    const issues = (await new AxeBuilder({ page }).analyze()).violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(issues.map((v) => v.id)).toEqual([]);
    await form.getByRole('link', { name: 'Чат с поддержкой' }).click();
    // Новый чат показывает первое сообщение. Открытый чат продолжает переписку в своём обращении.
    const message = page.getByLabel('Сообщение', { exact: true }).or(page.locator('#field-body'));
    await expect(message).toHaveValue(question);
    if (await page.locator('#field-body').count()) {
      await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+#field-body$/);
      await expect(message).toBeInViewport();
      await message.fill('Мой черновик');
      await page.goto('/ru');
      await box.fill('Уточнение с главной');
      await form.getByRole('link', { name: 'Чат с поддержкой' }).click();
      await expect(message).toHaveValue('Мой черновик');
      await page.getByRole('button', { name: 'Добавить вопрос с главной' }).click();
      await expect(message).toHaveValue('Мой черновик\nУточнение с главной');
    } else {
      await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeEnabled();
      await message.fill('   ');
      await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeDisabled();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  });
});
