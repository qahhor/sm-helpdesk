import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

test('RET1. Администратор сверяет оплату и продления, компания с филиалами учитывается один раз', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(Math.max(info.timeout, 120000));
  const [mock] = await dbRows<{ id: string }>("select server_id as id from hdu_servers where code='mock'");
  if (!mock) throw Error('Нет тестового сервера');
  const code = 'r07-' + Date.now();
  const period = '2026-11';
  const route = '/agent/client-care/report?period=' + period;
  const dir = 'tests/fixtures/ret1/P0/month/';
  const [pilot] = await dbRows<{ value: string[] }>("select value from hdc_settings where code='pilot.org_ids'");
  const links = readFileSync(dir + 'links.csv', 'utf8')
    .replaceAll('00000000-0000-4000-8000-000000000001', mock.id)
    .replace(/,000([1-5])/g, ',' + code + '-$1');
  await dbRows(
    `insert into hdu_organizations (name,server_id,external_company_id)
    select 'RET1 '||i,$1,$2||'-'||i from generate_series(1,5) i`,
    [mock.id, code],
  );
  try {
    await dbRows(
      `insert into hdc_settings(code,value)
       select 'pilot.org_ids',jsonb_build_array(org_id) from hdu_organizations
       where server_id=$1 and external_company_id=$2
       on conflict(code) do update set value=hdc_settings.value || excluded.value`,
      [mock.id, code + '-3'],
    );
    // Три разговора с двумя плательщиками. Один контакт позже суток, одна проверка на следующий день.
    await dbRows(
      `with actors as (
        select (select id from auth."user" where email=$3) as specialist,
               (select id from auth."user" where email=$4) as supervisor
      ), cases as (
        insert into hdt_care_cases (org_id,owner_id,status,detected_on,contact_due_on,contacted_on,closed_on,reason_code,outcome_code,version)
        select o.org_id,case when i=2 then supervisor else specialist end,'closed',
          '2026-11-01 09:00+05','2026-11-02 09:00+05',
          case when i=3 then '2026-11-02 11:00+05' else '2026-11-01 11:00+05' end::timestamptz,
          case when i=3 then '2026-11-11 14:00+05' else '2026-11-10 14:00+05' end::timestamptz,
          'service','confirmed',5
        from actors cross join generate_series(1,3) i
        join hdu_organizations o on o.server_id=$1 and o.external_company_id=$2||'-'||i
        returning *
      )
      insert into hdt_care_events(org_id,case_id,actor_id,event_kind,event_on,command_id,payload_hash,details)
      select c.org_id,c.case_id,c.owner_id,e.kind,e.ts,uuidv7(),repeat('0',64),'{}'
      from cases c cross join lateral (values ('contact',c.contacted_on),('done','2026-11-03 12:00+05'::timestamptz),('confirm',c.closed_on)) e(kind,ts)`,
      [mock.id, code, staffAccount('care').email, staffAccount('admin').email],
    );
    await dbRows(
      `insert into hdt_care_reminders(org_id,case_id,recipient_id,reminder_kind,due_on,sent_on)
       select c.org_id,c.case_id,c.owner_id,'risk_task',c.detected_on,c.detected_on from hdt_care_cases c
       join hdu_organizations o using(org_id) where o.server_id=$1 and o.external_company_id like $2`,
      [mock.id, code + '-%'],
    );
    await signInStaff(page, staffAccount('admin'));
    await page.goto('/ru' + route);
    const form = page.locator('form').filter({ has: page.locator('input[name=portfolio]') });
    async function publish(extra: string[] = []) {
      await page.locator('summary').filter({ hasText: 'Загрузить выгрузки' }).click();
      const values = {
        source: code,
        asOf: '2026-12-01',
        rows: String(5 + extra.length),
        linksCount: '5',
        paidOpen: String(4 + extra.length),
        paidClose: '4',
        renewalCount: '3',
      };
      for (const [key, value] of Object.entries(values)) await form.locator('input[name=' + key + ']').fill(value);
      const portfolio = [readFileSync(dir + 'portfolio.csv', 'utf8').trimEnd(), ...extra].join('\n');
      await form
        .locator('input[name=portfolio]')
        .setInputFiles({ name: 'portfolio.csv', mimeType: 'text/csv', buffer: Buffer.from(portfolio) });
      await form
        .locator('input[name=links]')
        .setInputFiles({ name: 'links.csv', mimeType: 'text/csv', buffer: Buffer.from(links) });
      await form.locator('input[name=renewals]').setInputFiles(dir + 'renewals.csv');
      const check = form.getByRole('button', { name: 'Проверить файлы' });
      await check.click();
      await expect(form).toContainText('Сверка прошла');
      if (await form.locator('input[name=reason]').count())
        await form.locator('input[name=reason]').fill('Повтор прогона');
      await form.getByRole('button', { name: /Опубликовать/ }).click();
    }
    await publish();
    await expect(page.locator('main')).toContainText('25,0% · 1 / 4');
    await expect(page.locator('main')).toContainText('66,7% · 2 / 3');
    await expect(page.locator('main')).toContainText('75,0% · 3 / 4');
    await expect(page.locator('main')).toContainText('50,0% · 1 / 2');
    await expect(page.locator('main table')).toContainText(staffAccount('care').name);
    await expect(page.locator('main table')).toContainText(staffAccount('admin').name);
    const main = page.locator('main');
    await page.goto('/ru/agent/client-care/prevention?period=' + period);
    const feed = page.locator('[data-feed]');
    await feed.locator('summary').click();
    await feed.locator('[name=kind]').selectOption('amounts');
    await feed.locator('[name=date]').fill('2026-11-30');
    await feed.locator('[name=source]').fill(code);
    await feed.locator('[name=count]').fill('2');
    await feed.locator('[name=file]').setInputFiles('tests/fixtures/ret1/P1/2026-11-30/amounts.csv');
    await feed.getByRole('button', { name: 'Проверить файл' }).click();
    await feed.getByRole('button', { name: 'Опубликовать срез' }).click();
    await expect(feed).toContainText('Срез опубликован');
    const trends = page.locator('#trends');
    await expect(trends).toContainText('120,25 USD');
    await expect(trends).toContainText('1 500 000,00 UZS');
    await expect(trends).toContainText('Не подтверждена полнота наблюдения');
    await trends.getByText('Проверка прогноза на истории').click();
    await expect(trends).toContainText('Недостаточно полных наблюдений');
    if (process.env.RET1_SCREEN_DIR) await trends.screenshot({ path: process.env.RET1_SCREEN_DIR + '/trends.png' });
    const download = page.waitForEvent('download');
    await trends.getByRole('button', { name: 'Скачать итоги CSV' }).click();
    expect((await download).suggestedFilename()).toBe('retention.csv');
    await page.goto('/ru' + route);
    const risk = main.locator('#risk');
    await expect(risk).toContainText('50,0% · 1 / 2');
    await expect(risk).toContainText('Клиенты с высоким риском');
    await risk.locator('summary').click();
    await expect(risk).toContainText(staffAccount('care').name);
    await expect(risk).toContainText(staffAccount('admin').name);
    await risk.getByRole('link', { name: 'За 30 дней до месяца' }).click();
    await expect(page).toHaveURL(/version=\d+&warnings=prior/);
    // В октябре могут быть предупреждения по организациям вне ноябрьского реестра.
    await expect(risk).toContainText('02.10.2026 - 31.10.2026');
    await expect(risk).not.toContainText('50,0% · 1 / 2');
    await expect(risk.locator('summary')).toHaveCount(0);
    await risk.getByRole('link', { name: 'За месяц' }).click();
    await expect(risk).toContainText('50,0% · 1 / 2');
    await expect(main.getByText('Остались на оплате после контакта', { exact: true }).locator('..')).toContainText(
      '1 / 2',
    );
    await main.getByRole('link', { name: 'Сервис', exact: true }).click();
    await expect(page).toHaveURL(/reason=service/);
    await main.getByRole('link', { name: 'C002', exact: true }).click();
    await expect(main.getByRole('heading', { name: 'C002', exact: true })).toBeVisible();
    await main.getByRole('link', { name: 'К списку ушедших' }).click();
    await expect(page).toHaveURL(/reason=service.*page=1/);
    await page.goto('/ru' + route);
    await main.getByRole('link', { name: 'Разобрать просрочки' }).click();
    await expect(main.getByRole('heading', { name: 'Просрочки по делам' })).toBeVisible();
    await expect(main).toContainText('Просрочка · 2 ч');
    await expect(main).toContainText('Просрочка · 1 дн.');
    await expect(main).toContainText(staffAccount('care').name);
    await main.getByRole('link', { name: 'Только проверки' }).click();
    await expect(page).toHaveURL(/delays=review/);
    await expect(main).not.toContainText('Просрочка · 2 ч');
    await expect(main.getByRole('link', { name: 'C002', exact: true })).toHaveCount(1);
    await page.goto('/ru' + route);
    await page.getByRole('link', { name: 'Ушедшие клиенты' }).click();
    await expect(page.locator('main')).not.toContainText('C001');
    await page.getByRole('link', { name: 'C002', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'C002', exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('Сервис');
    await expect(page.locator('main')).toContainText('2026-11-15');
    const detail = new URL(page.url());
    expect(detail.search).not.toContain('C002');
    await expect(page.locator('main')).toContainText(staffAccount('care').name);
    await expect(page.locator('main')).toContainText('Просрочка · 2 ч');
    await expect(page.locator('main')).toContainText('Просрочка · 1 дн.');
    await expect(page.locator('main')).toContainText('через 26 ч');
    await expect(page.getByRole('link', { name: 'Открыть дело' })).toBeVisible();
    for (const [locale, title] of Object.entries({
      ru: 'Итоги удержания',
      uz: 'Mijozlarni saqlaş natijalari',
      en: 'Retention results',
    })) {
      await page.goto(detail.pathname.replace('/ru/', '/' + locale + '/') + detail.search);
      await expect(page.getByRole('heading', { name: 'C002', exact: true })).toBeVisible();
      await expect(page.locator('main')).not.toContainText('agent.careLoss');
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.setViewportSize({ width: 1366, height: 900 });
      await page.goto('/' + locale + route);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.locator('main')).toContainText('1 / 4');
      await expect(page.locator('main')).not.toContainText('agent.careReport');
      await page.setViewportSize({ width: 390, height: 844 });
      if (locale === 'ru') {
        const cards = main.getByRole('list', { name: 'Действия сотрудников' });
        await expect(cards).toBeVisible();
        const specialist = cards.getByRole('listitem').filter({ hasText: staffAccount('care').name });
        await expect(specialist).toContainText('Разговоры с опозданием');
        await expect(specialist).toContainText('Проверки с опозданием');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.setViewportSize({ width: 1366, height: 900 });
      await expect(main.locator('table')).toBeVisible();
      expect(await main.locator('[data-table-frame]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (process.env.RET1_SCREEN_DIR)
        await page.screenshot({ path: process.env.RET1_SCREEN_DIR + '/report-' + locale + '.png', fullPage: true });
    }
    const denied = await browser.newPage({ storageState: storageStateOf('l1') });
    expect((await denied.goto(detail.href))?.status()).toBe(404);
    expect((await denied.goto('/ru' + route))?.status()).toBe(404);
    await denied.close();

    // Дополняем только синтетическую сверку. Появятся 3 причины, включая уход без установленной причины.
    await page.goto('/ru' + route);
    await publish([
      'C006,1,0,service,outside',
      'C007,1,0,price,outside',
      'C008,1,0,price,outside',
      'C009,1,0,unknown,unresolved',
    ]);
    await expect(main).toContainText('62,5% · 5 / 8');
    await expect(main.getByRole('listitem').filter({ hasText: 'Не установлена' })).toContainText('20,0% · 1 / 5');
    const price = main.getByRole('link', { name: 'Стоимость', exact: true });
    await expect(price.locator('../..')).toContainText('40,0% · 2 / 5');
    await expect(main.getByText('Остались на оплате после контакта', { exact: true }).locator('..')).toContainText(
      '1 / 2',
    );
    await page.goto('/ru' + route);
    if (process.env.RET1_SCREEN_DIR)
      await page.screenshot({ path: process.env.RET1_SCREEN_DIR + '/reasons.png', fullPage: true });
    await price.click();
    await expect(main.getByRole('link', { name: /^C00[78]$/ })).toHaveCount(2);
    await expect(main).not.toContainText('C002');
    await page.goto(detail.href);
    await expect(main.getByRole('heading', { name: 'C002', exact: true })).toBeVisible();
    await expect(main).toContainText('Заменена');
    await page.goto('/ru/agent/client-care/prevention?period=' + period);
    await expect(trends).toContainText(period);
    await expect(trends).not.toContainText('120,25 USD');
  } finally {
    await dbRows(
      `update hdc_settings set value=value - (select org_id::text from hdu_organizations
       where server_id=$1 and external_company_id=$2) where code='pilot.org_ids'`,
      [mock.id, code + '-3'],
    );
    if (!pilot) await dbRows("delete from hdc_settings where code='pilot.org_ids' and value='[]'::jsonb");
    await dbRows(
      'delete from hdt_care_losses where import_id in (select import_id from hdt_care_imports where source=$1)',
      [code],
    );
    await dbRows(
      'delete from hdt_care_outcomes where import_id in (select import_id from hdt_care_imports where source=$1)',
      [code],
    );
    await dbRows('delete from hdt_care_feeds where source=$1', [code]);
    await dbRows('delete from hdt_care_imports where source=$1', [code]);
    for (const table of ['hdt_care_reminders', 'hdt_care_events', 'hdt_care_cases']) {
      await dbRows(
        `delete from ${table} where org_id in (select org_id from hdu_organizations where server_id=$1 and external_company_id like $2)`,
        [mock.id, code + '-%'],
      );
    }
    await dbRows('delete from hdu_organizations where server_id=$1 and external_company_id like $2', [
      mock.id,
      code + '-%',
    ]);
  }
});
