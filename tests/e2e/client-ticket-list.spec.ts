import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

// Сценарии чтения не сбрасывают лимиты отправки клиента.
test.use({ storageState: CLIENT_STATE });

test('палитра и размер меню сохраняются после перезагрузки списка', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/ru/tickets');
  const root = page.locator('html');
  const open = page.getByRole('button', { name: 'Тема', exact: true });
  const option = (name: string) => page.getByRole('menuitemradio', { name, exact: true });
  await open.click();
  await option('Светлая').click();
  await open.click();
  await option('Для чтения').click();
  await option('117%').click();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(root).toHaveAttribute('data-light-palette', 'reading');
  await expect(root).toHaveAttribute('data-ui-size', '2');
  await expect(page.locator('#filter-q')).toBeVisible();
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await open.click();
  await expect(option('Для чтения')).toHaveAttribute('aria-checked', 'true');
  await expect(option('117%')).toHaveAttribute('aria-checked', 'true');
});

test('Ваш ход сохраняет поиск и тип, переключение на свои обращения сбрасывает только курсор', async ({ page }) => {
  await page.goto('/ru/tickets?type=question&q=SUP-999999999&cursor=broken');
  const turn = page.getByRole('link', { name: 'Ваш ход', exact: true });
  await turn.click();
  await expect(turn).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#filter-status')).toHaveValue('client_turn');
  await expect(page.locator('#filter-type')).toHaveValue('question');
  await expect(page.locator('#filter-q')).toHaveValue('SUP-999999999');
  expect(new URL(page.url()).searchParams.has('cursor')).toBe(false);
  await page.getByRole('navigation', { name: 'Чьи обращения' }).getByRole('link', { name: 'Мои' }).click();
  await expect(page).toHaveURL(/scope=mine/);
  await expect(turn).toHaveAttribute('aria-current', 'true');
  await turn.click();
  await expect(page.locator('#filter-status')).toHaveValue('');
  expect(new URL(page.url()).searchParams.get('scope')).toBe('mine');
  await page.getByRole('link', { name: 'Сбросить фильтры' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets$/);
});

// Проверка интерфейса, второй проход (F12): "Фильтры" на телефоне объявлялись флажком без состояния раскрытия, а на
// ширине от 600 px поиск стоял в разметке первым и на экране последним: порядок Tab не совпадал с видимым.
test('фильтры списка: на телефоне переключатель объявляет раскрытие, на широком экране порядок полей как в разметке', async ({ page }, info) => {
  // С поисковым запросом форма фильтров видна и без обращений, а остальные фильтры свёрнуты.
  await page.goto('/ru/tickets?q=zzzz');
  const toggle = page.locator('#filters-open');
  if (info.project.name === 'phone') {
    await expect(toggle).toHaveAttribute('aria-controls', 'ticket-filters-more');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#ticket-filters-more')).toBeHidden();
    await page.getByText('Фильтры', { exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#ticket-filters-more #filter-status')).toBeVisible();
    await page.getByText('Фильтры', { exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    return;
  }
  // Список под границей загрузки (решение 0306): содержимое сменяет заготовку чуть позже события load.
  await expect(page.locator('#filter-q')).toBeVisible();
  const searchBox = (await page.locator('#filter-q').boundingBox())!;
  // "Чьи обращения" с шага U2-5з переключатель над формой (план U2): следом за поиском идёт статус.
  const statusBox = (await page.locator('#filter-status').boundingBox())!;
  expect(searchBox.x).toBeLessThan(statusBox.x);
});
