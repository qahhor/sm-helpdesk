import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Веха C7, поток Б (CH-07, CH-52; ТЗ 19.14; план C7, решения 10-13; решение 0274): карточка клиента и вкладка "Все
// каналы" глазами сотрудника. Переход из обращения по ссылке "Все каналы и звонки" и из строки участника карточки
// организации, вкладка организации, клавиатура, обе темы, ширина телефона и компьютера (проекты phone и desktop).
// Сами данные карточек, права и изоляция проверены интеграционными тестами person-card.test.ts и
// org-channels.test.ts; здесь звонок и привязки ставятся записями в базе, как их записал бы разбор событий каналов.
// У каждого запуска свой клиент в своей организации: проекты desktop, narrow и phone идут параллельно и меняли бы
// привязки общего клиента друг у друга, а звонки других тестов в его организации сдвигали бы ленту "Все каналы".

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('карточка клиента из обращения и из карточки организации, вкладка "Все каналы"', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  // Проекты стартуют одновременно и могут получить одно время: номера привязок и звонка не только от времени.
  const tail = Math.floor(Math.random() * 9_000_000);
  const telegramId = String(700_000_000 + tail);
  const clientContext = await browser.newContext();
  const client = await clientContext.newPage();
  const company = String(9_000_000 + Math.floor(Math.random() * 1_000_000));
  await signInAsCustom(client, { sub: uniqueSub(), name: `Клиент карточки ${stamp}`, company_id: company, company_name: `Карточка клиента ${company}` });
  await client.goto('/ru/tickets/new');
  await expect(client.locator('form[data-ready]').first()).toBeAttached();
  await client.getByLabel('Что случилось?').fill(`Не открывается отчёт ${stamp}`);
  await chooseImpact(client, 'Серьёзно мешает');
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:%'`);
  await client.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(client).toHaveURL(/\/ru\/tickets\/SUP-\d+/, { timeout: 20_000 });
  const number = Number(/SUP-(\d+)/.exec(client.url())?.[1]);
  await clientContext.close();

  const [ticket] = await dbRows<{ ticket_id: string; author_id: string; org_id: string }>(`select ticket_id, author_id, org_id from hdt_tickets where number = $1`, [number]);
  const [author] = await dbRows<{ name: string }>(`select name from auth."user" where id = $1`, [ticket!.author_id]);
  // Привязки автора и его звонок: как после привязки Telegram, номера в карточке и разобранного звонка.
  await dbRows(`delete from hdu_contact_identities where user_id = $1 and kind in ('telegram', 'phone')`, [ticket!.author_id]);
  await dbRows(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source)
     values ($1, 'telegram', $2, 'E2E Telegram', 'linked', now(), 'messenger'), ($1, 'phone', $3, null, 'linked', now(), 'staff')`,
    [ticket!.author_id, telegramId, `+99890${String(1_000_000 + tail)}`],
  );
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary) values ('pbx', 'АТС поддержки', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'ONLINEPBX_API_KEY', '{"domain":"smartup.onpbx.ru","allowedIps":["127.0.0.1"],"originate":false}', true)
     on conflict do nothing`,
  );
  await dbRows(
    `insert into hdh_calls (account_id, external_call_id, direction, client_number, user_id, org_id, ticket_id, status, started_on, answered_on, ended_on, duration_s)
       select account_id, $1, 'in', '+998901110733', $2, $3, $4, 'ended', now() - interval '5 minutes', now() - interval '5 minutes', now() - interval '1 minute', 252 from hdh_accounts where kind = 'pbx'`,
    [`e2e-card-${stamp}-${tail}`, ticket!.author_id, ticket!.org_id, ticket!.ticket_id],
  );

  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();

  // Из обращения: ссылка "Все каналы и звонки" в блоке клиента ведёт в карточку автора.
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const allChannels = page.getByTestId('ticket-all-channels');
  await expect(allChannels).toHaveText('Все каналы и звонки');
  await allChannels.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/ru/agent/organizations/${ticket!.org_id}/members/${ticket!.author_id}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(author!.name);

  // Каналы: номер частично, идентификатора Telegram на странице нет.
  const channels = page.getByTestId('person-channels');
  await expect(channels.locator('[data-identity="telegram"]')).toContainText('E2E Telegram');
  await expect(channels.locator('[data-identity="phone"]')).toContainText(/\+998 90 \*\*\* \*\* \d\d/);
  await expect(page.locator('body')).not.toContainText(telegramId);
  // Обращения и звонки.
  await expect(page.getByTestId('person-tickets')).toContainText(`SUP-${number}`);
  const calls = page.getByTestId('person-calls');
  await expect(calls).toContainText('+998 90 *** ** 33');
  await expect(calls).toContainText('Номер личность не подтверждает');
  await expect(calls).toContainText(`SUP-${number}`);
  expect(await fits(page)).toBe(true);

  const memberUrl = page.url();
  const tickets = page.getByTestId('person-tickets');
  await tickets.getByRole('searchbox').fill('zzzz-no-match');
  await expect(tickets.locator('[data-ticket-source]')).toHaveCount(0);
  await tickets.getByRole('searchbox').fill('SUP-' + number);
  await expect(tickets.locator('[data-ticket-source]')).toHaveCount(1);
  await page.locator('[data-tab="calls"]').click();
  await page.locator('[data-filter="linked"]').click();
  await expect(page.getByTestId('person-calls')).toContainText('SUP-' + number);
  expect(await fits(page)).toBe(true);
  await page.goto(memberUrl + '?tab=history&person=00000000-0000-7000-8000-000000000000');
  const history = page.locator('[data-history-feed]');
  await expect(history).toContainText('SUP-' + number);
  await expect(page.locator('select[name="person"]')).toHaveCount(0);
  await page.getByTestId('person-new-ticket').click();
  await expect(page.locator('select[name="authorId"]')).toHaveValue(ticket!.author_id);
  await page.goto(memberUrl);

  // Тёмная тема: карточка читается, страница не шире окна.
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL as string }]);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByTestId('person-calls')).toBeVisible();
  expect(await fits(page)).toBe(true);
  await context.clearCookies({ name: 'hub_theme' });

  // Из карточки человека в организацию: вкладка "Все каналы" с общей лентой.
  await page.getByTestId('person-summary').getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/organizations/${ticket!.org_id}\\?tab=channels$`));
  await expect(page.locator('[data-tab="channels"]')).toHaveAttribute('aria-current', 'page');
  const feed = page.getByTestId('org-channel-feed');
  await expect(feed.locator('[data-feed-kind="ticket"]').first()).toBeVisible();
  await expect(feed).toContainText(`SUP-${number}`);
  await expect(feed.locator('[data-feed-kind="call"]').first()).toContainText('+998 90 *** ** 33');
  await expect(page.getByTestId('org-channel-identities').locator('[data-identity-count="telegram"]')).toBeVisible();
  await expect(page.getByTestId('org-channel-sources')).toBeVisible();
  expect(await fits(page)).toBe(true);

  // Вкладка "Люди" с клавиатуры, затем карточка человека из строки участника (вкладки карточки, решение 0306).
  await page.locator('[data-tab="people"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-tab="people"]')).toHaveAttribute('aria-current', 'page');
  await page.locator(`[data-member-card="${ticket!.author_id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/members/${ticket!.author_id}$`));
  await context.close();
});

test('роль вне линий поддержки видит карточку без блока звонков; чужой человек в адресе "не найдено"', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'права не зависят от ширины');
  const [row] = await dbRows<{ org_id: string; user_id: string }>(
    `select m.org_id, m.user_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.kind = 'client' and m.state = 'active' order by m.created_on limit 1`,
  );
  const context = await browser.newContext({ storageState: storageStateOf('product') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/organizations/${row!.org_id}/members/${row!.user_id}`);
  await expect(page.getByTestId('person-channels')).toBeVisible();
  await expect(page.getByTestId('person-calls')).toHaveCount(0);
  await expect(page.locator('[data-tab="calls"]')).toHaveCount(0);
  await expect(page.getByTestId('person-new-ticket')).toHaveCount(0);
  await page.goto(page.url() + '?tab=calls');
  await expect(page.getByTestId('person-calls')).toHaveCount(0);
  const missing = await page.goto(`/ru/agent/organizations/${row!.org_id}/members/00000000-0000-7000-8000-000000000000`);
  expect(missing?.status()).toBe(404);
  await context.close();
});
