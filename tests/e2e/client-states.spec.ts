import { expect, type Page, type Route, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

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

for (const [name, link, pattern, heading] of [
  ['список обращений', 'Обращения', /\/ru\/tickets\?_rsc=/, 'Обращения'],
  ['справка', 'Справка', /\/ru\/help\?_rsc=/, null],
] as const)
  test(`скелетон загрузки: ${name}`, async ({ page }) => {
    await page.goto('/ru');
    await page.waitForLoadState('networkidle');
    let done = () => {};
    await slowNavigation(page, pattern, new Promise<void>((resolve) => (done = resolve)));
    await page.getByRole('navigation', { name: 'Основное меню' }).first().getByRole('link', { name: link }).click();
    const loading = page.locator('main [data-loading]');
    await expect(loading).toBeVisible();
    await expect(loading).toHaveAttribute('role', 'status');
    await expect(loading).toContainText('Загружаем страницу');
    done();
    await expect(loading).toHaveCount(0);
    if (heading) await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
  });
