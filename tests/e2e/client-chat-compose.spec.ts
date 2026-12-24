import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';

test.use({ storageState: CLIENT_STATE });

test('первое сообщение чата: файл, удаление, сбой и повтор с прежним ключом', async ({ page }) => {
  const fileId = '13b1319b-8679-4163-8c29-d541c47af6c8';
  const attempts: { body: string; clientKey: string; attachmentIds: string[] }[] = [];
  const file = { name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.from('Smartup') };
  await page.route('**/api/uploads/presign', (route) => route.fulfill({ json: { attachmentId: fileId, url: '/chat-test-upload', headers: {} } }));
  await page.route('**/chat-test-upload', (route) => route.fulfill({ status: 200 }));
  await page.route('**/api/uploads/complete', (route) => route.fulfill({ json: { status: 'pending' } }));
  await page.route('**/api/chat/messages', (route) => {
    attempts.push(route.request().postDataJSON());
    return route.fulfill({ status: attempts.length === 1 ? 503 : 409, json: { code: 'file_unavailable' } });
  });
  await page.goto('/ru/chat');
  const input = page.locator('#chat-first');
  await input.fill('Где отчёт?');
  const picker = page.locator('main input[type="file"]');
  await picker.setInputFiles(file);
  await expect(page.locator('[data-upload="ready"]')).toContainText(file.name);
  await page.getByRole('button', { name: 'Убрать файл report.txt' }).click();
  await expect(page.locator('[data-upload]')).toHaveCount(0);
  await picker.setInputFiles(file);
  await expect(page.locator('[data-upload="ready"]')).toBeVisible();
  await input.press('Control+Enter');
  await expect(page.locator('[data-unsent]')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('main [role="alert"]')).toBeVisible();
  await expect(input).toHaveValue('Где отчёт?');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toMatchObject({ body: 'Где отчёт?', attachmentIds: [fileId], clientKey: expect.any(String) });
  expect(attempts[1]).toEqual(attempts[0]);
  await page.getByRole('button', { name: 'Убрать файл report.txt' }).click();
  await expect(page.locator('main [role="alert"]')).toHaveCount(0);
  await expect(input).toHaveValue('Где отчёт?');
});

test('чат: при ошибке файла текст остаётся и файл можно убрать перед отправкой', async ({ page }) => {
  await page.route('**/api/uploads/presign', (route) => route.fulfill({ status: 400, json: { code: 'file_not_allowed' } }));
  await page.goto('/ru/chat');
  const input = page.locator('#chat-first');
  const send = page.getByRole('button', { name: 'Отправить', exact: true });
  await expect(send).toBeDisabled();
  await input.fill('Проверка');
  await page.locator('main input[type="file"]').setInputFiles({ name: 'wrong.html', mimeType: 'text/html', buffer: Buffer.from('test') });
  await expect(page.locator('[data-upload="failed"]')).toBeVisible();
  await expect(send).toBeDisabled();
  await page.getByRole('button', { name: 'Убрать файл wrong.html' }).click();
  await expect(send).toBeEnabled();
  await expect(input).toHaveValue('Проверка');
});
