import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { e2eExtension, e2ePbxAccount } from './helpers/pbx';
import { acceptAndEnroll, createStaffInvitation, staffAccount, storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Веха C6, сценарий SC6 со стороны сотрудника (ТЗ 19.12, 19.14; CH-46, CH-47; решение 0271): у сотрудника, чей
// внутренний номер звонит, поверх рабочего места появляется карточка звонка с подсказкой "личность не подтверждена"
// и открытыми обращениями клиента; после разговора сотрудник привязывает звонок к обращению с итогом, в истории
// обращения появляется событие звонка. Сам приём событий АТС, обратная проверка и пропущенные звонки проверены
// интеграционным тестом telephony.test.ts на заглушке АТС; здесь звонок ставится записью в базе, как его записал бы
// разбор события АТС, а сигнал карточке даёт триггер базы.

test('SC6: карточка звонка у сотрудника, разбор к обращению с итогом, раздел "Звонки"', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'карточка одна на всех ширинах');
  test.setTimeout(120_000);
  const stamp = Date.now();
  // Обращение клиента из портала: у клиента открытое обращение.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto('/ru/tickets/new');
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Что случилось?').fill(`Не печатается чек ${stamp}`);
  await chooseImpact(client, 'Серьёзно мешает');
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:%'`);
  await client.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(client).toHaveURL(/\/ru\/tickets\/SUP-\d+/, { timeout: 20_000 });
  const number = Number(/SUP-(\d+)/.exec(client.url())?.[1]);
  await clientContext.close();

  const [ticket] = await dbRows<{ author_id: string; org_id: string }>(`select author_id, org_id from hdt_tickets where number = $1`, [number]);
  const [l1] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l1').email]);
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary) values ('pbx', 'АТС поддержки', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'ONLINEPBX_API_KEY', '{"domain":"smartup.onpbx.ru","allowedIps":["127.0.0.1"],"originate":false}', true)
     on conflict do nothing`,
  );
  // База браузерных тестов не пересоздаётся, а сотрудники проекта setup новые в каждом прогоне: номер 101 мог остаться
  // за сотрудником прошлого прогона (один сотрудник на номер АТС, hdh_staff_extensions_u1).
  await e2eExtension(l1!.id, '101');

  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto('/ru/agent/queues');
  await expect(staff.locator('[data-call-card]')).toHaveCount(0);
  // Звонит клиент: строка звонка на внутреннем номере сотрудника с подсказкой по номеру.
  const uuid = `e2e-${stamp}`;
  await dbRows(
    `insert into hdh_calls (account_id, external_call_id, direction, client_number, extension, staff_user_id, user_id, org_id, status, started_on)
       select account_id, $1, 'in', '+998901110217', '101', $2, $3, $4, 'ringing', now() from hdh_accounts where kind = 'pbx'`,
    [uuid, l1!.id, ticket!.author_id, ticket!.org_id],
  );
  const card = staff.locator('[data-call-card]');
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText('Входящий звонок');
  await expect(card.locator('[data-call-number]')).toHaveText('+998 90 *** ** 17');
  await expect(card.locator('[data-call-hint]')).toContainText('личность не подтверждена');
  await expect(card).toContainText(`SUP-${number}`);

  // Разговор завершён: карточка просит разобрать звонок.
  await dbRows(`update hdh_calls set status = 'ended', answered_on = now() - interval '252 seconds', ended_on = now(), duration_s = 252 where external_call_id = $1`, [uuid]);
  await expect(card).toContainText('Звонок завершён', { timeout: 20_000 });
  const choose = card.getByRole('button', { name: new RegExp('Выбрать.*SUP-' + number) });
  await choose.click();
  await expect(card.getByLabel('Номер обращения')).toHaveValue(String(number));
  await expect(choose).toHaveAttribute('aria-pressed', 'true');
  await card.getByLabel('Итог звонка').fill('Объяснил, как перезапустить печать.');
  await card.getByRole('button', { name: 'Сохранить' }).click();
  await expect(card).toHaveCount(0, { timeout: 20_000 });

  await staff.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(staff.getByText('входящий звонок, 4 мин 12 с')).toBeVisible();
  await expect(staff.getByText('Объяснил, как перезапустить печать.')).toBeVisible();

  await staff.goto('/ru/agent/calls?filter=mine');
  await expect(staff.locator('[data-calls-table]')).toContainText(`SUP-${number}`);
  await staff.getByRole('searchbox', { name: 'Поиск звонков' }).fill('SUP-' + number);
  await staff.getByRole('button', { name: 'Найти', exact: true }).click();
  await expect(staff).toHaveURL(/q=SUP-/);
  await expect(staff.locator('[data-call-row]')).toHaveCount(1);
  await expect(staff.locator('[data-call-row]')).toContainText('Итог добавлен');
  await expect(staff.locator('[data-call-row]')).not.toContainText('1110217');
  await staffContext.close();
});

test('карточка звонка: "Не клиент" спрашивает подтверждение, отмена ничего не меняет', async ({ page: staff }, info) => {
  test.skip(info.project.name !== 'desktop', 'ширина телефона проверяется внутри');
  test.setTimeout(120_000);
  // Свой сотрудник и свой номер АТС: карточка поверх экрана не должна закрывать кнопки в соседних тестах.
  const stamp = Date.now();
  const email = `e2e-not-client-${stamp}@smartup.test`;
  const token = createStaffInvitation({ email, name: 'Разбор звонков', role: 'agent_l1' });
  await acceptAndEnroll(staff, { token, email, password: `not-client-${stamp}` });
  const [user] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [email]);
  await e2ePbxAccount();
  await e2eExtension(user!.id, '288');
  const uuid = `e2e-not-client-${stamp}`;
  const outcome = async () => (await dbRows<{ outcome: string | null }>(`select outcome from hdh_calls where external_call_id = $1`, [uuid]))[0]!.outcome;

  await staff.goto('/ru/agent/queues');
  await dbRows(
    `insert into hdh_calls (account_id, external_call_id, direction, client_number, extension, staff_user_id, status, started_on, answered_on, ended_on, duration_s)
       select account_id, $1, 'in', '+998901110218', '288', $2, 'ended', now() - interval '60 seconds', now() - interval '50 seconds', now(), 50 from hdh_accounts where kind = 'pbx' and is_primary`,
    [uuid, user!.id],
  );
  const card = staff.locator('[data-call-card]');
  await expect(card).toContainText('Звонок завершён', { timeout: 20_000 });
  const open = card.getByRole('button', { name: 'Не клиент' });
  const dialog = staff.getByRole('dialog', { name: 'Не клиент' });

  // Отмена и Esc: звонок не разобран, фокус возвращается к кнопке.
  await open.click();
  await expect(dialog).toContainText('его нельзя будет привязать к обращению');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await staff.setViewportSize({ width: 375, height: 812 });
  await open.click();
  await expect(dialog.getByRole('button', { name: 'Подтвердить' })).toBeInViewport();
  await staff.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(await outcome()).toBeNull();

  await open.click();
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(card).toHaveCount(0, { timeout: 20_000 });
  expect(await outcome()).toBe('not_client');
});
