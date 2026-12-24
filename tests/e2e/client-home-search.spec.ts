import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

test.use({ storageState: CLIENT_STATE });

test('главная: поиск по Enter, очистка с возвратом фокуса и переход к своим задачам', async ({ page }) => {
  await page.goto('/ru');
  const form = page.getByTestId('home-describe');
  const question = form.getByRole('textbox');
  await question.fill('я');
  await form.getByRole('button', { name: 'Найти' }).click();
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute('aria-invalid', 'true');
  await form.getByRole('button', { name: 'Очистить вопрос' }).click();
  await expect(question).toBeFocused();
  await expect(question).toHaveValue('');
  await expect(form.getByRole('alert')).toHaveCount(0);
  const tasks = page.getByRole('main').getByRole('link', { name: 'Ваш ход', exact: true });
  await expect(tasks).toHaveAttribute('href', '/ru/tickets?scope=mine&status=client_turn');
  await question.fill('  Заказ & склад + НДС  ');
  await question.press('Enter');
  await expect(page).toHaveURL(/\/ru\/help\/search\?q=/);
  expect(new URL(page.url()).searchParams.get('q')).toBe('Заказ & склад + НДС');
  await expect(page.getByRole('main').getByRole('combobox').first()).toHaveValue('Заказ & склад + НДС');
});

test('главная: длинный вопрос не обрезается при переходе в поддержку', async ({ page }) => {
  await page.goto('/ru');
  const form = page.getByTestId('home-describe');
  const question = form.getByRole('textbox');
  const text = 'Нет синхронизации. '.repeat(20).trim();
  await question.fill(text);
  await question.press('Shift+Enter');
  await expect(question).toHaveValue(text + '\n');
  await form.getByRole('button', { name: 'Найти' }).click();
  await expect(form.getByRole('alert')).toContainText('200');
  await expect(question).toHaveValue(text + '\n');
  await form.getByRole('button', { name: 'Сообщить о проблеме' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/new\?q=.+&s=[0-9a-f-]{36}$/);
  expect(new URL(page.url()).searchParams.get('q')).toBe(text);
});
