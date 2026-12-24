import { randomInt, randomUUID } from 'node:crypto';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { selectionCases } from '../fixtures/srch1';
import { keysReady } from './helpers/agent-workplace';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { srch1Journal } from './helpers/srch1-journal';
import { acceptAndEnroll, createStaffInvitation } from './helpers/staff';
import { NOTICE_TIMEOUT, waitTicketJobs } from './helpers/ticket-page';

srch1Journal('browser');

// Только репетиция. Коды соответствуют листу SRCH1-pilot. У каждой попытки свой набор в одноразовой БД.
const clients = [
  ['К1', 'uz', 'phone', 'Kassa', 'Yunusobod', 'Chilonzor', 'waiting_customer', 'Javobingizni kutyapmiz', 'Navbat sizda'],
  ['К2', 'ru', 'desktop', 'Накладная', 'Север', 'Запад', 'in_progress', 'В работе', 'Поддержка'],
  ['К3', 'en', 'desktop', 'Invoice', 'Riverside', 'Hillside', 'waiting_customer', 'Waiting for your reply', 'Your turn'],
] as const;

const emptyResults = {
  uz: 'Heç narsa topilmadi. Qidiruv şartlarini õzgartiring.',
  ru: 'Ничего не нашлось. Измените условия поиска.',
  en: 'Nothing found. Change the search conditions.',
};

async function client(page: Page, name: string, company: string) {
  const sub = uniqueSub();
  await signInAsCustom(page, { sub, name, company_id: sub, company_name: company });
  const rows = await dbRows<{ org_id: string; user_id: string }>(
    `select m.org_id, m.user_id from hdu_memberships m join auth.account a on a."userId" = m.user_id
      join hdu_organizations o using (org_id)
      where a."providerId" = 'mock' and a."accountId" = $1 and o.name = $2
        and m.state = 'active' and m.role = 'client_user'`, [sub, company]);
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

async function person(name: string) {
  const [row] = await dbRows<{ id: string }>(
    'insert into auth."user" (name,email,"emailVerified") values ($1,$2,true) returning id',
    [name, randomUUID() + '@sessions.invalid']);
  return row!.id;
}

async function membership(userId: string, orgId: string) {
  await dbRows(`insert into hdu_memberships (user_id, org_id, role, source)
    values ($1,$2,'client_user','smartup')`, [userId, orgId]);
}

async function peer(company: string) {
  const [org] = await dbRows<{ org_id: string }>(`insert into hdu_organizations (name, server_id, external_company_id)
    select $1, server_id, $2 from hdu_servers where code = 'mock' returning org_id`, [company, uniqueSub()]);
  const id = await person('Лола Юсуфова');
  await membership(id, org!.org_id);
  return { org_id: org!.org_id, user_id: id };
}

async function filter(page: Page, query: string) {
  const field = page.locator('#filter-q');
  await field.fill(query);
  await field.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(query);
  await expect(field).toHaveValue(query);
}

for (const [code, lang, device, topic, clue, similar, status, label, turn] of clients) {
  test(`SRCH1 12. ${code}, ${lang}, состояние прошлого обращения`, async ({ page }, info) => {
    test.skip(info.project.name !== device, 'У каждого задания свой профиль');
    test.setTimeout(90_000);
    const marker = randomUUID().slice(0, 8);
    const own = await client(page, 'Клиент ' + code, 'Филиал ' + marker);
    const other = await peer('Филиал Б ' + marker);
    const seed = async (person: typeof own, title: string, state: string) => {
      const [ticket] = await dbRows<{ number: string }>(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, created_on)
          values ($1,$2,'question','minor','p3','org',$3,$3,$4,'portal',$5,now() - interval '2 days') returning number`,
        [person.org_id, person.user_id, title, lang, state]);
      return ticket!.number;
    };
    const wrong = status === 'waiting_customer' ? 'in_progress' : 'waiting_customer';
    const target = await seed(own, topic + ' ' + clue, status);
    const alternate = await seed(own, topic + ' ' + similar, wrong);
    const hidden = await seed(other, topic + ' ' + clue + ' ' + marker, wrong);
    await page.context().addCookies([{ name: 'hub_locale', value: lang, url: new URL(page.url()).origin }]);
    await page.goto('/' + lang);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await page.locator(`a[href="/${lang}/tickets"]:visible`).first().click();
    const row = (n: string) => page.locator(`main a[href="/${lang}/tickets/SUP-${n}"]`);
    await expect(row(alternate)).toContainText(similar);
    await expect(row(hidden)).toHaveCount(0);
    await filter(page, clue);
    await expect(row(target)).toBeVisible();
    await expect(row(target)).toContainText(clue);
    await expect(row(target).locator(`[data-status="${status}"]`).getByText(label, { exact: true })).toBeVisible();
    const turnLabel = row(target).locator('[data-turn]');
    await expect(turnLabel).toBeVisible();
    await expect(turnLabel).toHaveText(turn);
    await expect(row(alternate)).toHaveCount(0);
    await expect(row(hidden)).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(clue + ' ' + marker);
    const query = 'SUP-' + hidden;
    const [search] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === `/${lang}/tickets` && url.searchParams.get('q') === query;
      }),
      filter(page, query),
    ]);
    expect(search.status()).toBe(200);
    await expect(page.getByRole('main').getByText(emptyResults[lang], { exact: true })).toBeVisible();
    await expect(page.locator('main a[href*="/tickets/SUP-"]')).toHaveCount(0);
    const path = `/${lang}/tickets/${query}`;
    const denied = await page.goto(path);
    // После начала потокового ответа Next.js сохраняет код 200 при notFound().
    expect([404, 200]).toContain(denied?.status());
    await expect(page).toHaveURL(path);
    await expect(page.getByTestId('not-found').getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.content()).not.toContain(topic + ' ' + clue + ' ' + marker);
  });
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

for (const [code, index, first, second, role, roleLabel] of [
  ['С1', 0, 'Азиза', 'Дилноза', 'product', 'Продукт'],
  ['С2', 5, 'Дилноза', 'Азиза', 'care', 'Customer Care'],
] as const) {
  test(`SRCH1 13. ${code}, выбор автора и адресата с клавиатуры`, async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'Рабочее место сотрудника');
    test.setTimeout(150_000);
    const marker = String(randomInt(10_000_000, 100_000_000));
    const company = selectionCases.ru.words[index] + ' ' + marker;
    const variant = selectionCases.ru.script[index] + ' ' + marker;
    const colleague = 'Зарина ' + marker;
    const noteKey = 'сверка' + marker;
    const description = 'Не открывается отчёт за вторник ' + marker;
    const customer = await browser.newContext();
    try {
      const portal = await customer.newPage();
      const author = await client(portal, first + ' Юсуфова', company);
      const other = await peer(company + ' Юг');
      const namesake = await person(second + ' Юсуфова');
      await membership(namesake, author.org_id);
      const recipients = new Map<string, string>();
      for (const department of ['care', 'product']) {
        const id = await person(colleague);
        await dbRows('insert into hdu_staff (user_id, role) values ($1,$2)', [id, department]);
        recipients.set(department, id);
      }
      const email = 'session-' + marker + '@smartup.example';
      const token = createStaffInvitation({ email, name: 'Оператор ' + marker, role: 'agent_l1' });
      await withOwnAddress(page);
      await acceptAndEnroll(page, { email, token, password: randomUUID() });
      await expect(page.getByTestId('home-who')).toContainText('Первая линия');
      const main = page.getByRole('main');
      const key = (value: string) => page.keyboard.press(value);
      await tabTo(page, main.locator('a[href="/ru/agent/tickets/new"]'));
      await key('Enter');
      await tabTo(page, main.locator('#org-search'));
      await page.keyboard.insertText(variant);
      await key('Enter');
      const org = (id: string) => main.locator(`a[href$="?org=${id}"]`);
      await expect(org(other.org_id)).toContainText(company + ' Юг');
      await tabTo(page, org(author.org_id));
      await key('Enter');
      const select = main.locator('form[data-ready] #new-author');
      await expect(select).toHaveValue('');
      await expect(select.locator(`option[value="${namesake}"]`)).toContainText(second + ' Юсуфова');
      await expect(select.locator(`option[value="${author.user_id}"]`)).toContainText(first + ' Юсуфова');
      await expect(select.locator(`option[value="${other.user_id}"]`)).toHaveCount(0);
      await tabTo(page, select);
      await key('Home');
      if (await select.inputValue() !== author.user_id) await key('ArrowDown');
      await expect(select).toHaveValue(author.user_id);
      const channel = main.locator('#new-intake');
      await tabTo(page, channel);
      await key('Home');
      await key('ArrowDown');
      await expect(channel).toHaveValue('phone');
      await tabTo(page, main.locator('#new-description'));
      await page.keyboard.insertText(description);
      await tabTo(page, main.getByRole('button', { name: 'Создать обращение', exact: true }));
      await key('Enter');
      await expect(page).toHaveURL(/\/ru\/agent\/tickets\/SUP-\d+\?done=created/);
      const number = Number(/SUP-(\d+)/.exec(page.url())![1]);
      await waitTicketJobs(number, 60_000);
      expect(await dbRows('select org_id, author_id, intake_channel, description from hdt_tickets where number = $1', [number]))
        .toEqual([{ org_id: author.org_id, author_id: author.user_id, intake_channel: 'phone', description }]);
      const notices = () => dbRows(`select user_id from hdn_notifications join hdt_tickets using (ticket_id)
        where number = $1 and kind = 'mention'`, [number]);
      await keysReady(page);
      const form = main.locator('form[data-mode][data-ready]');
      await expect(form).toBeVisible();
      await key('n');
      await expect(form).toHaveAttribute('data-mode', 'note');
      await expect(form.locator('#composer-body')).toBeFocused();
      await page.keyboard.insertText(noteKey + ' @' + colleague);
      const options = form.getByRole('option').filter({ hasText: colleague });
      await expect(options).toHaveCount(2);
      const selected = options.filter({ hasText: roleLabel });
      if ((await selected.getAttribute('aria-selected')) !== 'true') await key('ArrowDown');
      await expect(selected).toHaveAttribute('aria-selected', 'true');
      await key('Enter');
      expect(JSON.parse(await form.locator('[name=mentionPicks]').inputValue()).userId).toBe(recipients.get(role));
      expect(await notices()).toEqual([]);
      await key('Control+Enter');
      await expect(main.locator('[data-timeline] [data-internal]').last()).toContainText(noteKey, { timeout: NOTICE_TIMEOUT });
      await waitTicketJobs(number);
      expect(await notices()).toEqual([{ user_id: recipients.get(role) }]);
      await portal.goto('/ru/tickets/SUP-' + number);
      await expect(portal.getByRole('main')).toContainText(description);
      expect(await portal.content()).not.toContain(noteKey);
      expect(await portal.content()).not.toContain(colleague);
      await portal.goto('/ru/tickets');
      const row = portal.locator(`main a[href="/ru/tickets/SUP-${number}"]`);
      await expect(row).toBeVisible();
      await filter(portal, noteKey);
      await expect(portal.getByRole('main').getByText(emptyResults.ru, { exact: true })).toBeVisible();
      await expect(row).toHaveCount(0);
      await expect(portal.getByRole('main')).not.toContainText(colleague);
    } finally {
      await customer.close();
    }
  });
}
