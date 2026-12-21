import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

test('RET1. Предпросмотр, контроль числа строк, дневная выгрузка и рабочий список', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(100_000);
  const [mock] = await dbRows<{ id: string }>("select server_id as id from hdu_servers where code='mock'");
  const code = 'Daryo-' + Date.now().toString().slice(-7);
  const [org] = await dbRows<{id: string}>(
    'insert into hdu_organizations(name, server_id, external_company_id) values ($1,$2,$1) returning org_id as id',
    [code, mock!.id],
  );
  const [pilot] = await dbRows("select 1 from hdc_settings where code='pilot.org_ids'");
  try {
    await dbRows(`insert into hdc_settings(code,value) values ('pilot.org_ids',jsonb_build_array($1::text))
      on conflict(code) do update set value=hdc_settings.value || excluded.value`, [org!.id]);
    await signInStaff(page, staffAccount('admin'));
    const root = '/agent/client-care';
    await page.goto('/ru' + root + '/preview');
    await expect(page.getByRole('main')).toContainText(code);
    await expect(page.locator('[data-care-control]')).toContainText('Контроль данных и заданий');
    await page.goto('/ru' + root + '/prevention');
    const form = page.locator('[data-feed]');
    await form.locator('summary').focus();
    await page.keyboard.press('Enter');
    await form.locator('[name=date]').fill(new Date(Date.now() - 19 * 3600_000).toISOString().slice(0, 10));
    await form.locator('[name=source]').fill(code);
    await form.locator('[name=count]').fill('2');
    await form.locator('[name=file]').setInputFiles({ name: 'usage.csv', mimeType: 'text/csv',
      buffer: Buffer.from('server_id,external_company_id,plan_key,seats,is_paid,last_login_on,observed_from,coverage\n' +
        mock!.id + ',' + code + ',standard,55,1,,2026-01-01T00:00:00+05:00,full') });
    await form.getByRole('button', {name:'Проверить файл'}).click();
    await expect(form.getByRole('alert')).toContainText('rows');
    await form.locator('[name=count]').fill('1');
    await form.getByRole('button', {name:'Проверить файл'}).click();
    await form.getByRole('button', {name:'Опубликовать срез'}).click();
    await expect(form).toContainText('Срез опубликован');
    const [source] = await dbRows<{ available: boolean }>("select to_regclass('public.hdt_repeat_reviews') is not null as available");
    await page.goto('/ru' + root + '/prevention?view=repeat');
    const repeats = page.locator('a[href*="view=repeat"]').first();
    await expect(repeats).toContainText('Повторы за 30 дней');
    if (!source!.available) {
      await expect(repeats).toContainText('Нет данных');
      await expect(page.getByText('Источник подтверждённых повторов пока не подключён.')).toBeVisible();
    }
    for (const locale of ['ru','uz','en']) {
      await page.goto('/' + locale + root + '/prevention');
      await page.setViewportSize({ width: 390, height: 844 });
      const card = page.locator('#org-' + org!.id);
      await expect(card).toContainText(code);
      await expect(card).toContainText('55');
      await card.locator('summary').click();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      if (process.env.RET1_SCREEN_DIR && locale === 'ru')
        await page.screenshot({ path: process.env.RET1_SCREEN_DIR + '/prevention-mobile.png', fullPage: true });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  } finally {
    await dbRows("delete from hdt_care_feeds where source=$1", [code]);
    await dbRows("update hdc_settings set value=value - $1::text where code='pilot.org_ids'", [org!.id]);
    if (!pilot) await dbRows("delete from hdc_settings where code='pilot.org_ids' and value='[]'::jsonb");
    await dbRows('delete from hdu_organizations where org_id=$1', [org!.id]);
  }
});
