import { afterEach, beforeEach, expect, test } from 'vitest';
import { linkOrgBilling, orgBillingView, refreshOrgBilling, searchBillingInstances, syncOrgBilling, unlinkOrgBilling } from '@/modules/hdu/api';
import { MemoryBilling, setBillingForTests } from '@/modules/hdu/billing';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Лицензия из биллинга Smartup на карточке организации (план INT1, шаг INT1-2; решения 0430, 0433). Биллинг подменён
// заглушкой MemoryBilling: сеть не нужна. Проверяется: права (Customer Care и администратор ведут привязку, L1 только
// читает), одна установка на одну организацию, журнал в той же транзакции, сбой Smartup кодом в строке, ночная сверка.

let f: Fixture;
let billing: MemoryBilling;
let instanceId: number;

beforeEach(async () => {
  f = await seedTwoOrgs();
  billing = new MemoryBilling();
  instanceId = 2_000_000 + Math.floor(Math.random() * 1e9);
  billing.add({
    instanceId,
    name: `Установка ${instanceId}`,
    tin: '301234567',
    versionName: '5.12',
    licenceEndOn: '2027-03-31',
    clientPersonId: 77,
    licences: [{ name: 'Базовый пользователь', kind: 'Лицензия', quantity: 5, state: 'A' }],
  });
  setBillingForTests(billing);
});

afterEach(() => setBillingForTests(null));

const audit = async (action: string, orgId: string) =>
  (await pools.root.query(`select diff from hdc_audit_log where action = $1 and object_id = $2 order by created_on`, [action, orgId])).rows as { diff: Record<string, unknown> }[];

test('Customer Care находит установку, привязывает, обновляет и снимает привязку; всё в журнале', async () => {
  const care = staffCtx(f.care);
  const found = await searchBillingInstances(care, { query: 'Установка' });
  const mine = found.find((i) => i.instanceId === instanceId);
  expect(mine).toMatchObject({ linkedOrgId: null, tin: '301234567' });

  await linkOrgBilling(care, { orgId: f.orgA.orgId, instanceId });
  const view = await orgBillingView(care, f.orgA.orgId);
  expect(view.enabled).toBe(true);
  expect(view.canManage).toBe(true);
  expect(view.link).toMatchObject({ instanceId, versionName: '5.12', licenceEndOn: '2027-03-31', clientPersonId: 77, syncError: null });
  expect(view.link?.licences).toEqual([{ name: 'Базовый пользователь', kind: 'Лицензия', quantity: 5, state: 'A' }]);
  expect(await audit('org.billing_linked', f.orgA.orgId)).toHaveLength(1);

  // Повторный поиск показывает, что установка уже у этой организации.
  expect((await searchBillingInstances(care, { query: 'Установка' })).find((i) => i.instanceId === instanceId)?.linkedOrgId).toBe(f.orgA.orgId);

  billing.instances.get(instanceId)!.versionName = '5.13';
  await refreshOrgBilling(care, f.orgA.orgId);
  expect((await orgBillingView(care, f.orgA.orgId)).link?.versionName).toBe('5.13');

  await unlinkOrgBilling(care, f.orgA.orgId);
  expect((await orgBillingView(care, f.orgA.orgId)).link).toBeNull();
  expect(await audit('org.billing_unlinked', f.orgA.orgId)).toEqual([{ diff: { instanceId } }]);
});

test('L1 видит снимок, но не ищет и не привязывает; клиент строки не видит', async () => {
  await linkOrgBilling(staffCtx(f.care), { orgId: f.orgA.orgId, instanceId });
  const l1 = staffCtx(f.l1);
  const view = await orgBillingView(l1, f.orgA.orgId);
  expect(view.canManage).toBe(false);
  expect(view.link?.instanceId).toBe(instanceId);
  await expect(searchBillingInstances(l1, { query: 'Установка' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(linkOrgBilling(l1, { orgId: f.orgB.orgId, instanceId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(unlinkOrgBilling(l1, f.orgA.orgId)).rejects.toMatchObject({ code: 'forbidden' });
  // Клиент и AI-сотрудник не видят строк: это проверяет реестр изоляции (tables.ts, client: 'none').
});

test('одна установка на одну организацию; повторная привязка без снятия запрещена', async () => {
  const care = staffCtx(f.care);
  await linkOrgBilling(care, { orgId: f.orgA.orgId, instanceId });
  await expect(linkOrgBilling(care, { orgId: f.orgB.orgId, instanceId })).rejects.toMatchObject({ code: 'billing_taken' });
  const other = billing.add({ instanceId: instanceId + 1, name: 'Другая установка' });
  await expect(linkOrgBilling(care, { orgId: f.orgA.orgId, instanceId: other.instanceId })).rejects.toMatchObject({ code: 'billing_taken' });
  await expect(linkOrgBilling(care, { orgId: f.orgB.orgId, instanceId: 999_999_999_999 })).rejects.toMatchObject({ code: 'not_found' });
  await expect(linkOrgBilling(care, { orgId: f.orgB.orgId, instanceId: -1 })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('сбой Smartup: понятная ошибка, код в строке, снимок не стёрт; ночная сверка восстанавливает', async () => {
  const care = staffCtx(f.care);
  await linkOrgBilling(care, { orgId: f.orgA.orgId, instanceId });
  billing.failWith = 'unavailable';
  await expect(refreshOrgBilling(care, f.orgA.orgId)).rejects.toMatchObject({ code: 'billing_unavailable' });
  const failed = (await orgBillingView(care, f.orgA.orgId)).link;
  expect(failed).toMatchObject({ syncError: 'unavailable', versionName: '5.12' });
  await expect(searchBillingInstances(care, { query: 'Установка' })).rejects.toMatchObject({ code: 'billing_unavailable' });

  billing.failWith = null;
  billing.instances.get(instanceId)!.versionName = '5.14';
  const result = await syncOrgBilling();
  expect(result.synced).toBeGreaterThanOrEqual(1);
  expect((await orgBillingView(care, f.orgA.orgId)).link).toMatchObject({ syncError: null, versionName: '5.14' });
});

test('без адреса и токена Smartup биллинг выключен и не делает запросов', async () => {
  setBillingForTests(null);
  const care = staffCtx(f.care);
  const view = await orgBillingView(care, f.orgA.orgId);
  expect(view.enabled).toBe(false);
  await expect(searchBillingInstances(care, { query: 'Установка' })).rejects.toMatchObject({ code: 'billing_unavailable' });
  expect(await syncOrgBilling()).toEqual({ synced: 0, failed: 0 });
  expect(billing.calls).toHaveLength(0);
});
