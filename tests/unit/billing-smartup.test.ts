import { expect, test } from 'vitest';
import { BillingUnavailableError, createSmartupBilling } from '@/modules/hdu/billing/smartup';
import { McpToolError, McpUnavailableError, type McpCaller } from '@/modules/hdc/api/mcp-client';

// Биллинг Smartup через сервер MCP (план INT1, шаг INT1-2, решение 0433): какие инструменты и маршруты вызываются,
// как разбираются строки, что из ответа отбрасывается (цены, суммы, долг). Сеть подменена вызовами инструментов.

type Call = { name: string; args: Record<string, unknown> };

function caller(answer: (call: Call) => unknown): { mcp: McpCaller; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    mcp: {
      async callTool(name, args) {
        calls.push({ name, args });
        return answer({ name, args });
      },
    },
  };
}

const LIST_COLUMNS = ['instance_id', 'name', 'instance_code', 'state_name', 'category_name', 'responsible_person_name', 'sales_manager_person_name', 'monthly_amount', 'debt', 'last_licence_end_date'];

test('поиск по названию: маршрут списка установок, фильтр search, без денег в ответе', async () => {
  const { mcp, calls } = caller(() => ({
    columns: [...LIST_COLUMNS, 'responsible_person_tin', 'url'],
    rows: [[1506, 'Тестовая установка', '1538-0324', 'Активный', 'B', 'ООО Тест', 'Продавец', 1000000, 50000, '2027-03-31', '301234567', 'https://test.smartup.online/']],
    total: 1,
  }));
  const found = await createSmartupBilling(mcp).search('Тестовая');
  expect(calls).toEqual([
    {
      name: 'billing_list',
      args: { route: '/billing/bln/instance_list:table', filters: [{ field: 'name', op: 'search', value: 'Тестовая' }], extra_columns: ['responsible_person_tin', 'url'], limit: 20 },
    },
  ]);
  expect(found).toEqual([{ instanceId: 1506, name: 'Тестовая установка', code: '1538-0324', stateName: 'Активный', categoryName: 'B', tin: '301234567', url: 'https://test.smartup.online/', licenceEndOn: '2027-03-31' }]);
  expect(JSON.stringify(found)).not.toContain('1000000');
  expect(JSON.stringify(found)).not.toContain('50000');
});

test('поиск по ИНН: точное совпадение ИНН ответственного', async () => {
  const { mcp, calls } = caller(() => ({ columns: LIST_COLUMNS, rows: [], total: 0 }));
  await expect(createSmartupBilling(mcp).search(' 301234567 ')).resolves.toEqual([]);
  expect(calls[0]!.args.filters).toEqual([{ field: 'responsible_person_tin', op: '=', value: '301234567' }]);
  // Короткий запрос не уходит в Smartup.
  await expect(createSmartupBilling(mcp).search('a')).resolves.toEqual([]);
  expect(calls).toHaveLength(1);
});

test('чтение установки: строка списка и карточка, лицензии без цен, дата в двух видах', async () => {
  const { mcp, calls } = caller((call) =>
    call.name === 'billing_list'
      ? {
          columns: [...LIST_COLUMNS, 'responsible_person_id', 'responsible_person_tin', 'url', 'version_name', 'server_online', 'onboarding_manager_person_name', 'responsible_manager_name', 'state', 'activity_type_names'],
          rows: [[1506, 'Тест', '1538', 'Активный', 'A', 'ООО Тест', 'Продавец', 1, 2, '31.03.2027', 43566, '301234567', 'https://t.smartup.online/', 'Smartup 5', 'Y', 'Внедренец', 'Ответственный', 'A', '#FMCG']],
          total: 1,
        }
      : { route: '/billing/bln/instance_view:model', result: { instance_id: 1506, licenses: [[961, 'Базовый пользователь', 'Лицензия', 150000, 'A', 12], [968, 'Обучение', 'Доп. услуга', 5000000, 'P', 0]] } },
  );
  const instance = await createSmartupBilling(mcp).read(1506);
  expect(calls.map((c) => [c.name, c.args.route])).toEqual([
    ['billing_list', '/billing/bln/instance_list:table'],
    ['billing_read', '/billing/bln/instance_view:model'],
  ]);
  expect(calls[0]!.args.filters).toEqual([{ field: 'instance_id', op: '=', value: 1506 }]);
  expect(calls[1]!.args.params).toEqual({ instance_id: 1506 });
  expect(instance).toEqual({
    instanceId: 1506,
    name: 'Тест',
    code: '1538',
    stateName: 'Активный',
    categoryName: 'A',
    tin: '301234567',
    url: 'https://t.smartup.online/',
    licenceEndOn: '2027-03-31',
    stateCode: 'A',
    versionName: 'Smartup 5',
    serverOnline: true,
    clientPersonId: 43566,
    salesManager: 'Продавец',
    onboardingManager: 'Внедренец',
    responsibleManager: 'Ответственный',
    activityTypes: '#FMCG',
    licences: [
      { name: 'Базовый пользователь', kind: 'Лицензия', quantity: 12, state: 'A' },
      { name: 'Обучение', kind: 'Доп. услуга', quantity: 0, state: 'P' },
    ],
  });
  expect(JSON.stringify(instance)).not.toContain('150000');
});

test('установки нет: null; сбой и отказ: BillingUnavailableError с кодом, ответ не по договору: bad_response', async () => {
  await expect(createSmartupBilling(caller(() => ({ columns: LIST_COLUMNS, rows: [], total: 0 })).mcp).read(7)).resolves.toBeNull();
  await expect(
    createSmartupBilling(
      caller(() => {
        throw new McpUnavailableError('timeout');
      }).mcp,
    ).search('Тест'),
  ).rejects.toMatchObject({ code: 'unavailable' });
  await expect(
    createSmartupBilling(
      caller(() => {
        throw new McpToolError('billing_list');
      }).mcp,
    ).search('Тест'),
  ).rejects.toMatchObject({ code: 'refused' });
  const broken = await createSmartupBilling(caller(() => ({ columns: 'не список' })).mcp)
    .search('Тест')
    .catch((e: unknown) => e);
  expect(broken).toBeInstanceOf(BillingUnavailableError);
  expect(broken).toMatchObject({ code: 'bad_response' });
});
