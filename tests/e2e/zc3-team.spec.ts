import { expect, test } from '@playwright/test';
import { clientTicket, noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { openSettledTicket } from './helpers/ticket-page';

test.use({ storageState: storageStateOf('l1') });
test('ZC3. Шаги и передача текста без замены набранного ответа', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const number = await clientTicket(browser, 'Нужна помощь с проведением заказа');
  await openSettledTicket(page, number, { query: '?queue=all' });
  const field = page.locator('form[data-ready] #composer-body');
  await field.fill('Проверьте состояние обмена.');
  await page.getByRole('button', { name: 'Работа команды' }).click();
  const dialog = page.getByRole('dialog', { name: /Работа команды/ });
  await dialog.getByLabel('Что нужно проверить').fill('Сверить заказ');
  await dialog.getByRole('button', { name: 'Добавить шаг' }).click();
  await dialog.getByRole('checkbox', { name: 'Сверить заказ' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Сверить заказ' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Общие черновики' }).click();
  await dialog.getByRole('button', { name: 'Взять текст из ответа' }).click();
  await dialog.getByRole('button', { name: 'Передать коллегам' }).click();
  await dialog.getByRole('button', { name: 'Вставить в пустой ответ' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc3-team.png` });
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole('button', { name: 'Вставить в пустой ответ' })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Убрать', exact: true })).toBeInViewport();
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc3-team-390.png` });
  expect(await noSideScroll(page)).toBe(true);
  await page.setViewportSize({ width: 1366, height: 840 });
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue('Проверьте состояние обмена.');
  await field.fill('');
  await page.getByRole('button', { name: 'Работа команды' }).click();
  await dialog.getByRole('button', { name: 'Общие черновики' }).click();
  await dialog.getByRole('button', { name: 'Вставить в пустой ответ' }).click();
  await expect(field).toHaveValue('Проверьте состояние обмена.');
});

test('ZC3. Из дополнительного сообщения автора можно отделить один вопрос и перейти к нему', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const number = await clientTicket(browser, 'Не могу принять заказ ' + Date.now());
  const detail = 'Ещё один вопрос. Как выгрузить журнал за неделю?';
  const [source] = await dbRows<{ message_id: string }>(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,author_id,'client',$2,false from hdt_tickets where number=$1 returning message_id`, [number, detail],
  );
  await openSettledTicket(page, number);
  await page.getByRole('button', { name: 'Работа команды' }).click();
  const dialog = page.getByRole('dialog', { name: /Работа команды/ });
  await dialog.getByRole('button', { name: 'Отделить вопрос' }).click();
  await dialog.getByLabel('Сообщение клиента').selectOption(source!.message_id);
  await expect(dialog.getByText(detail, { exact: true })).toBeVisible();
  await dialog.getByLabel('Тема нового обращения').fill('Выгрузка журнала за неделю');
  await dialog.getByRole('button', { name: 'Создать связанное обращение' }).click();
  const link = dialog.getByRole('status').getByRole('link');
  await expect(link).toHaveText(/^SUP-\d+$/);
  const target = await link.innerText();
  expect(target).not.toBe('SUP-' + number);
  await link.click();
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/tickets/' + target));
  await expect(page.getByRole('main')).toContainText(detail);
});
