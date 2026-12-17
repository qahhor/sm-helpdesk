import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { confirmReply } from './helpers/ticket-page';

// Помощник агента, веха CMP1-1 (решение 0350, поправка 14.3 ТЗ). Часть Б: сводка переписки по кнопке у открытого
// обращения с 6 и более публичными сообщениями; сводку пишет модель (здесь заглушка), сотрудник видит её с пометкой
// "AI, не проверено". Часть В: перевод ответа на язык клиента; без отметки "Проверил перевод" ответ не уходит,
// клиент получает перевод с пометкой, текст сотрудника до перевода виден только сотрудникам.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

async function longTicket(publicMessages: number, locale = 'ru'): Promise<number> {
  await dbRows(`update hdu_organizations set is_ai_enabled = true, ai_consent_on = current_date, ai_consent_ref = 'Тестовое согласие ' || clock_timestamp()::text where name = 'ACME Trade' and not is_ai_enabled`);
  const [client] = await dbRows<{ user_id: string; org_id: string }>(
    `select m.user_id, m.org_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' and m.state = 'active' limit 1`,
  );
  const [staff] = await dbRows<{ id: string }>(`select s.user_id as id from hdu_staff s where s.role = 'agent_l1' and s.state = 'active' order by s.created_on limit 1`);
  if (!client || !staff) throw new Error('нет клиента ACME Trade или сотрудника первой линии');
  const [ticket] = await dbRows<{ ticket_id: string; number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     values ($1, $2, 'bug', 'minor', 'p3', 'org', 'Остаток не сходится (CMP1)', 'Накладная не проводится', $3, 'portal', 'in_progress') returning ticket_id, number`,
    [client.org_id, client.user_id, locale],
  );
  for (let i = 0; i < publicMessages; i += 1)
    await dbRows(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body) values ($1, $2, $3, $4, $5)`, [
      client.org_id,
      ticket!.ticket_id,
      i % 2 ? staff.id : client.user_id,
      i % 2 ? 'staff' : 'client',
      `Сообщение ${i + 1}`,
    ]);
  return Number(ticket!.number);
}

test('сводка переписки: кнопка, "готовится", затем сводка с пометкой AI; у короткой переписки блока нет', async ({ page }) => {
  test.setTimeout(90_000);
  const short = await longTicket(5);
  await page.goto(`/ru/agent/tickets/SUP-${short}`);
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByTestId('chat-summary')).toHaveCount(0);

  const number = await longTicket(6);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const block = page.getByTestId('chat-summary');
  await block.getByRole('button', { name: 'Составить сводку' }).click();
  await expect(page.getByText('Сводка готовится, появится здесь сама.', { exact: false }).first()).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.reload();
        return page.getByTestId('chat-summary').locator('[data-summary-ready]').count();
      },
      { timeout: 45_000, intervals: [1000, 2000, 3000] },
    )
    .toBe(1);
  await expect(block.getByText('AI, не проверено')).toBeVisible();
  await expect(block.getByText('Клиент просит провести накладную.')).toBeVisible();
  expect((await new AxeBuilder({ page }).include('[data-testid="chat-summary"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});

test('перевод ответа: перевод рядом с оригиналом, без отметки "Проверил" не уходит, клиент получает перевод с пометкой', async ({ page }) => {
  test.setTimeout(90_000);
  const number = await longTicket(1, 'uz');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const composer = page.getByRole('main').getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await composer.getByLabel('Текст ответа').fill('Перезапустите кассу и попробуйте снова.');
  await composer.getByRole('button', { name: 'Перевести на узбекский' }).click();
  const translated = composer.getByLabel('Перевод для клиента');
  await expect(translated).toHaveValue(/Перезапустите кассу/);
  const send = composer.getByRole('button', { name: 'Отправить', exact: true });
  await expect(send).toBeDisabled();
  await translated.fill('Kassani qayta işga tuşiring.');
  await composer.getByLabel('Проверил перевод').check();
  await expect(send).toBeEnabled();
  expect((await new AxeBuilder({ page }).include('[data-reply-translation]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await send.click();
  // Ответ клиенту уходит через подтверждение (план U2, шаг U2-4б; решение 0384).
  await confirmReply(page);
  await expect(page.locator('[data-original]')).toHaveCount(1, { timeout: 15_000 });
  const [message] = await dbRows<{ body: string; original: string }>(
    `select m.body, o.body as original from hdt_ticket_messages m join hdt_tickets t on t.ticket_id = m.ticket_id join hdt_message_originals o on o.message_id = m.message_id where t.number = $1`,
    [number],
  );
  expect(message).toEqual({ body: 'Kassani qayta işga tuşiring.\n\nAvtomatik tarjima qilingan, tarjimani qõllab-quvvatlaş xodimi tekşirgan.', original: 'Перезапустите кассу и попробуйте снова.' });
  await page.locator('[data-original] summary').click();
  await expect(page.locator('[data-original]')).toContainText('Перезапустите кассу и попробуйте снова.');
});
