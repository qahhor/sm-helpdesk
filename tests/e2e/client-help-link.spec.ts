import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

// Веха K3, задача Г5 от координатора (решение 0233): справка кабинета /help доступна из кабинета без пятого пункта
// основного меню (решение 0231, пункт 12: пятый пункт ломал нижнюю панель на ширине 320-360). Ссылка "Справка" стоит
// на главной кабинета рядом со ссылками на известные проблемы и объявления и в меню пользователя.

test.use({ storageState: CLIENT_STATE });

test('cabinet home links to help', async ({ page }) => {
  await page.goto('/ru');
  const link = page.getByRole('main').getByRole('link', { name: 'Справка', exact: true });
  await expect(link).toHaveAttribute('href', '/ru/help');
  await link.click();
  await expect(page).toHaveURL('/ru/help');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Основное меню по-прежнему из четырёх пунктов.
  await expect(page.getByRole('navigation', { name: 'Основное меню' }).first().getByRole('link')).toHaveCount(4);
});

test('user menu links to help in every language', async ({ page }) => {
  for (const [locale, label, menu] of [
    ['ru', 'Справка', 'Меню пользователя'],
    ['uz', 'Yordam', 'Foydalanuvchi menyusi'],
    ['en', 'Help', 'User menu'],
  ] as const) {
    await page.goto(`/${locale}`);
    await page.locator(`button[title="${menu}"]`).click();
    const item = page.getByRole('menuitem', { name: label, exact: true });
    await expect(item, locale).toHaveAttribute('href', `/${locale}/help`);
    await page.keyboard.press('Escape');
  }
});
