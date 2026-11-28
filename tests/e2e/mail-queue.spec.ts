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
/** Строка очереди в том виде, который виден на этой ширине: строка таблицы или блок узкой карточки. */
const entry = (page: Page, text: string) => main(page).locator('[data-queue-entry]:visible').filter({ hasText: text });
/** Причина в строке: целиком в окне по ширине и не уже читаемой колонки; высота строки умеренная. */
async function reasonLayout(page: Page, text: string) {
  const row = entry(page, text);
  const reason = row.locator('[data-queue-reason]');
  const [box, rowBox] = [await reason.boundingBox(), await row.boundingBox()];
  return { left: box!.x, right: box!.x + box!.width, width: box!.width, height: rowBox!.height, viewport: page.viewportSize()!.width };
}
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
  const ticketId = await ticketIdOf(number);
  const bounced = await oncallRow({ ticketId, status: 'failed', lastError: 'bounced: Mailbox <b>does not</b> exist', sentOn: true });
  // Длинная причина (200 знаков на экране) с адресом пользователя в тексте отказа: адрес скрыт, причина читается.
  const long = await oncallRow({
    ticketId,
    status: 'failed',
    lastError: `bounced: 550 5.1.1 <ivan.petrov@client-e2e.uz>: Recipient address rejected. ${'Mailbox temporarily unavailable, please try again later. '.repeat(4)}`,
    sentOn: true,
  });
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/mail');
  await main(page).getByRole('link', { name: 'Очередь писем' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/mail\/queue$/);
  await main(page).getByRole('link', { name: /^Ошибки доставки/ }).click();
  const row = entry(page, bounced.address);
  await expect(row).toContainText('Не доставлено');
  // Причина переведена по коду, остальное как текст: разметка из события не исполняется.
  await expect(row).toContainText('Отказ сервера получателя: Mailbox <b>does not</b> exist');
  await expect(row.getByRole('link', { name: `SUP-${number}` })).toHaveAttribute('href', `/ru/agent/tickets/${number}`);
  // Письмо принято сервисом и отклонено: отправить снова нельзя (решение 0186).
  await expect(row.getByRole('checkbox')).toHaveCount(0);
  // Данные письма в разметку не попадают.
  expect(await page.content()).not.toContain('Текст переписки, его не видно');
  expect(await seriousAxe(page)).toEqual([]);

  await expect(entry(page, long.address)).toContainText('Отказ сервера получателя: 550 5.1.1 <***>: Recipient address rejected.');
  expect(await page.content()).not.toContain('ivan.petrov@client-e2e.uz');

  // Причина видна без прокрутки таблицы вбок: на узкой карточке строка выводится блоком, в таблице у причины своя
  // ширина. Прежняя проверка смотрела только ширину документа и пропускала столбец шириной в слово (проверка W9, F1).
  for (const width of [360, 600, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await expect(entry(page, bounced.address)).toBeVisible();
    expect(await fits(page), `ширина ${width}`).toBe(true);
    const layout = await reasonLayout(page, long.address);
    expect(layout.left, `ширина ${width}`).toBeGreaterThanOrEqual(0);
    expect(layout.right, `ширина ${width}`).toBeLessThanOrEqual(layout.viewport);
    expect(layout.width, `ширина ${width}`).toBeGreaterThanOrEqual(240);
    expect(layout.height, `ширина ${width}`).toBeLessThanOrEqual(400);
    // Вкладки переносятся, а не обрезаются у края.
    for (const tab of await main(page).getByRole('navigation', { name: 'Вкладки очереди' }).getByRole('link').all()) {
      const box = (await tab.boundingBox())!;
      expect(box.x + box.width, `вкладка, ширина ${width}`).toBeLessThanOrEqual(layout.viewport);
    }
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
  const row = entry(page, subject);
  await expect(row).toContainText('На проверке');
  await expect(row).toContainText('sender@queue-e2e.test');
  // Разметка темы выводится текстом: элемента img из темы в странице нет.
  await expect(main(page).locator('img[src="x"]')).toHaveCount(0);
  expect(await page.title()).not.toBe('xss');
  expect(await page.content()).not.toContain('заголовок письма');
  expect(await page.content()).not.toContain('raw/queue-e2e');
  expect(await seriousAxe(page)).toEqual([]);
  await row.getByRole('link', { name: `SUP-${number}` }).click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/${number}$`));
});

// Повтор с подтверждением (проверка W9, F2 и F4): двойное нажатие уходит одним запросом, устаревшая вкладка получает
// нейтральный итог, а не "Снова в очереди: 0". Состояние строки после повтора не проверяется: фоновый процесс мог уже
// взять её в отправку, и итог зависит от настроек дежурных этой базы. Повтор подтверждают запись журнала и сообщение.
test('admin sends an undelivered letter again', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Письмо дежурным не ушло');
  const failed = await oncallRow({ ticketId: await ticketIdOf(number), status: 'failed', lastError: 'код 503' });
  await signInStaff(page, staffAccount('admin'));
  // Вторая вкладка той же сессии открыта до повтора: на ней письмо ещё недоставленное.
  const stale = await page.context().newPage();
  await stale.goto('/ru/agent/settings/mail/queue?tab=failed');
  await page.goto('/ru/agent/settings/mail/queue?tab=failed');
  const row = entry(page, failed.address);
  await expect(row).toContainText('Сервис ответил кодом 503');
  // Подпись флажка различает письма одной минуты: шаблон и получатель.
  await row.getByRole('checkbox', { name: `ticket_reply для ${failed.address}`, exact: false }).check();
  await main(page).getByRole('button', { name: 'Отправить снова' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Отправить снова 1 письмо?');
  await dialog.getByRole('button', { name: 'Да, отправить' }).dblclick();
  await expect(main(page).getByText('Снова в очереди: 1.')).toBeVisible();
  await expect(main(page).locator('[data-focus-notice]')).toBeFocused();
  const audit = () => dbRows(`select 1 from hdc_audit_log where action = 'outbox.retried' and object_id = $1`, [failed.id]);
  expect(await audit()).toHaveLength(1);
  const [state] = await dbRows<{ status: string }>(`select status from hdn_outbox where outbox_id = $1`, [failed.id]);
  expect(['queued', 'sent', 'delivered', 'failed', 'skipped']).toContain(state!.status);

  const staleRow = entry(stale, failed.address);
  await staleRow.getByRole('checkbox').check();
  await main(stale).getByRole('button', { name: 'Отправить снова' }).click();
  await stale.getByRole('dialog').getByRole('button', { name: 'Да, отправить' }).click();
  await expect(main(stale).getByText('Ничего не отправлено снова: письма уже в очереди или отправлены.')).toBeVisible();
  await expect(main(stale).getByText(/Снова в очереди/)).toHaveCount(0);
  expect(await audit()).toHaveLength(1);
  await stale.close();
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
