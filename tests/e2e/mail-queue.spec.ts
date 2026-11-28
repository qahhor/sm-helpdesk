import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Очередь писем (FR-ADM-08; план W9, задачи 1 и 1b): администратор открывает её с "Уведомлений и почты", видит отказ
// с причиной, входящее на проверке со ссылкой на обращение и отправляет недоставленное письмо снова. Другим сотрудникам
// и клиенту страница не найдена. Строки ставятся прямо в базу: отправку и разбор проверяют свои тесты.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Повтор отправки требует свежего входа: тест входит сам.
test.use({ storageState: { cookies: [], origins: [] } });

const SHOTS = process.env.MAIL_QUEUE_SHOTS;
const main = (page: Page) => page.getByRole('main');
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const ticketIdOf = async (number: number) => (await dbRows<{ ticket_id: string }>(`select ticket_id from hdt_tickets where number = $1`, [number]))[0]!.ticket_id;

/** Строка очереди для дежурных: адрес получателя уникален и виден в таблице. */
async function oncallRow(input: { ticketId: string; status: string; lastError: string; sentOn?: boolean }): Promise<{ id: string; address: string }> {
  const address = `duty-${randomUUID().slice(0, 8)}@queue-e2e.test`;
  const [row] = await dbRows<{ outbox_id: string }>(
    `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient, template, payload, status, attempts, last_error, sent_on)
     values ($1, 'email', 'oncall', $2, 'ticket_reply', '{"template":"ticket_reply","body":"Текст переписки, его не видно"}', $3, 6, $4,
             case when $5 then now() end) returning outbox_id`,
    [input.ticketId, address, input.status, input.lastError, input.sentOn ?? false],
  );
  return { id: row!.outbox_id, address };
}

test('admin opens mail queue from mail settings and sees a bounced letter with its reason', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Письмо об ответе не дошло');
  const bounced = await oncallRow({ ticketId: await ticketIdOf(number), status: 'failed', lastError: 'bounced: Mailbox <b>does not</b> exist', sentOn: true });
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/mail');
  await main(page).getByRole('link', { name: 'Очередь писем' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/mail\/queue$/);
  await main(page).getByRole('link', { name: /^Ошибки доставки/ }).click();
  const row = main(page).getByRole('row').filter({ hasText: bounced.address });
  await expect(row).toContainText('Не доставлено');
  // Причина переведена по коду, остальное как текст: разметка из события не исполняется.
  await expect(row).toContainText('Отказ сервера получателя: Mailbox <b>does not</b> exist');
  await expect(row.getByRole('link', { name: `SUP-${number}` })).toHaveAttribute('href', `/ru/agent/tickets/${number}`);
  // Письмо принято сервисом и отклонено: отправить снова нельзя (решение 0186).
  await expect(row.getByRole('checkbox')).toHaveCount(0);
  // Данные письма в разметку не попадают.
  expect(await page.content()).not.toContain('Текст переписки, его не видно');
  expect(await seriousAxe(page)).toEqual([]);

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await expect(main(page).getByRole('row').filter({ hasText: bounced.address })).toBeVisible();
    expect(await fits(page), `ширина ${width}`).toBe(true);
    expect(await seriousAxe(page), `ширина ${width}`).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/mail-queue-${width}.png`, fullPage: true });
  }
});

test('inbound on review links to its ticket', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Ответ письмом попал на проверку');
  const subject = `Re: [SUP-${number}] <img src=x onerror="document.title='xss'"> ${randomUUID().slice(0, 8)}`;
  await dbRows(
    `insert into hdn_email_inbound (ticket_id, provider_id, from_address, subject, headers, raw_ref, received_on, processed_on, classification)
     values ($1, $2, 'sender@queue-e2e.test', $3, '[["X-Secret","заголовок письма"]]', 'raw/queue-e2e', now(), now(), 'review')`,
    [await ticketIdOf(number), `queue-e2e-${randomUUID()}`, subject],
  );
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/mail/queue?tab=inbound');
  const row = main(page).getByRole('row').filter({ hasText: subject });
  await expect(row).toContainText('На проверке');
  await expect(row).toContainText('sender@queue-e2e.test');
  expect(await page.title()).not.toBe('xss');
  expect(await page.content()).not.toContain('заголовок письма');
  expect(await page.content()).not.toContain('raw/queue-e2e');
  expect(await seriousAxe(page)).toEqual([]);
  await row.getByRole('link', { name: `SUP-${number}` }).click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/${number}$`));
});

test('admin sends an undelivered letter again', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Письмо дежурным не ушло');
  const failed = await oncallRow({ ticketId: await ticketIdOf(number), status: 'failed', lastError: 'код 503' });
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/mail/queue?tab=failed');
  const row = main(page).getByRole('row').filter({ hasText: failed.address });
  await expect(row).toContainText('код 503');
  await row.getByRole('checkbox').check();
  await main(page).getByRole('button', { name: 'Отправить снова' }).click();
  await expect(main(page).getByText('Снова в очереди: 1.')).toBeVisible();
  const [state] = await dbRows<{ status: string }>(`select status from hdn_outbox where outbox_id = $1`, [failed.id]);
  // Фоновая задача могла уже взять строку в отправку.
  expect(['queued', 'sent', 'failed']).toContain(state!.status);
  expect(await dbRows(`select 1 from hdc_audit_log where action = 'outbox.retried' and object_id = $1`, [failed.id])).toHaveLength(1);
});

test('agent_l1 gets not found', async ({ browser }) => {
  for (const state of [storageStateOf('l1'), storageStateOf('care'), CLIENT_STATE]) {
    const context = await browser.newContext({ storageState: state });
    const page = await context.newPage();
    expect((await page.goto('/ru/agent/settings/mail/queue'))?.status(), state).toBe(404);
    await context.close();
  }
  // Посетитель без входа уходит на вход сотрудника, страницу не видит.
  const guest = await browser.newContext();
  const page = await guest.newPage();
  await page.goto('/ru/agent/settings/mail/queue');
  await expect(page).toHaveURL(/\/ru\/staff\/login/);
  await guest.close();
});
