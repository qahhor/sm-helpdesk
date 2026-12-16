import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';

// Лицензия Smartup на карточке организации (план INT1, шаг INT1-2, решение 0433). На стенде браузерных тестов адреса и
// токена сервера MCP Smartup нет: без привязки карточка пишет "не подключён", снимок из базы показывается всё равно,
// Customer Care снимает привязку с записью в журнал, первая линия только читает. Проверяется на ноутбуке.

// Тесты берут одну и ту же свободную организацию: по очереди, иначе снимок одного виден другому.
test.describe.configure({ mode: 'serial' });

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const card = (page: Page) => page.getByTestId('org-billing');

/** Клиентская организация без привязки к биллингу. */
async function freeOrg(): Promise<string> {
  const [org] = await dbRows<{ org_id: string }>(
    `select org_id from hdu_organizations o where kind = 'client' and not exists (select 1 from hdu_org_billing b where b.org_id = o.org_id) order by created_on limit 1`,
  );
  return org!.org_id;
}

/** Снимок установки прямо в базе: как после привязки при подключённом биллинге. */
async function linkedOrg(): Promise<{ orgId: string; instanceId: number }> {
  const orgId = await freeOrg();
  const instanceId = 3_000_000 + Math.floor(Math.random() * 1e9);
  await dbRows(
    `insert into hdu_org_billing (org_id, instance_id, linked_by, instance_name, state_name, version_name, licence_end_on, server_online, licences, synced_on)
     select $1, $2, id, 'Установка e2e', 'Активный', '5.12', '2027-03-31', true, '[{"name": "Базовый пользователь", "kind": "Лицензия", "quantity": 5, "state": "A"}]', now()
     from auth."user" where email = $3`,
    [orgId, instanceId, staffAccount('care').email],
  );
  return { orgId, instanceId };
}

test.describe('Customer Care', () => {
  test.use({ storageState: storageStateOf('care') });

  test('без привязки и без подключения: понятная строка, поиска нет', async ({ page }) => {
    await page.goto(`/ru/agent/organizations/${await freeOrg()}?tab=settings`);
    await expect(card(page).getByRole('heading', { name: 'Лицензия Smartup' })).toBeVisible();
    await expect(card(page)).toContainText('Биллинг Smartup не подключён');
    await expect(card(page).getByRole('search')).toHaveCount(0);
  });

  test('снимок виден на вкладке и в сведениях; привязку можно снять, запись в журнале', async ({ page }) => {
    const { orgId, instanceId } = await linkedOrg();
    await page.goto(`/ru/agent/organizations/${orgId}?tab=settings`);
    await expect(card(page)).toContainText('Установка e2e');
    await expect(card(page).getByTestId('org-billing-end')).toHaveText('31.03.2027');
    await expect(card(page).getByTestId('org-billing-licences')).toContainText('Базовый пользователь');
    await expect(card(page).getByTestId('org-billing-licences')).toContainText('5 шт.');
    await expect(page.getByTestId('org-licence-end')).toHaveText('31.03.2027');
    // Биллинг не подключён: обновлять нечем, снять привязку можно.
    await expect(card(page).getByRole('button', { name: 'Обновить' })).toHaveCount(0);
    const axe = await new AxeBuilder({ page }).include('[data-testid="org-billing"]').analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    await card(page).getByRole('button', { name: 'Снять привязку' }).click();
    // Подтверждение с названием установки (HDT2, И22): первое нажатие только спрашивает.
    await expect(card(page).getByTestId('confirm-submit')).toContainText('Снять привязку к установке Установка e2e?');
    await card(page).getByTestId('confirm-submit').getByRole('button', { name: 'Снять привязку' }).click();
    await expect(page.getByRole('main').getByRole('status')).toContainText('Привязка снята.');
    // Итог получает фокус (HDT2, И18).
    await expect(page.locator('[data-focus-notice]')).toBeFocused();
    await expect(card(page)).toContainText('Биллинг Smartup не подключён');
    // Прежние прогоны оставляют записи на той же организации: ищется запись именно этой установки.
    expect(await dbRows(`select diff from hdc_audit_log where action = 'org.billing_unlinked' and object_id = $1 and diff->>'instanceId' = $2`, [orgId, String(instanceId)])).toEqual([{ diff: { instanceId } }]);
  });
});

test.describe('вкладка "Задачи Smartup"', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('без подключения Smartup: строка "не подключён", карточка работает (INT1-3)', async ({ page }) => {
    await page.goto(`/ru/agent/organizations/${await freeOrg()}`);
    await page.getByRole('main').getByRole('navigation', { name: 'Разделы карточки организации' }).getByRole('link', { name: 'Задачи Smartup' }).click();
    await expect(page).toHaveURL(/\?tab=smartup$/);
    await expect(page.getByTestId('org-smartup-tasks')).toHaveAttribute('data-state', 'disabled');
    await expect(page.getByTestId('org-smartup-tasks')).toContainText('Таск-менеджер Smartup не подключён');
  });
});

test.describe('первая линия', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('видит снимок без кнопок', async ({ page }) => {
    const { orgId } = await linkedOrg();
    await page.goto(`/ru/agent/organizations/${orgId}?tab=settings`);
    await expect(card(page)).toContainText('Установка e2e');
    await expect(card(page).getByRole('button')).toHaveCount(0);
    await dbRows(`delete from hdu_org_billing where org_id = $1`, [orgId]);
  });
});
