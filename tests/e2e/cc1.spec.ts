import { expect, test as base } from '@playwright/test';
import { dbRows, dbTransaction } from './helpers/db';
import { checkContactPickers } from './helpers/srch1-contacts';
import { acceptAndEnroll, createStaffInvitation, signInStaff } from './helpers/staff';

// Восстановление в teardown имеет отдельный бюджет времени, в том числе при тайм-ауте самого теста.
const test = base.extend<{ contactScope: (orgId: string) => Promise<void> }>({
  contactScope: async ({}, runTest) => {
    const codes = ['pilot.org_ids', 'cc1.org_ids', 'cc1.enabled'];
    const original = await dbRows<{ code: string; value: string }>(
      'select code, value::text from hdc_settings where code = any($1)', [codes],
    );
    let configured = false;
    try {
      await runTest(async orgId => {
        configured = true;
        await dbRows(`insert into hdc_settings(code,value)
          values ('pilot.org_ids',$1::jsonb),('cc1.org_ids',$1::jsonb),('cc1.enabled','true'::jsonb)
          on conflict (code) do update set value=excluded.value`, [JSON.stringify([orgId])]);
      });
    } finally {
      if (configured) await dbTransaction(async query => {
        await query('delete from hdc_settings where code = any($1)', [codes]);
        for (const row of original)
          await query('insert into hdc_settings(code,value) values($1,$2::jsonb)', [row.code, row.value]);
      });
    }
  },
});

test('CC1 П05, П08, П09, П13, П29. Сохранение сценария, чек-листа и обещания с карточкой организации', async ({ page, browser, contactScope }, info) => {
  test.slow();
  test.skip(!['desktop', 'narrow'].includes(info.project.name));
  const email = 'cc1-' + Date.now() + '@smartup.example';
  const manager = info.project.name === 'narrow';
  const role = manager ? 'admin' : 'care';
  const name = 'CC1 Test';
  const password = 'cc1-test-' + Date.now();
  const token = createStaffInvitation({ email, name, role });
  const totpSecret = await acceptAndEnroll(page, { token, email, password });
  const campaignName = 'CC1-' + Date.now();
  const [org] = await dbRows<{ org_id: string }>(
    `insert into hdu_organizations(name,server_id,external_company_id)
    values($1,(select server_id from hdu_servers where code='mock'),$2) returning org_id`,
    ['CC1 Test', String(Date.now())],
  );
  if (!org) throw new Error('CC1. Нет тестовой организации');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const main = page.getByRole('main');
  try {
    await contactScope(org.org_id);
    const path = '/agent/contacts?orgId=' + org.org_id;
    if (manager) await test.step('p163. Кампания, получатель новой задачи и участник существующей', () =>
      checkContactPickers(page, browser, org.org_id));
    for (const locale of ['en', 'uz', 'ru']) {
      await page.goto('/' + locale + path);
      await expect(main.locator('input[name=channel][value=phone]')).toHaveCount(1);
      const expected = { en: 'Technical failure', ru: 'Технический сбой', uz: 'Texnik nosozlik' }[locale]!;
      await expect(main.locator('select[name=result] option[value=technical]')).toHaveText(expected);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    }
    const begin = main.getByRole('button', { name: 'Оформить звонок вручную' });
    await begin.focus();
    await expect(begin).toBeFocused();
    await page.keyboard.press('Enter');
    const checks = main.locator('input[name=checked]');
    await expect(checks).toHaveCount(9);
    await expect(main.locator('select[name=outcome] option[value=spam]')).toHaveText('Спам');
    await expect(main.locator('select[name=outcome] option[value=technical]')).toHaveText('Технический сбой');
    await checks.first().focus();
    await page.keyboard.press('Space');
    await expect(checks.first()).toBeChecked();
    await main.locator('textarea[name=summary]').fill('Черновик итога');
    await main.locator('select[name=choice]').selectOption('yes');
    await expect(main.locator('[data-script-next]')).toContainText('Следующий шаг');
    await main.getByRole('button', { name: 'Сохранить шаг' }).click();
    await expect(main.locator('select[name=choice] option[value=done]')).toHaveCount(1);
    await expect(main.locator('textarea[name=summary]')).toHaveValue('Черновик итога');
    await page.reload();
    await expect(checks.first()).toBeChecked();
    const stale = await browser.newPage({ storageState: { cookies: [], origins: [] } });
    await signInStaff(stale, { key: role, name, email, role, password, totpSecret });
    await stale.goto(page.url());
    const oldDraft = stale.getByRole('main').locator('textarea[name=summary]');
    await expect(oldDraft).toHaveValue('Черновик итога');
    await checks.nth(2).check();
    await expect(main.locator('fieldset legend').first()).toContainText('2/4', { timeout: 15000 });
    await page.reload();
    await expect(checks.nth(2)).toBeChecked();
    await oldDraft.fill('Вторая вкладка');
    await expect(stale.getByRole('alert').filter({ hasText: 'Запись изменилась' })).toBeVisible({ timeout: 15000 });
    await expect(oldDraft).toHaveValue('Вторая вкладка');
    await stale.getByRole('button', { name: 'Перечитать данные' }).click();
    await expect(oldDraft).toHaveValue('Черновик итога');
    await expect(stale.locator('input[name=checked]').nth(2)).toBeChecked();
    // Два отдельных диалога в двух сессиях того же сотрудника. Номер телефона в них не участвует.
    const previousUrl = page.url();
    const [client] = await dbRows<{ id: string }>(
      `insert into auth."user" (name,email,"emailVerified") values ('Учебный клиент',$1,false) returning id`,
      ['client-' + email],
    );
    await dbRows("insert into hdu_memberships(org_id,user_id,role,source) values ($1,$2,'client_user','smartup')", [
      org.org_id,
      client!.id,
    ]);
    const tickets = await dbRows<{ ticket_id: string }>(
      `insert into hdt_tickets (org_id,author_id,type,impact,priority,visibility,title,description,locale,source)
       select $1,$2,'bug','minor','p3','org','Диалог '||n,'Вопрос клиента','ru','chat' from generate_series(1,2) n
       returning ticket_id`,
      [org.org_id, client!.id],
    );
    const openChat = async (tab: typeof page, index: number) => {
      const ticketId = tickets[index]!.ticket_id;
      await tab.goto('/ru' + path + '&ticketId=' + ticketId);
      await tab.locator('form').filter({ has: tab.locator('input[name=channel][value=chat]') }).getByRole('button').click();
      const draft = tab.getByRole('main').locator('textarea[name=summary]');
      const value = 'Ответ по диалогу ' + index;
      await draft.fill(value);
      await expect.poll(async () => {
        const [saved] = await dbRows<{ body: string }>(
          "select answers->'draft'->>'summary' as body from hdt_contacts where ticket_id=$1 and org_id=$2",
          [ticketId, org.org_id],
        );
        return saved?.body;
      }, { timeout: 15000 }).toBe(value);
      await tab.reload();
      await expect(draft).toHaveValue(value);
    };
    await Promise.all([openChat(page, 0), openChat(stale, 1)]);
    await stale.close();
    await page.goto(previousUrl);
    await expect(main.locator('textarea[name=summary]')).toHaveValue('Черновик итога');
    await checks.nth(1).check();
    await main.locator('select[name=identityMethod]').selectOption('account');
    await expect(main.locator('fieldset legend').first()).toContainText('3/4', { timeout: 15000 });
    await page.reload();
    await expect(main.locator('select[name=identityMethod]')).toHaveValue('account');
    await page.context().setOffline(true);
    try {
      await main.locator('textarea[name=summary]').fill('Вкладка без сети');
      await expect(main.getByRole('alert').filter({ hasText: 'Нет связи' })).toBeVisible({ timeout: 8000 });
      await expect(main.locator('textarea[name=summary]')).toHaveValue('Вкладка без сети');
    } finally {
      await page.context().setOffline(false);
    }
    await main.getByRole('button', { name: 'Разговор окончен', exact: true }).click();
    await expect(main.getByText('Разговор окончен, оформление не завершено', { exact: false })).toBeVisible();
    await main.locator('textarea[name=summary]').fill('Согласовать дату');
    await main.getByRole('button', { name: 'Завершить разговор' }).click();
    await expect(main.getByText('Проверьте поля, обязательные шаги и срок.')).toBeVisible();
    await expect(main.locator('textarea[name=summary]')).toHaveValue('Согласовать дату');
    await main.locator('select[name=outcome]').selectOption('callback');
    await checks.nth(1).check();
    await main
      .locator('form')
      .filter({ has: page.locator('textarea[name=summary]') })
      .locator('textarea[name=reason]')
      .fill('Просьба клиента');
    await main.locator('textarea[name=promise]').fill('Учебный перезвон');
    await main.locator('input[name=due]').fill('2099-05-10T10:00');
    await main.getByRole('button', { name: 'Завершить разговор' }).click();
    await expect(main.getByRole('heading', { name: 'Оценка общения' })).toBeVisible();
    await expect(main.getByText(/Подтвердил личность и полномочия/)).toBeVisible();
    await page.goto('/ru' + path);
    await expect(main.getByText('Учебный перезвон', { exact: true })).toHaveCount(1);
    await page.goto('/ru/agent/contacts');
    const search = main.getByRole('searchbox');
    await search.fill('cc1 teST');
    await search.press('Enter');
    await expect(main.getByText('Учебный перезвон', { exact: true })).toBeVisible();
    await main.getByRole('link', { name: 'Только мои' }).click();
    await expect(page).toHaveURL(/mine=1/);
    await main.getByRole('link', { name: 'Открыть задачу' }).first().click();
    await expect(page).toHaveURL(/taskId=/);
    await main.getByRole('link', { name: 'Вернуться к списку' }).click();
    await expect(search).toHaveValue('cc1 teST');
    await main.getByRole('link', { name: 'Просрочено', exact: true }).click();
    await expect(main.getByText('Учебный перезвон', { exact: true })).toHaveCount(0);
    await main.getByRole('link', { name: 'Сбросить', exact: true }).first().click();
    await expect(search).toHaveValue('');
    await expect(main.getByText('Учебный перезвон', { exact: true })).toBeVisible();
    await page.goto('/ru/agent/organizations/' + org.org_id + '?tab=tickets');
    await expect(main.locator('a[href*="contacts?taskId="]')).toHaveCount(1);
    const history = '/ru/agent/organizations/' + org.org_id + '?tab=channels&kind=contact&channel=chat';
    await page.goto(history);
    const feed = page.getByTestId('org-channel-feed');
    const conversations = feed.locator('a[href*="contacts?id="]');
    await expect(conversations).toHaveCount(2);
    await conversations.first().click();
    await expect(main.locator('textarea[name=summary]')).toHaveValue(/^Ответ по диалогу [01]$/);
    await page.goBack();
    await expect(feed.locator('select[name=kind]')).toHaveValue('contact');
    await expect(feed.locator('select[name=channel]')).toHaveValue('chat');
    await expect(conversations).toHaveCount(2);
    await page.goto('/ru/agent/contacts?view=library');
    const lookup = main.getByRole('searchbox');
    await lookup.fill('Риск ухода');
    await lookup.press('Enter');
    await expect(page).toHaveURL(/find=/);
    const template = main.locator('a[href*="goal=risk"][href*="edition=base"]').first();
    await expect(template).toBeVisible();
    await template.click();
    const prompt = main.locator('textarea[name="start.ru"]');
    await expect(prompt).toBeVisible();
    await prompt.fill('Тестовая реплика');
    await main.getByRole('button',{name:'EN',exact:true}).click();
    await expect(main.locator('textarea[name="start.en"]')).toBeVisible();
    await main.getByRole('button',{name:'RU',exact:true}).click();
    await expect(prompt).toHaveValue('Тестовая реплика');
    await main.getByRole('button',{name:'Учебный разговор',exact:true}).click();
    await expect(main.locator('p[aria-live=polite]')).toHaveText('Тестовая реплика');
    await main.getByRole('button',{name:'Позже',exact:true}).click();
    await expect(main.locator('p[aria-live=polite]')).toHaveText('Перезвон');
    await main.getByRole('button',{name:'Редактор сценария',exact:true}).click();
    await expect(prompt).toHaveValue('Тестовая реплика');
    await main.getByRole('button',{name:'Добавить шаг',exact:true}).click();
    await expect(main.locator('textarea[name="step_1.ru"]')).toBeVisible();
    await main.getByRole('button',{name:'Удалить шаг',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Удалить шаг',exact:true}).click();
    await expect(main.locator('textarea[name="step_1.ru"]')).toHaveCount(0);
    await main.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
    await expect(page).toHaveURL(/panel=practice/);
    await expect(main.getByRole('button',{name:'Передать на проверку'})).toBeDisabled();
    await expect(main.locator('p[aria-live=polite]')).toHaveText('Тестовая реплика');
    await expect(main.getByRole('progressbar')).toHaveAttribute('value','0');
    await main.getByRole('button',{name:'Позже',exact:true}).click();
    await expect(main.getByRole('progressbar')).toHaveAttribute('value','1');
    await page.goto('/ru/agent/contacts?view=review');
    await expect(main.locator('input[name=from]')).toBeVisible();
    const qualitySearch = main.getByRole('searchbox');
    await qualitySearch.fill('cc1 test');
    await main.locator('select[name=channel]').selectOption('phone');
    await main.locator('select[name=reviewStatus]').selectOption('pending');
    await qualitySearch.press('Enter');
    await expect(page).toHaveURL(/reviewStatus=pending/);
    await main.locator('a[href*="back=view"]').filter({hasText:'CC1 Test'}).first().click();
    await expect(main.locator('#quality')).toBeVisible();
    await expect(main.locator('#review-grade')).toHaveCount(0);
    await main.getByRole('link',{name:'К списку оценок'}).click();
    await expect(qualitySearch).toHaveValue('cc1 test');
    await expect(main.locator('select[name=channel]')).toHaveValue('phone');
    await expect(main.locator('select[name=reviewStatus]')).toHaveValue('pending');
    if (manager) {
      await page.goto('/ru/agent/contacts?view=campaigns');
      await main.getByRole('link',{name:'Создать кампанию'}).click();
      await main.locator('input[name=name]').fill(campaignName);
      await main.locator('input[name=due]').fill('2099-05-12T09:00');
      await main.locator('input[name=ids]').first().check();
      await main.getByRole('button', { name: 'Проверить список' }).click();
      await expect(main.getByRole('listitem').filter({ hasText: /Уже есть обязательство/ })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Запустить' })).toHaveCount(0);
      await main.getByRole('link',{name:'К списку кампаний'}).click();
      const nameFilter = main.getByRole('searchbox');
      await nameFilter.fill(campaignName.toLowerCase());
      await nameFilter.press('Enter');
      await expect(page).toHaveURL(/find=/);
      await main.getByRole('link',{name:/Черновик.*1/}).first().click();
      await expect(page).toHaveURL(/state=draft/);
      await main.locator('a[href*="focus="]').filter({hasText:campaignName}).click();
      await expect(main.getByRole('heading',{name:campaignName})).toBeVisible();
      await main.getByRole('button',{name:'Отменить кампанию',exact:true}).click();
      await page.getByRole('dialog').getByRole('button',{name:'Вернуться'}).filter({hasText:'Вернуться'}).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await main.getByRole('link',{name:'К списку кампаний'}).click();
      await expect(nameFilter).toHaveValue(campaignName.toLowerCase());
      await expect(page).toHaveURL(/state=draft/);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.goto('/ru/agent/contacts?view=campaigns');
      await main.getByRole('link',{name:'Создать кампанию'}).click();
      await main.locator('input[name=name]').fill(campaignName + '-csv');
      await main.locator('input[name=due]').fill('2099-05-12T09:00');
      await main.locator('select[name=goal]').selectOption('check');
      const line = [org.org_id, '00000000-0000-4000-8000-000000000001', 'check', '2099-05-12T09:00:00+05:00'].join(',');
      await main.getByRole('button',{name:'Файл CSV'}).click();
      await main.locator('input[name=csv]').setInputFiles({
        name: 'cc1.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(['organization,contact,goal,due', ...Array(501).fill(line)].join('\n')),
      });
      await main.getByRole('button', { name: 'Проверить список' }).click();
      await expect(main.getByText('Загружено строк 501 / 501')).toBeVisible();
      await main.getByRole('button', { name: 'Отменить загрузку' }).click();
      await expect(main.getByText('Загружено строк 501 / 501')).toHaveCount(0);
      await page.goto('/ru/agent/contacts?view=report');
      await expect(main.getByRole('heading', { name: 'Дозвон по началу попытки' })).toBeVisible();
      await expect(main.getByRole('heading', { name:'Отчёт по контактам и обзвону' })).toBeVisible();
      await main.getByRole('link',{name:'7 дней',exact:true}).click();
      await expect(page).toHaveURL(/from=/);
      await main.getByRole('link',{name:'Детализация',exact:true}).click();
      await expect(page).toHaveURL(/panel=records/);
      const reportFilters = main.getByRole('button',{name:'Фильтры',exact:true});
      if (await reportFilters.isVisible()) await reportFilters.click();
      await main.locator('select[name=campaignId]').selectOption({label:campaignName});
      await expect(main.getByRole('button',{name:'Скачать CSV'})).toBeDisabled();
      await main.getByRole('button',{name:'Показать',exact:true}).click();
      await expect(page).toHaveURL(/campaignId=[a-f0-9-]+/);
      await expect(main.getByText('За этот период записей нет')).toBeVisible();
      await main.getByRole('link',{name:'Сбросить',exact:true}).first().click();
      await expect(main.locator('select[name=campaignId]')).toHaveValue('');
    } else {
      await expect(main.getByRole('link', { name: 'Кампании' })).toHaveCount(0);
    }
    await page.setViewportSize({ width: 360, height: 844 });
    for (const locale of ['uz', 'en']) {
      await page.goto('/' + locale + path);
      await expect(main.getByText('Учебный перезвон', { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    }
    await page.goto('/ru' + path);
    await expect(main.getByText('Учебный перезвон', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await main.getByRole('link', { name: 'Создать задачу' }).click();
    const create = main.locator('#new-task');
    await create.locator('summary').filter({ hasText: 'Выбрать участника' }).click();
    const person = create.locator('select[name=personId]');
    await expect(person.locator('option')).toHaveCount(2);
    await person.selectOption(client!.id);
    await create.locator('select[name=orgId]').selectOption('');
    await expect(person).toHaveCount(0);
    await create.locator('select[name=orgId]').selectOption(org.org_id);
    await create.locator('summary').filter({ hasText: 'Выбрать участника' }).click();
    await create.locator('input[name=personSearch]').fill('Учебный');
    await expect(person).toHaveValue('');
    await person.selectOption(client!.id);
    await create.locator('textarea[name=note]').fill('Уточнить время звонка');
    await create.locator('input[name=due]').fill('2099-05-13T09:00');
    await create.getByRole('button', { name: 'Создать задачу' }).click();
    await expect(page).toHaveURL(/taskId=/);
    await expect(main.getByText('Уточнить время звонка', { exact: true })).toBeVisible();
    await expect(main.locator('a[href*="/members/' + client!.id + '"]')).toContainText('Учебный клиент');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await dbRows("delete from hdr_contact_scripts where goal='risk' and status='draft' and steps->>'owner'=(select id::text from auth.\"user\" where email=$1)",[email]);
    await dbRows(
      "delete from hdn_notifications where payload->>'taskId' in (select task_id::text from hdt_contact_tasks where org_id=$1)",
      [org.org_id],
    );
    await dbRows('delete from hdt_contact_events where org_id=$1', [org.org_id]);
    await dbRows('delete from hdt_contact_tasks where org_id=$1', [org.org_id]);
    await dbRows('delete from hdt_contacts where org_id=$1', [org.org_id]);
    // Открытие истории оставляет отметки доступа. Удаляем их только для диалогов созданной здесь организации.
    await dbRows('delete from hdt_ticket_reads where ticket_id in (select ticket_id from hdt_tickets where org_id=$1)', [org.org_id]);
    await dbRows('delete from hdt_tickets where org_id=$1', [org.org_id]);
    await dbRows('delete from hdu_memberships where org_id=$1', [org.org_id]);
    await dbRows('delete from auth."user" where email=$1', ['client-' + email]);
    await dbRows('delete from hdt_contact_jobs where owner_id=(select id from auth."user" where email=$1)', [email]);
    await dbRows("delete from hdt_campaigns where name=$1 and status='draft'", [campaignName]);
  }
});
