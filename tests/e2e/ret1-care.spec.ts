import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('care') });

test('RET1. Сигнал, взятие в работу, разговор и проверка результата', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const codes = ['care.pilot'];
  // Отчёт по удержанию может проверяться одновременно на другой организации.
  const [pilot] = await dbRows("select 1 from hdc_settings where code='pilot.org_ids'");
  const previous = await dbRows<{ code: string; value: unknown }>(
    'select code, value from hdc_settings where code = any($1)',
    [codes],
  );
  const companyId = String(Date.now());
  const [org] = await dbRows<{ org_id: string }>(
    `insert into hdu_organizations (name, server_id, external_company_id)
    values ($1, (select server_id from hdu_servers where code='mock'), $2) returning org_id`,
    ['RET1 Trade', companyId],
  );
  if (!org) throw new Error('RET1: организация не создана');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text());
  });
  try {
    await dbRows(
      `insert into hdc_settings(code,value) values
      ('pilot.org_ids', $1::jsonb),
      ('care.pilot','{"enabled":true,"ownerId":null}'::jsonb)
      on conflict (code) do update set value=case when excluded.code='pilot.org_ids'
        then hdc_settings.value || excluded.value else excluded.value end`,
      [JSON.stringify([org.org_id])],
    );
    const path = '/ru/agent/client-care';
    const restricted = await browser.newPage({ storageState: storageStateOf('l1') });
    try {
      await restricted.goto(path);
      await expect(restricted.getByRole('heading', { name: 'Удержание клиентов' })).toHaveCount(0);
      await expect(restricted.locator('main')).not.toContainText('RET1 Trade');
      await restricted.goto(path + '/preview');
      await expect(restricted.locator('[data-care-control]')).toHaveCount(0);
      await expect(restricted.locator('main')).not.toContainText('RET1 Trade');
    } finally {
      await restricted.close();
    }
    await page.goto('/ru/agent/metrics/clients');
    await page.getByRole('main').getByRole('link', { name: 'Удержание клиентов' }).click();
    await expect(page.getByRole('heading', { name: 'Удержание клиентов' })).toBeVisible();
    await page.getByText('Добавить сигнал', { exact: true }).first().click();
    await test.step('p022. Удержание ищет название по словам, номер компании остаётся точным', async () => {
      const form = page.locator('form[data-open]');
      const search = form.getByRole('searchbox');
      const select = form.locator('select[name=orgId]');
      const option = select.locator(`option[value="${org.org_id}"]`);
      await search.fill('екфву RET1');
      await expect(option).toHaveCount(1);
      await expect(select).toHaveValue('');
      await search.fill(companyId + '0');
      await expect(option).toHaveCount(0);
      await search.fill(companyId);
      await expect(option).toHaveCount(1);
      await search.clear();
      await expect(option).toHaveCount(1);
    });
    await page.locator('form[data-open] select[name=orgId]').selectOption({ label: 'RET1 Trade' });
    await page.locator('form[data-open] textarea').fill('Клиент хочет прекратить договор');
    await page.locator('form[data-open] button').click();
    await expect(page.getByRole('heading', { name: 'RET1 Trade' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Высокий риск ухода');
    await expect(page.getByRole('main')).toContainText('Клиент сообщил о намерении уйти');
    const admin = await browser.newPage({ storageState: storageStateOf('admin') });
    try {
      await admin.goto('/ru/agent/notifications');
      const notice = admin
        .getByRole('main')
        .getByRole('link', { name: /Высокий риск ухода\. Назначьте ответственного/ });
      await notice.first().click();
      // Отметку об успешном сохранении видит только автор действия.
      const task = new URL(page.url());
      task.searchParams.delete('saved');
      await expect(admin).toHaveURL(task.href);
      await expect(admin.getByRole('heading', { name: 'RET1 Trade' })).toBeVisible();
    } finally {
      await admin.close();
    }
    await page.goto(path + '?ownerId=free&q=' + companyId);
    await page.getByRole('main').getByRole('link', { name: 'RET1 Trade', exact: true }).click();
    await page.getByRole('button', { name: 'Взять дело' }).click();
    const attempt = page.locator('form[data-kind=attempt]');
    await page.getByText('Нет ответа', { exact: true }).first().click();
    await attempt.locator('[data-preset="1"]').click();
    await expect(attempt.locator('[name=nextOn]')).not.toHaveValue('');
    await attempt.getByRole('button', { name: 'Нет ответа', exact: true }).click();
    await expect(page.locator('[data-care-history]')).toContainText('Попытка без ответа');
    const contact = page.locator('form[data-kind=contact]');
    await contact.locator('textarea').fill('Вместе проверить обмен заказами');
    await contact.locator('input[name=nextOn]').fill('2099-06-30T12:00');
    await contact.locator('button[type=submit]').click();
    const done = page.locator('form[data-kind=done]');
    await done.locator('textarea').fill('Обмен восстановлен');
    await done.locator('button').click();
    await expect(page.locator('main')).toContainText('Обмен восстановлен');
    await expect(page.locator('form[data-kind=confirm]')).toHaveCount(0);
    await expect(page.locator('nextjs-portal')).toHaveCount(0);
    const capture = async (file: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.RET1_SCREEN_DIR) {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.screenshot({ path: `${process.env.RET1_SCREEN_DIR}/${file}.png`, animations: 'disabled' });
      }
    };
    await capture('case');
    await page.goto(path + '?q=ret1&status=review');
    const result = page.getByRole('main').getByRole('link', { name: 'RET1 Trade', exact: true });
    await result.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-care-history]')).toContainText('Обмен восстановлен');
    await page.getByRole('main').getByRole('link', { name: 'Удержание клиентов', exact: true }).click();
    const search = page.getByRole('main').getByRole('searchbox');
    await expect(search).toHaveValue('ret1');
    await search.fill('missing-ret1-organization');
    await search.press('Enter');
    await expect(page.getByRole('main')).toContainText('Нет дел по этим условиям');
    await page.goto(path + '?q=ret1');
    await result.click();
    await page.getByRole('main').getByRole('link', { name: 'Организация', exact: true }).click();
    await page.locator('[data-tab=clientCare]').click();
    await expect(page).toHaveURL(new RegExp('client-care[?]orgId=' + org.org_id));
    await page.getByLabel('Мои дела').check();
    await page.getByLabel('Высокий риск ухода').check();
    await page.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(page).toHaveURL(/mine=1/);
    await expect(page).toHaveURL(/risk=1/);
    await expect(page.locator('main')).toContainText('Проверить');
    await expect(page.locator('main').getByRole('link', { name: 'RET1 Trade' })).toBeVisible();
    await capture('queue');
    await page.setViewportSize({ width: 390, height: 844 });
    await capture('mobile');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: 'RET1 Trade' })).toBeInViewport();
    await expect(main.getByText('Высокий приоритет')).toBeInViewport();
    const filters = main.locator('details').filter({ has: page.locator('select[name=category]') });
    await expect(filters.locator('select[name=orgId]')).toBeHidden();
    await filters.locator('summary').click();
    await expect(filters.locator('select[name=orgId]')).toHaveValue(org.org_id);
    await filters.locator('summary').click();
    await page.getByLabel('Просрочено').check();
    await page.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(page.locator('main')).toContainText('Нет дел по этим условиям');
    for (const locale of ['uz', 'en']) {
      await page.goto('/' + locale + '/agent/client-care');
      await expect(page.locator('main')).toContainText('RET1 Trade');
      await expect(page.locator('main')).not.toContainText('agent.clientCare');
    }
    expect(errors).toEqual([]);
  } finally {
    await dbRows("update hdc_settings set value=value - $1::text where code='pilot.org_ids'", [org.org_id]);
    if (!pilot) await dbRows("delete from hdc_settings where code='pilot.org_ids' and value='[]'::jsonb");
    await dbRows('delete from hdc_settings where code = any($1)', [codes]);
    await dbRows(
      `delete from hdn_notifications where kind='care_reminder'
      and payload->>'caseId' in (select case_id::text from hdt_care_cases where org_id=$1)`,
      [org.org_id],
    );
    await dbRows('delete from hdt_care_reminders where org_id=$1', [org.org_id]);
    await dbRows('delete from hdt_care_events where org_id=$1', [org.org_id]);
    await dbRows('delete from hdt_care_signals where org_id=$1', [org.org_id]);
    await dbRows('delete from hdt_care_cases where org_id=$1', [org.org_id]);
    for (const row of previous)
      await dbRows('insert into hdc_settings(code,value) values ($1,$2::jsonb)', [row.code, JSON.stringify(row.value)]);
  }
});
