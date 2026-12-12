import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Веха C5, сценарий SC5 со стороны сотрудника (ТЗ 19.12, 19.14; CH-32; решение 0270): в поле ответа у диалога
// WhatsApp виден остаток суточного окна, после закрытия окна - "окно закрыто: шаблон и письмо". Сама отправка, шаблон
// "есть ответ", письмо и доставка ждущего ответа проверены интеграционным тестом whatsapp-channel.test.ts на заглушке
// Cloud API; номер подключается записью в базе, токены Meta браузерному тесту не нужны. Личный диалог предлагается для
// ответа, только пока номер WhatsApp привязан к автору обращения (проверка 07.12.2026): у теста свой клиент, чтобы
// привязка не меняла каналы ответа в обращениях общего клиента других тестов.

test('SC5: поле ответа показывает остаток окна WhatsApp и закрытое окно', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'поле ответа одно на всех ширинах');
  test.setTimeout(120_000);
  const stamp = Date.now();
  // Обращение своего клиента в своей организации из портала.
  const clientContext = await browser.newContext();
  const client = await clientContext.newPage();
  const company = String(9_000_000 + Math.floor(Math.random() * 1_000_000));
  await signInAsCustom(client, { sub: uniqueSub(), name: `Клиент окна WhatsApp ${stamp}`, company_id: company, company_name: `Окно WhatsApp ${company}` });
  await client.goto('/ru/tickets/new');
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Что случилось?').fill(`Отчёт не формируется ${stamp}`);
  await chooseImpact(client, 'Серьёзно мешает');
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:%'`);
  await client.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(client).toHaveURL(/\/ru\/tickets\/SUP-\d+/, { timeout: 20_000 });
  const number = Number(/SUP-(\d+)/.exec(client.url())?.[1]);
  await clientContext.close();

  // Номер WhatsApp и диалог клиента, привязанный к обращению; последнее сообщение клиента 30 часов назад.
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary) values ('whatsapp_number', 'WhatsApp поддержки', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'WHATSAPP_ACCESS_TOKEN', '{"phoneNumberId":"100200300400","wabaId":"900800700","displayPhone":"998712000000"}', true)
     on conflict do nothing`,
  );
  const waId = `9989${String(stamp).slice(-8)}`;
  const [thread] = await dbRows<{ thread_id: string }>(
    `insert into hdh_threads (account_id, kind, external_id, user_id, last_inbound_on)
       select a.account_id, 'private', $1, t.author_id, now() - interval '30 hours' from hdh_accounts a, hdt_tickets t where a.kind = 'whatsapp_number' and t.number = $2
     returning thread_id`,
    [waId, number],
  );
  await dbRows(`insert into hdh_ticket_links (ticket_id, thread_id) select ticket_id, $1 from hdt_tickets where number = $2`, [thread!.thread_id, number]);
  // Номер WhatsApp привязан к автору, как после привязки кодом.
  await dbRows(
    `insert into hdu_contact_identities (user_id, kind, external_id, verified, verified_on, source) select author_id, 'whatsapp', $1, 'linked', now(), 'messenger' from hdt_tickets where number = $2`,
    [waId, number],
  );

  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(staff.locator('form[data-ready]').first()).toBeAttached();
  const select = staff.locator('[data-channel-select]');
  await select.selectOption({ label: 'WhatsApp: WhatsApp поддержки' });
  await expect(staff.locator('[data-window-note]')).toContainText('окно WhatsApp закрыто');

  // Клиент написал час назад: окно открыто, остаток около 23 часов.
  await dbRows(`update hdh_threads set last_inbound_on = now() - interval '1 hour' where thread_id = $1`, [thread!.thread_id]);
  await staff.reload();
  await expect(staff.locator('form[data-ready]').first()).toBeAttached();
  await staff.locator('[data-channel-select]').selectOption({ label: 'WhatsApp: WhatsApp поддержки' });
  await expect(staff.locator('[data-window-note]')).toContainText(/окно WhatsApp: осталось 2[23] ч/);
  await staffContext.close();
});
