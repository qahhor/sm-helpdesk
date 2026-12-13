import { expect, type Page, type Route, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { createClientTicket } from './helpers/tickets';

// Состояния кабинета клиента (ТЗ 8.5; план U1, решение 10; решение 0306): "нет сети" без потери введённого текста и
// скелетоны загрузки при переходе между страницами.
test.use({ storageState: CLIENT_STATE });

/** Ответ на переход задерживается, предзагрузка нет: на экране заготовка страницы, пока ждём. */
async function slowNavigation(page: Page, pattern: RegExp, release: Promise<void>) {
  await page.route(pattern, async (route: Route) => {
    if (route.request().headers()['next-router-prefetch']) return route.continue();
    await release;
    await route.continue().catch(() => undefined);
  });
}

test('нет сети: баннер под шапкой, форма не уходит, текст на месте; связь вернулась: предложение отправить ещё раз', async ({ page, context }) => {
  await page.goto('/ru');
  await page.waitForLoadState('networkidle');
  const banner = page.locator('[data-offline]');
  await expect(banner).toHaveCount(0);
  const field = page.getByLabel('Опишите проблему или вопрос');
  await field.fill('Не проводится документ продажи');

  await context.setOffline(true);
  await expect(banner).toHaveAttribute('data-offline', 'offline');
  await expect(banner).toContainText('Нет связи с интернетом');
  await page.getByRole('button', { name: 'Сообщить о проблеме' }).click();
  await expect(banner).toHaveAttribute('data-offline', 'held');
  await expect(banner).toContainText('Не отправлено');
  // Страница та же, введённый текст не пропал.
  await expect(page).toHaveURL(/\/ru$/);
  await expect(field).toHaveValue('Не проводится документ продажи');
  // Баннер виден и после прокрутки: он закреплён под шапкой.
  await page.mouse.wheel(0, 2000);
  await expect(banner).toBeInViewport();

  await context.setOffline(false);
  await expect(banner).toHaveAttribute('data-offline', 'back');
  await expect(banner).toContainText('Можно отправить ещё раз');
  await page.getByRole('button', { name: 'Сообщить о проблеме' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/new\?q=/);
});

test('линия подвала на компьютере во всю ширину сетки содержимого', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'ширина компьютера');
  // Подвал есть, когда задан показываемый адрес поддержки: без настройки прогона тест его задаёт и убирает.
  const [setting] = await dbRows<{ value: unknown }>(`select value from hdc_settings where code = 'mail.support_addresses'`);
  if (!setting) await dbRows(`insert into hdc_settings (code, value) values ('mail.support_addresses', '[{"address":"support@e2e.test","shown":true}]'::jsonb)`);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru');
    const line = page.locator('footer > div').first();
    await expect(line).toBeVisible();
    const grid = page.locator('main [data-wide]').first();
    const [lineBox, gridBox] = [await line.boundingBox(), await grid.boundingBox()];
    expect(lineBox && gridBox && Math.abs(lineBox.width - gridBox.width)).toBeLessThanOrEqual(1);
    expect(lineBox && gridBox && Math.abs(lineBox.x - gridBox.x)).toBeLessThanOrEqual(1);
  } finally {
    if (!setting) await dbRows(`delete from hdc_settings where code = 'mail.support_addresses'`);
  }
});

test('скелетон загрузки: справка', async ({ page }) => {
  await page.goto('/ru');
  await page.waitForLoadState('networkidle');
  let done = () => {};
  await slowNavigation(page, /\/ru\/help\?_rsc=/, new Promise<void>((resolve) => (done = resolve)));
  await page.getByRole('navigation', { name: 'Основное меню' }).first().getByRole('link', { name: 'Справка' }).click();
  const loading = page.locator('main [data-loading]');
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('role', 'status');
  await expect(loading).toContainText('Загружаем страницу');
  done();
  await expect(loading).toHaveCount(0);
});

// Решение 0470, п. 9: у главной и списка обращений скелетона нет (при первой загрузке он задерживал главное содержимое
// и сдвигал подвал). Пока раздел открывается переходом, нажатый пункт меню показывает полосу ожидания.
test('список обращений без скелетона: пункт меню отвечает на нажатие, пока раздел открывается', async ({ page }) => {
  await page.goto('/ru');
  await page.waitForLoadState('networkidle');
  let done = () => {};
  await slowNavigation(page, /\/ru\/tickets\?_rsc=/, new Promise<void>((resolve) => (done = resolve)));
  const link = page.getByRole('navigation', { name: 'Основное меню' }).first().getByRole('link', { name: 'Обращения' });
  const hint = link.locator('[data-link-pending]');
  await expect(hint).toHaveAttribute('data-link-pending', 'idle');
  await link.click();
  await expect(hint).toHaveAttribute('data-link-pending', 'pending');
  await expect(page.locator('main [data-loading]')).toHaveCount(0);
  done();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Обращения');
  await expect(hint).toHaveAttribute('data-link-pending', 'idle');
});

// Решение 0470: у страницы обращения скелетона нет (он задерживал главное содержимое первой загрузки до конца скриптов).
// Пока обращение открывается переходом, нажатая строка списка показывает полосу ожидания.
test('обращение без скелетона: строка списка отвечает на нажатие, пока обращение открывается', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  await page.goto('/ru/tickets');
  await page.waitForLoadState('networkidle');
  let done = () => {};
  await slowNavigation(page, new RegExp(`/ru/tickets/SUP-${number}\\?_rsc=`), new Promise<void>((resolve) => (done = resolve)));
  const row = page.locator(`main a[href$="/tickets/SUP-${number}"]`).first();
  const hint = row.locator('[data-link-pending]');
  await expect(hint).toHaveAttribute('data-link-pending', 'idle');
  await row.click();
  await expect(hint).toHaveAttribute('data-link-pending', 'pending');
  await expect(page.locator('main [data-loading]')).toHaveCount(0);
  done();
  await expect(page).toHaveURL(new RegExp(`/ru/tickets/SUP-${number}$`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Не проводится накладная');
});
