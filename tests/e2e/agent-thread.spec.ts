import { expect, test } from '@playwright/test';
import { clientTicket, main, noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';
import { CLIENT_STATE } from './helpers/client';
import { confirmReply, NOTICE_TIMEOUT, openSettledTicket } from './helpers/ticket-page';

test.use({ storageState: storageStateOf('l1') });

test('лента сотрудника различает адресатов, редактор и варианты отправки доступны с клавиатуры', async ({ page, browser, context, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'warning' && message.text() === 'Service Worker registration blocked by Playwright') return;
    if (['warning', 'error'].includes(message.type())) errors.push(message.text());
  });
  const first = await clientTicket(browser, 'Не проходит отгрузка со склада. После подтверждения накладная остаётся в черновиках. Что проверить?');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSettledTicket(page, first, { query: '?queue=all&view=dialogs' });
  await expect(page).toHaveTitle(new RegExp('SUP-' + first));
  const thread = main(page).locator('[data-timeline]');
  const composer = main(page).locator('form[data-mode][data-ready]');
  const field = composer.locator('#composer-body');
  const send = composer.getByRole('button', { name: 'Отправить', exact: true });
  const options = composer.getByLabel('Варианты отправки');
  await expect(thread.locator('[data-side="client"]').first()).toContainText('Не проходит отгрузка');
  await expect(thread.locator('time[datetime]').first()).toBeVisible();
  await expect(send).toBeInViewport({ ratio: 1 });
  expect((await composer.boundingBox())!.height).toBeLessThan(200);
  await options.press('Enter');
  const next = composer.getByRole('button', { name: 'Отправить и к следующему' });
  await expect(next).toBeVisible();
  await next.press('Escape');
  await expect(next).toBeHidden();
  await expect(options).toBeFocused();
  await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await expect(options).toHaveCount(0);
  const note = 'Проверить права на проведение документов по основному складу.';
  await field.fill(note);
  await composer.getByRole('radio', { name: 'Ответ клиенту' }).click();
  const review = page.locator('[data-note-review]');
  await expect(review).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(composer).toHaveAttribute('data-mode', 'note');
  await expect(field).toHaveValue(note);
  await expect(field).toBeFocused();
  await composer.locator('[data-composer-size]').click();
  await field.press('Escape');
  await expect(field).not.toHaveAttribute('data-tall');
  await expect(field).toHaveValue(note);
  await composer.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(thread.locator('[data-internal]').last()).toContainText(note, { timeout: NOTICE_TIMEOUT });
  await composer.getByRole('radio', { name: 'Ответ клиенту' }).check();
  const response = 'Подскажите, пожалуйста, номер накладной и какой склад выбран в документе.';
  await field.fill(response);
  await send.click();
  await expect(page.locator('[data-reply-preview]')).toHaveText(response);
  await confirmReply(page);
  await expect(thread.locator('[data-side="staff"]').last()).toContainText(response, { timeout: NOTICE_TIMEOUT });
  await expect(field).toHaveValue('');
  await page.locator('[data-history-filter="note"]').click();
  await expect(thread.locator('article')).toHaveCount(1);
  await expect(thread).toContainText(note);
  await page.locator('[data-history-filter="dialog"]').click();
  await expect(thread).not.toContainText(note);
  await expect(thread).toContainText(response);
  await page.locator('[data-history-filter="all"]').click();
  const portal = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await portal.newPage();
  await client.goto('/ru/tickets/SUP-' + first);
  await expect(main(client)).toContainText(response);
  await expect(main(client)).not.toContainText(note);
  await portal.close();
  const shot = async (name: string) => {
    if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: process.env.HUB_UX_SHOTS + '/' + name + '.png' });
  };
  await page.reload();
  await expect(composer).toBeVisible();
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(thread.locator('[data-side="staff"]').last()).toBeVisible();
  await expect(page.locator('nextjs-portal')).toHaveCount(0);
  await expect(main(page).locator('[data-dialog-list]')).toBeVisible();
  for (const width of [1440, 1280, 1100, 390, 360]) {
    await page.setViewportSize({ width, height: width < 390 ? 740 : 900 });
    await expect.poll(() => noSideScroll(page)).toBe(true);
    await expect(send).toBeInViewport({ ratio: 1 });
    if (width < 1024) {
      for (const menu of await main(page).locator('[data-ticket-actions] > details[data-menu]').all()) {
        await menu.locator('summary').click();
        const box = await menu.locator(':scope > div').boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        await page.keyboard.press('Escape');
      }
      await page.getByRole('link', { name: 'К последнему сообщению' }).click();
      await expect(thread.locator('[data-side="staff"]').last()).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => {
        const message = await thread.locator('[data-side="staff"]').last().boundingBox();
        const editor = await composer.boundingBox();
        return !!message && !!editor && message.y + message.height <= editor.y;
      }).toBe(true);
    }
    await shot('thread-' + width);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await options.click();
  await shot('actions');
  await options.press('Escape');
  await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await field.fill('Связаться с администратором склада после уточнения номера.');
  await expect(composer.locator('[data-draft="saved"]')).toBeVisible();
  await shot('note');
  expect(await seriousViolations(page)).toEqual([]);
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(composer).toHaveAttribute('data-mode', 'note');
  await expect(main(page).locator('[data-dialog-list]')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('dark');
  expect(await seriousViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});
