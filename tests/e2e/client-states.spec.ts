import { expect, type Page, type Route, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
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

test('подвал как в справке: полоса во всю ширину, ссылки по сетке содержимого (решения 0306, 0389)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'ширина компьютера');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/ru');
  const footer = page.getByTestId('client-footer');
  await expect(footer.getByRole('link', { name: 'smartup24.com' })).toBeVisible();
  await expect(footer.getByRole('link', { name: '+998 71 203-03-05' })).toHaveAttribute('href', 'tel:+998712030305');
  const [barBox, lineBox, gridBox] = [await footer.boundingBox(), await footer.locator('ul').boundingBox(), await page.locator('main [data-wide]').first().boundingBox()];
  expect(barBox?.width).toBe(1440);
  expect(lineBox && gridBox && Math.abs(lineBox.width - gridBox.width)).toBeLessThanOrEqual(1);
  expect(lineBox && gridBox && Math.abs(lineBox.x - gridBox.x)).toBeLessThanOrEqual(1);
});

test('подвал на телефоне над нижним меню, не под ним (решение 0389)', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'телефон');
  await page.goto('/ru');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const footer = page.getByTestId('client-footer');
  const bottomNav = page.locator('nav[data-nav="bottom"]');
  await expect(footer.getByRole('link', { name: 'smartup24.com' })).toBeInViewport();
  const [footerBox, navBox] = [await footer.boundingBox(), await bottomNav.boundingBox()];
  // Верхняя линия нижнего меню (1 px) ложится на край полосы подвала: допуск 2 px с учётом дробных координат.
  expect(footerBox && navBox && footerBox.y + footerBox.height).toBeLessThanOrEqual((navBox?.y ?? 0) + 2);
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

// Решение 0470, п. 8 и 9: страницы кабинета из замера Lighthouse приходят целиком в первом ответе. Отложенная часть
// (граница Suspense, которая дошла позже оболочки) рисовалась после подвала и сдвигала его (CLS 0,106 у обращения).
test('страницы кабинета приходят без отложенных частей', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  for (const path of ['/ru', '/ru/tickets', '/ru/tickets/new', `/ru/tickets/SUP-${number}`, '/ru/ideas']) {
    const html = await (await page.request.get(path)).text();
    expect(html, path).toContain('data-testid="client-footer"');
    expect(html.match(/<!--\$\?-->/g) ?? [], path).toEqual([]);
  }
});
