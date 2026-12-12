import { expect, type Page, test } from '@playwright/test';
import { dbRows, settleTicket } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { ensureTelegramAccount, MOCK_TELEGRAM, postTelegramUpdate, uniqueTelegramId } from './helpers/telegram';
import { confirmReply } from './helpers/ticket-page';

// Веха C2, сценарий SC2 (ТЗ 19.12, 19.19): бот в группе проекта, сотрудник поддержки привязывает группу к организации
// на экране "Каналы", менеджер отвечает на сообщение клиента командой /ticket, бот отвечает номером в цепочке,
// ответ сотрудника из рабочего места приходит в группу. Telegram: ложный Bot API (порт 3192).

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'сценарий проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('care') });

const main = (page: Page) => page.getByRole('main');
let serial = 0;
const updateId = () => Number(`9${String(Date.now()).slice(-8)}${(serial++ % 100).toString().padStart(2, '0')}`);

type Sent = { chat_id: string; text: string };
const sentTo = async (chat: number) => ((await (await fetch(`${MOCK_TELEGRAM}/__sent`)).json()) as Sent[]).filter((m) => m.chat_id === String(chat));

test('SC2: привязка группы, /ticket в ответ на сообщение клиента, номер в цепочке, ответ сотрудника в группу', async ({ page }) => {
  test.setTimeout(180_000);
  const accountId = await ensureTelegramAccount();
  const chat = -Number(`100${String(Date.now()).slice(-9)}`);
  const title = `Проект ${String(Date.now()).slice(-6)} + Smartup`;
  const chatObj = { id: chat, type: 'supergroup', title };
  const bot = { id: 1, is_bot: true, first_name: 'Smartup Hub' };
  const client = { id: uniqueTelegramId(), is_bot: false, first_name: 'Дилшод' };
  const manager = { id: uniqueTelegramId(), is_bot: false, first_name: 'Менеджер' };

  // Сотрудник поддержки с привязанным Telegram (менеджер Smartup в группе).
  const [care] = await dbRows<{ id: string }>(`select s.user_id as id from hdu_staff s where s.role = 'care' and s.state = 'active' order by s.created_on limit 1`);
  await dbRows(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on) values ($1, 'telegram', $2, 'Менеджер', 'linked', now())
     on conflict (user_id, kind) do update set external_id = excluded.external_id, verified = 'linked'`,
    [care!.id, String(manager.id)],
  );
  const [org] = await dbRows<{ org_id: string; name: string }>(`select org_id, name from hdu_organizations where state = 'active' and length(name) >= 3 order by created_on limit 1`);

  // 1. Бота добавили в группу: группа появляется на экране "Каналы" не привязанной.
  await postTelegramUpdate({ update_id: updateId(), my_chat_member: { chat: chatObj, from: manager, date: Math.floor(Date.now() / 1000), new_chat_member: { status: 'member', user: bot } } });
  let threadId = '';
  await expect
    .poll(async () => {
      threadId = (await dbRows<{ thread_id: string }>(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [accountId, String(chat)]))[0]?.thread_id ?? '';
      return threadId;
    }, { timeout: 20_000 })
    .not.toBe('');

  // 2. Сотрудник поддержки привязывает группу к организации.
  await page.goto(`/ru/agent/settings/channels?group=${threadId}&gq=${encodeURIComponent(org!.name.slice(0, 20))}#groups`);
  const picker = main(page).locator('[data-group-picker]');
  await picker.getByRole('button', { name: `Привязать группу к организации ${org!.name}` }).first().click();
  await expect(page).toHaveURL(/done=groupLinked/);
  await expect(main(page).locator(`tr[data-group="${threadId}"]`)).toContainText(org!.name);
  await expect.poll(async () => (await sentTo(chat)).some((m) => m.text.includes(org!.name)), { timeout: 20_000 }).toBe(true);

  // 3. Клиент пишет, менеджер отвечает на его сообщение командой /ticket.
  const problem = `После обновления касса не печатает чеки ${Date.now()}`;
  const original = { message_id: updateId(), from: client, chat: chatObj, date: Math.floor(Date.now() / 1000), text: problem };
  await postTelegramUpdate({
    update_id: updateId(),
    message: { message_id: updateId(), from: manager, chat: chatObj, date: Math.floor(Date.now() / 1000), text: '/ticket@smartup_hub_dev_bot', reply_to_message: { message_id: original.message_id, from: client, text: problem } },
  });
  let number = 0;
  await expect
    .poll(async () => {
      const rows = await dbRows<{ number: number }>(`select t.number::int as number from hdh_ticket_links l join hdt_tickets t on t.ticket_id = l.ticket_id where l.thread_id = $1`, [threadId]);
      number = rows[0]?.number ?? 0;
      return number;
    }, { timeout: 20_000 })
    .toBeGreaterThan(0);
  await expect.poll(async () => (await sentTo(chat)).some((m) => m.text.includes(`SUP-${number}`)), { timeout: 20_000 }).toBe(true);

  // 4. Сотрудник отвечает из рабочего места в канал группы.
  await settleTicket(number);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page)).toContainText(problem);
  const form = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(form).toHaveAttribute('data-ready', '');
  // Канал по умолчанию: группа, откуда пришло сообщение клиента, подписана её названием.
  await expect(form.getByLabel('Канал', { exact: true }).locator('option:checked')).toContainText(`Telegram, группа «${title}»`);
  const reply = `Проверьте версию драйвера принтера ${Date.now()}`;
  await form.getByLabel('Текст ответа', { exact: true }).fill(reply);
  await form.getByRole('button', { name: 'Отправить', exact: true }).click();
  await confirmReply(page);
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Ответ отправлен' })).toBeVisible();
  await expect.poll(async () => (await sentTo(chat)).some((m) => m.text.startsWith(reply)), { timeout: 20_000 }).toBe(true);
});
