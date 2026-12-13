import { afterEach, beforeEach, expect, test } from 'vitest';
import { linkOrgBilling, orgClientTasks } from '@/modules/hdu/api';
import { MemoryBilling, MemoryTasks, setBillingForTests, setTasksForTests } from '@/modules/hdu/billing';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Вкладка "Задачи Smartup" (план INT1, шаг INT1-3, решение 0434): клиент Smartup берётся из снимка биллинга, а не из
// запроса; сбой Smartup не роняет карточку; без подключения запросов нет. Smartup подменён заглушками.

let f: Fixture;
let billing: MemoryBilling;
let tasks: MemoryTasks;
let instanceId: number;
const NOW = new Date('2026-12-12T10:00:00Z');

beforeEach(async () => {
  f = await seedTwoOrgs();
  billing = new MemoryBilling();
  tasks = new MemoryTasks();
  instanceId = 4_000_000 + Math.floor(Math.random() * 1e9);
  billing.add({ instanceId, name: `Установка ${instanceId}`, clientPersonId: 77 });
  tasks.byClient.set(77, [
    { taskId: 1, taskNo: 'T-1', title: 'Открытая', statusName: 'В работе', priorityName: null, deadlineOn: '2026-12-01', isOverdue: true, isClosed: false, createdOn: '2026-11-20', resolvedOn: null },
    { taskId: 2, taskNo: 'T-2', title: 'Скрытая', statusName: 'Новая', priorityName: null, deadlineOn: null, isOverdue: false, isClosed: false, createdOn: '2026-11-20', resolvedOn: null },
  ]);
  tasks.confidential.add(2);
  setBillingForTests(billing);
  setTasksForTests(tasks);
  await pools.root.query(`delete from hdc_rate_limits where code like 'billing-lookup:user:%'`);
});

afterEach(() => {
  setBillingForTests(null);
  setTasksForTests(null);
});

test('без привязки задачи не запрашиваются; после привязки L1 видит задачи клиента без конфиденциальных', async () => {
  const l1 = staffCtx(f.l1);
  expect(await orgClientTasks(l1, f.orgA.orgId, NOW)).toEqual({ state: 'not_linked' });
  expect(tasks.calls).toEqual([]);
  await linkOrgBilling(staffCtx(f.care), { orgId: f.orgA.orgId, instanceId });
  const result = await orgClientTasks(l1, f.orgA.orgId, NOW);
  expect(result).toMatchObject({ state: 'ok', open: 1, overdue: 1 });
  expect(result.state === 'ok' && result.tasks.map((task) => task.title)).toEqual(['Открытая']);
  expect(tasks.calls).toEqual([77]);
});

test('сбой Smartup: состояние unavailable; клиента у установки нет: no_client; без подключения: disabled', async () => {
  await linkOrgBilling(staffCtx(f.care), { orgId: f.orgA.orgId, instanceId });
  tasks.failWith = 'unavailable';
  expect(await orgClientTasks(staffCtx(f.care), f.orgA.orgId, NOW)).toEqual({ state: 'unavailable' });
  await pools.root.query(`update hdu_org_billing set client_person_id = null where org_id = $1`, [f.orgA.orgId]);
  expect(await orgClientTasks(staffCtx(f.care), f.orgA.orgId, NOW)).toEqual({ state: 'no_client' });
  setTasksForTests(null);
  expect(await orgClientTasks(staffCtx(f.care), f.orgA.orgId, NOW)).toEqual({ state: 'disabled' });
});

test('чужой или неверный адрес организации: not_found и invalid_input', async () => {
  await expect(orgClientTasks(staffCtx(f.l1), '00000000-0000-7000-8000-000000000000', NOW)).rejects.toMatchObject({ code: 'not_found' });
  await expect(orgClientTasks(staffCtx(f.l1), 'x', NOW)).rejects.toMatchObject({ code: 'invalid_input' });
});
