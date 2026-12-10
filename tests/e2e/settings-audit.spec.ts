import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Журнал аудита в разделе "Настройки" (FR-ADM-07) и настройки организации на её карточке (FR-ADM-02).

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');

/** Новая компания клиента: организация появляется при первом входе. */
async function newCompany(page: Page): Promise<string> {
  const sub = uniqueSub();
  const company = `Аудит ${sub}`;
  await withOwnAddress(page);
  await signInAsCustom(page, { sub, name: `Клиент ${sub}`, company_id: `a${sub}`, company_name: company });
  return company;
}

/** Запись журнала об изменении категории организации: поле словами интерфейса и имя сотрудника care. */
async function checkAuditRow(page: Page, company: string): Promise<void> {
  await page.goto('/ru/agent/settings');
  await page.getByRole('navigation', { name: 'Разделы настроек' }).getByRole('link', { name: 'Журнал аудита' }).click();
  await page.getByLabel('Действие').selectOption('org.updated');
  await page.getByRole('button', { name: 'Показать' }).click();
  const row = page.getByRole('row', { name: new RegExp(company) }).first();
  // Поле словами интерфейса, а не кодом (проверка main, Q14).
  await expect(row).toContainText('Категория клиента');
  await expect(row).toContainText('B');
  await expect(row).toContainText(staffAccount('care').name);
  await expect(main(page).getByRole('button', { name: /Удалить|Изменить/ })).toHaveCount(0);
}

// AI-обработку с M9 включают отметкой согласия: tests/e2e/org-ai-consent.spec.ts.
test('care меняет категорию, администратор видит это в журнале текстом', async ({ page, browser }) => {
  const clientContext = await browser.newContext();
  const company = await newCompany(await clientContext.newPage());
  await clientContext.close();

  // Категорию меняет только свежий вход (requireOrgManager в hdu/api/orgs.ts): care входит заново.
  await signInStaff(page, staffAccount('care'));
  await page.goto('/ru/agent/organizations');
  await page.getByRole('main').getByLabel('Поиск').fill(company);
  await page.getByRole('button', { name: 'Найти' }).click();
  await page.getByRole('link', { name: company }).click();
  await page.locator('[data-tab="settings"]').click();
  await page.getByLabel('Категория клиента').selectOption('B');
  await page.getByRole('button', { name: 'Сохранить настройки' }).click();
  await expect(main(page).getByRole('status')).toContainText('Сохранено');
  await expect(page.getByLabel('Категория клиента')).toHaveValue('B');

  // Журнал только читается: администратор из сохранённой сессии в своём окне, без второго входа в этом тесте.
  const adminContext = await browser.newContext({ storageState: storageStateOf('admin') });
  const admin = await adminContext.newPage();
  await checkAuditRow(admin, company);
  await adminContext.close();
});

test.describe('care из сохранённой сессии', () => {
  test.use({ storageState: storageStateOf('care') });

  test('журнал открывает только администратор', async ({ page }) => {
    expect((await page.goto('/ru/agent/settings/audit'))!.status()).toBe(404);
  });
});
