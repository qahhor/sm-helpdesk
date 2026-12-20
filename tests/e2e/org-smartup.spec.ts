import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Справка под клиента (план EXT1-4, шаг 4a, KX-1; решение 0344). Customer Care отмечает на карточке организации модули
// и версию Smartup, видит подсказку модулей из обращений; изменение пишется в журнал. Форма доступна на 360 px.

test('care задаёт модули и версию Smartup организации на карточке; подсказка; журнал', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'карточка организации проверяется на телефоне и ноутбуке');
  const sub = uniqueSub();
  const companyId = `smartup${sub}`;
  const clientContext = await browser.newContext();
  await signInAsCustom(await clientContext.newPage(), { sub, name: `Клиент ${sub}`, company_id: companyId, company_name: `Smartup клиента ${sub}` });
  await clientContext.close();
  const [org] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where external_company_id = $1`, [companyId]);
  // Выбор одного из двух модулей не зависит от того, какие сценарии уже запустились в соседних браузерах.
  const modules = await dbRows<{ module_id: string; name: string }>(
    `insert into hdr_product_modules (code, name)
     select 'orgcard_' || $1::text || '_' || n, jsonb_build_object('ru', 'Модуль ' || $1::text || ' ' || n)
       from generate_series(1, 2) as n returning module_id, name->>'ru' as name`,
    [sub],
  );
  expect(modules.length).toBe(2);
  await signInStaff(page, staffAccount('care'));
  await page.goto(`/ru/agent/organizations/${org!.org_id}?tab=settings`);
  const card = page.getByTestId('org-smartup-card');
  await expect(card.getByRole('heading', { name: 'Smartup клиента' })).toBeVisible();
  // У новой организации обращений с модулем нет: подсказка так и говорит (содержание подсказки: интеграционный тест).
  await expect(card.getByTestId('org-smartup-hint')).toContainText('За 180 дней');
  await card.getByRole('checkbox', { name: modules[0]!.name, exact: true }).check();
  await card.getByLabel('Версия Smartup').fill('5.12');
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="org-smartup-card"]').analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('Модули и версия Smartup сохранены.');
  await expect(page.getByTestId('org-smartup-card').getByRole('checkbox', { name: modules[0]!.name, exact: true })).toBeChecked();
  await expect(page.getByTestId('org-smartup-card').getByLabel('Версия Smartup')).toHaveValue('5.12');

  const [saved] = await dbRows<{ smartup_module_ids: string[]; smartup_version: string }>(`select smartup_module_ids, smartup_version from hdu_organizations where org_id = $1`, [org!.org_id]);
  expect(saved).toEqual({ smartup_module_ids: [modules[0]!.module_id], smartup_version: '5.12' });
  expect(await dbRows(`select diff from hdc_audit_log where action = 'org.smartup_saved' and object_id = $1`, [org!.org_id])).toEqual([
    { diff: { added: [modules[0]!.module_id], removed: [], version: { from: null, to: '5.12' } } },
  ]);
});
