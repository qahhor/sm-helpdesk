import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

// Справка кабинета /help (веха K3, задача Г5; решение 0233). С U1-2б (решения 0297 и 0302) "Справка" пункт основного
// меню вместо "Профиля" (профиль в меню под аватаром), на главной она блоком рядом с известными проблемами и
// объявлениями. Пунктов основного меню по-прежнему четыре (решение 0231, пункт 12).

test.use({ storageState: CLIENT_STATE });

test('cabinet home links to help', async ({ page }) => {
  await page.goto('/ru');
  const link = page.getByTestId('home-blocks').getByRole('link', { name: /^Справка/ });
  await expect(link).toHaveAttribute('href', '/ru/help');
  await link.click();
  await expect(page).toHaveURL('/ru/help');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Основное меню по-прежнему из четырёх пунктов, текущий раздел "Справка".
  const nav = page.getByRole('navigation', { name: 'Основное меню' }).first();
  await expect(nav.getByRole('link')).toHaveCount(4);
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Справка');
});

test('main menu links to help and user menu to profile in every language', async ({ page }) => {
  // Основное меню по имени: в подвале кабинета есть своя навигация "Контакты поддержки" (план U2, шаг U2-6д).
  for (const [locale, help, profile, menu, nav] of [
    ['ru', 'Справка', 'Профиль', 'Меню пользователя', 'Основное меню'],
    ['uz', 'Yordam', 'Profil', 'Foydalanuvçi menyusi', 'Asosiy menyu'],
    ['en', 'Help', 'Profile', 'User menu', 'Main menu'],
  ] as const) {
    await page.goto(`/${locale}`);
    await expect(page.getByRole('navigation', { name: nav }).first().getByRole('link', { name: help, exact: true }), locale).toHaveAttribute('href', `/${locale}/help`);
    await page.locator(`button[title="${menu}"]`).click();
    await expect(page.getByRole('menuitem', { name: profile, exact: true }), locale).toHaveAttribute('href', `/${locale}/settings`);
    await page.keyboard.press('Escape');
  }
});
