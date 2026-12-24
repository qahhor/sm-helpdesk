import { randomUUID } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { dbRows, dbTransaction } from './db';
import { keysReady } from './agent-workplace';
import { staffAccount, storageStateOf } from './staff';

// Внутри проверки CC1 с уже включённым модулем. Отдельный список контактов не меняет пилот удержания.
export async function checkContactPickers(page: Page, browser: Browser, orgId: string) {
  const mark = 's6' + randomUUID().slice(0, 8);
  const orgs = await dbRows<{ org_id: string; name: string }>(`insert into hdu_organizations (name, server_id, external_company_id)
    select 'Касса ' || $1 || lpad(n::text, 2, '0'), server_id, $1 || n
      from hdu_servers cross join generate_series(1, 52) n where code = 'mock' returning org_id, name`, [mark]);
  const allowed = orgs.slice(0, 51);
  const outside = orgs[51]!;
  const ids = [orgId, ...allowed.map(org => org.org_id)];
  try {
    await dbTransaction(async query => {
      await query("update hdc_settings set value = $1::jsonb where code = 'cc1.org_ids'", [JSON.stringify(ids)]);
      await query(`with people as (
        insert into auth."user" (name, email, "emailVerified")
        select $1 || lpad(n::text, 2, '0'), $1 || n || '@s6-contact.invalid', false from generate_series(1, 52) n
        returning id, name
      ) insert into hdu_memberships (user_id, org_id, role, source)
        select id, case when name = $1 || '52' then $3::uuid else $2::uuid end, 'client_user', 'smartup' from people`,
      [mark, orgId, allowed[0]!.org_id]);
    });

    await page.goto('/ru/agent/contacts?view=campaigns&new=1');
    await keysReady(page);
    const campaign = page.locator('main form:has(input[name=campaignBack])');
    const choices = campaign.locator('input[name=ids]');
    const query = campaign.getByRole('searchbox');
    await expect(choices).toHaveCount(50);
    // careOrgsTx не гарантирует сортировку. Цель выбираем из действительно не показанных строк.
    const first = await choices.evaluateAll(elements => elements.map(el => (el as HTMLInputElement).value));
    const target = allowed.find(org => !first.includes(org.org_id))!;
    await query.fill(outside.name);
    await expect(choices).toHaveCount(0);
    await query.fill(target.name.replace('Касса', 'rfccf'));
    await expect.soft(choices).toHaveCount(1);
    await query.fill(target.name);
    await expect(choices).toHaveValue(target.org_id);
    await choices.check();
    await query.fill(outside.name);
    await expect(choices).toBeChecked();
    expect(await campaign.evaluate((form: HTMLFormElement) => new FormData(form).getAll('ids'))).toEqual([target.org_id]);
    // После снятия флажка Playwright повторно читает checked. Оставляем строку в видимой выдаче.
    await query.fill(target.name);
    await choices.uncheck();
    await expect(choices).not.toBeChecked();
    await query.fill(outside.name);
    await expect(choices).toHaveCount(0);
    await query.clear();
    await expect(choices).toHaveCount(50);

    await page.goto('/ru/agent/contacts?new=1');
    await keysReady(page);
    const task = page.locator('#new-task');
    const search = task.locator('input[type=search]:not([name])');
    const org = task.locator('select[name=orgId]');
    await search.fill(outside.name);
    await expect(org.locator('option')).toHaveCount(1);
    await search.fill('Test CC1');
    await expect.soft(org.locator(`option[value="${orgId}"]`)).toHaveCount(1);
    await search.clear();
    await expect(org).toHaveValue('');
    await org.selectOption(orgId);
    const participant = task.locator('summary').filter({ hasText: 'Выбрать участника' });
    await participant.click();
    const person = task.locator('select[name=personId]');
    const options = person.locator('option:not([value=""])');
    await expect(options).toHaveCount(50);
    await expect(person).not.toContainText(mark + '51');
    await expect(person.locator('..').getByRole('button', { name: 'Быстрый подбор' })).toHaveCount(0);
    const field = task.locator('[name=personSearch]');
    await field.fill(mark + '52');
    await expect(task.locator('[aria-busy=false]:has([name=personSearch])')).toBeVisible();
    await expect(options).toHaveCount(0);
    await field.fill(mark + '51');
    await expect(options).toHaveCount(1);
    await expect(options).toContainText(mark + '51');
    await expect(person).toHaveValue('');
    const [user] = await dbRows<{ id: string }>('select id from auth."user" where email = $1', [mark + '51@s6-contact.invalid']);
    await person.selectOption(user!.id);
    expect(await task.locator('form').evaluate((form: HTMLFormElement) => new FormData(form).get('personId'))).toBe(user!.id);
    await org.selectOption(allowed[0]!.org_id);
    await expect(person).toHaveCount(0);
    await participant.click();
    await expect(options).toHaveCount(1);
    await expect(options).toContainText(mark + '52');
    await expect(field).toHaveValue('');
    await expect(person).toHaveValue('');
    await existingTask(page, browser, orgId, mark, user!.id);
  } finally {
    await dbTransaction(async query => {
      await query("update hdc_settings set value = $1::jsonb where code = 'cc1.org_ids'", [JSON.stringify([orgId])]);
      await query(`delete from hdu_memberships where user_id in (select id from auth."user" where email like $1)`, [mark + '%@s6-contact.invalid']);
      await query('delete from auth."user" where email like $1', [mark + '%@s6-contact.invalid']);
      await query('delete from hdu_organizations where org_id = any($1)', [orgs.map(org => org.org_id)]);
    });
  }
}

async function existingTask(manager: Page, browser: Browser, orgId: string, note: string, userId: string) {
  const [task] = await dbRows<{ task_id: string }>(`insert into hdt_contact_tasks
      (org_id, goal, note, status, version, initial_due_on, due_on, attempts)
    values ($1, 'check', $2, 'ready', 1, now(), now(), 0) returning task_id`, [orgId, note]);
  const link = '/ru/agent/contacts?taskId=' + task!.task_id;
  const care = await browser.newPage({ storageState: storageStateOf('care') });
  const toggle = (target: Page) => target.locator('main summary').filter({ hasText: 'Выбрать участника' });
  try {
    await care.goto(link);
    await expect(care.getByText(note, { exact: true })).toBeVisible();
    await expect(toggle(care)).toHaveCount(0);
    await dbRows(`update hdt_contact_tasks set owner_id = (select id from auth."user" where email = $1)
      where task_id = $2`, [staffAccount('care').email, task!.task_id]);
    await care.reload();
    await keysReady(care);
    await toggle(care).click();
    await expect(care.locator('select[name=personId] option:not([value=""])')).toHaveCount(50);
    await manager.goto(link);
    await keysReady(manager);
    await toggle(manager).click();
    const form = manager.locator('form:has(input[name=kind][value=setPerson])');
    const input = form.locator('input[name=personSearch]');
    const select = form.locator('select[name=personId]');
    const choices = select.locator('option:not([value=""])');
    await expect(choices).toHaveCount(50);
    await expect(select).not.toContainText(note + '51');
    await input.fill(note + '52');
    await expect(form.locator('[aria-busy=false]')).toBeVisible();
    await expect(choices).toHaveCount(0);
    await input.fill(note + '51');
    await expect(choices).toHaveCount(1);
    await expect(select).toHaveValue('');
    await select.selectOption(userId);
    await input.clear();
    await expect(choices).toHaveCount(50);
    await expect(select).toHaveValue('');
    await input.fill(note + '51');
    await select.selectOption(userId);
    await form.getByRole('button', { name: 'Выбрать участника для звонка' }).click();
    await expect(manager.locator('main a[href*="/members/' + userId + '"]')).toBeVisible();
    await expect(toggle(manager)).toHaveCount(0);
    await care.reload();
    await expect(care.locator('main a[href*="/members/' + userId + '"]')).toBeVisible();
    await expect(toggle(care)).toHaveCount(0);
  } finally {
    await care.close();
    await dbTransaction(async query => {
      await query('delete from hdt_contact_events where org_id = $1 and object_id = $2', [orgId, task!.task_id]);
      await query('delete from hdt_contact_tasks where org_id = $1 and task_id = $2', [orgId, task!.task_id]);
    });
  }
}
