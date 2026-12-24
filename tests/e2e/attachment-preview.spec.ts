import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';

// Просмотр картинки на месте в кабинете (план GAP1, CR-8; решение 0525): миниатюра открывает окно поверх страницы,
// в окне картинка целиком и "Скачать"; Esc закрывает и возвращает фокус на миниатюру. PDF открывается на новой вкладке.

test('кабинет: миниатюра открывает окно просмотра, Esc закрывает, ссылка скачивания на месте', async ({ page }, info) => {
  test.skip(!['desktop', 'phone'].includes(info.project.name));
  await withOwnAddress(page);
  const sub = uniqueSub();
  await signInAsCustom(page, { sub, name: 'Просмотр Картинок', company_id: '501', company_name: 'ACME Trade' });
  const [user] = await dbRows<{ user_id: string }>(`select "userId" as user_id from auth.account where "accountId" = $1`, [sub]);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string; number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     select m.org_id, m.user_id, 'question', 'minor', 'p3', 'private', 'Просмотр картинки', 'Снимок экрана ниже', 'ru', 'portal', 'in_progress'
       from hdu_memberships m where m.user_id = $1 and m.state = 'active' limit 1 returning ticket_id, org_id, number`,
    [user!.user_id],
  );
  const [file] = await dbRows<{ attachment_id: string }>(
    `insert into hdt_attachments (org_id, ticket_id, uploader_id, storage_key, file_name, mime, size, scan_status)
     values ($1::uuid, $2, $3, 'files/' || $1::text || '/' || gen_random_uuid()::text, 'накладная.png', 'image/png', 10, 'clean') returning attachment_id`,
    [ticket!.org_id, ticket!.ticket_id, user!.user_id],
  );
  const [pdf] = await dbRows<{ attachment_id: string }>(
    `insert into hdt_attachments (org_id, ticket_id, uploader_id, storage_key, file_name, mime, size, scan_status)
     values ($1::uuid, $2, $3, 'files/' || $1::text || '/' || gen_random_uuid()::text, 'акт.pdf', 'application/pdf', 10, 'clean') returning attachment_id`,
    [ticket!.org_id, ticket!.ticket_id, user!.user_id],
  );
  await page.goto(`/ru/tickets/SUP-${ticket!.number}`);
  // PDF: ссылка скачивания и "Открыть PDF" на новой вкладке во встроенном просмотрщике браузера (выбор владельца 14.12).
  await expect(page.getByRole('link', { name: 'акт.pdf', exact: true })).toHaveAttribute('href', `/api/attachments/${pdf!.attachment_id}`);
  const openPdf = page.getByRole('link', { name: 'Открыть PDF' });
  await expect(openPdf).toHaveAttribute('href', `/api/attachments/${pdf!.attachment_id}?inline=1`);
  await expect(openPdf).toHaveAttribute('target', '_blank');
  const thumb = page.locator(`[data-image-preview="${file!.attachment_id}"]`);
  await expect(thumb).toHaveAttribute('href', `/api/attachments/${file!.attachment_id}`);
  await page.getByRole('link', { name: 'Файлы (2)' }).click();
  await expect(page.locator('#ticket-files')).toBeFocused();
  await page.getByRole('link', { name: 'К файлу накладная.png' }).click();
  await expect(page.locator(`#file-${file!.attachment_id}`)).toBeFocused();
  await thumb.click();
  const viewer = page.getByRole('dialog', { name: 'накладная.png' });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole('img', { name: 'накладная.png' })).toHaveAttribute('src', `/api/attachments/${file!.attachment_id}?inline=1`);
  await expect(viewer.getByRole('link', { name: 'Скачать' })).toHaveAttribute('href', `/api/attachments/${file!.attachment_id}`);
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(thumb).toBeFocused();
  await viewer.page().getByRole('link', { name: /накладная\.png/ }).first().press('Enter');
  await expect(page.getByRole('dialog', { name: 'накладная.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть просмотр' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
