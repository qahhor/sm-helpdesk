import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { keysReady, noSideScroll } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('SRCH1: обращение за первой страницей, фильтры, клавиатура и возврат в обеих карточках', async ({ page }) => {
  const stamp = randomUUID();
  const [org] = await dbRows<{ id: string }>(`insert into hdu_organizations(name,server_id,external_company_id)
    values ('История обращений',(select server_id from hdu_servers where code='mock'),$1) returning org_id id`, [stamp]);
  const [member] = await dbRows<{ id: string }>(`insert into auth."user"(name,email,"emailVerified")
    values ('Пользователь истории',$1,false) returning id`, [stamp + '@users.invalid']);
  const ids = [org!.id, member!.id];
  await dbRows(`insert into hdu_memberships(org_id,user_id,role,source) values($1,$2,'client_user','smartup')`, ids);
  const [old] = await dbRows<{ number: string }>(`insert into hdt_tickets
    (org_id,author_id,type,impact,priority,visibility,title,description,locale,source)
    values ($1,$2,'question','minor','p3','private','Сверка кассы','Сверка кассы','ru','telegram') returning number`, ids);
  await dbRows(`insert into hdt_tickets (org_id,author_id,type,impact,priority,visibility,title,description,locale,source)
    select $1,$2,'question','minor','p3','private','Сверка заказа '||i,'Описание заказа','ru','portal'
    from generate_series(1,20) i`, ids);
  const path = '/ru/agent/organizations/' + org!.id;
  for (const kind of ['org', 'person']) {
    await page.goto(kind === 'org' ? path : path + '/members/' + member!.id);
    await keysReady(page);
    const card = page.getByTestId(kind + '-tickets');
    const rows = card.locator('[data-ticket-source]');
    const oldTicket = card.getByRole('link', { name: 'SUP-' + old!.number, exact: true });
    const field = card.getByRole('searchbox');
    await expect(rows).toHaveCount(20);
    await expect(oldTicket).toHaveCount(0);
    await card.getByRole('button', { name: 'Показать ещё' }).press('Enter');
    await expect(rows).toHaveCount(21);
    await expect(oldTicket).toBeFocused();
    await page.keyboard.press('F3');
    await expect(field).toBeFocused();
    await field.fill('Сверка заказа');
    await field.press('Enter');
    await field.fill('rfccs');
    await field.press('Enter');
    await expect(rows).toHaveCount(1);
    await expect(oldTicket).toBeVisible();
    await expect(field).toBeFocused();
    await card.locator('#recent-source').selectOption('telegram');
    await card.locator('#recent-status').selectOption('new');
    await expect(oldTicket).toBeVisible();
    await expect(page.getByTestId(kind + '-all-tickets')).toHaveAttribute('href',
      new RegExp('queue=all&org=' + org!.id + '&q=rfccs&status=new&channel=telegram$'));
    await page.reload();
    await expect(field).toHaveValue('rfccs');
    await expect(card.locator('#recent-source')).toHaveValue('telegram');
    await expect(card.locator('#recent-status')).toHaveValue('new');
    await expect(oldTicket).toBeVisible();
    await card.getByRole('button', { name: 'Сбросить фильтры' }).click();
    await expect(field).toBeFocused();
    await expect(rows).toHaveCount(20);
    expect(await noSideScroll(page)).toBe(true);
  }
});
