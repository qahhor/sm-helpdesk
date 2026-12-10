import { expect, test } from 'vitest';
import { setMemberPhone } from '@/modules/hdu/api/phones';
import { searchOrganizations } from '@/modules/hdu/api/orgs';
import type { StaffContext } from '@/modules/hdu/api/session';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Поиск организации по участнику для обращения за клиента (аудит удобства 06.12.2026, Р-8; план UX8, решение 7):
// после звонка известны имя или телефон человека, а не название организации. Поиск идёт под актором сотрудника
// (withActor, RLS), номер сравнивается по цифрам. Только по запросу members: true, остальные списки организаций прежние.

const ids = (result: { items: { orgId: string }[] }) => result.items.map((o) => o.orgId);

test('сотрудник находит организацию по имени действующего участника', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const found = ids(await searchOrganizations(ctx, { query: 'Алиш', members: true }));
  expect(found).toContain(f.orgA.orgId);
  expect(found).not.toContain(f.orgB.orgId);
  // Без признака members поиск прежний: по названию, ИНН и коду компании.
  expect(ids(await searchOrganizations(ctx, { query: 'Алиш' }))).not.toContain(f.orgA.orgId);
  // Название по-прежнему находится и с признаком.
  expect(ids(await searchOrganizations(ctx, { query: 'ACME', members: true }))).toContain(f.orgA.orgId);
});

test('номер участника сравнивается по цифрам: пробелы, скобки и плюс в запросе не мешают', async () => {
  const f = await seedTwoOrgs();
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998 90 123-45-17' });
  // Первая линия видит номер частично, но искать по полному номеру может: номер в ответ не попадает.
  for (const ctx of [staffCtx(f.l1), staffCtx(await staffWithRole('agent_l2')), staffCtx(f.care)]) {
    for (const query of ['+998901234517', '998 (90) 123-45-17', '90 123 45']) {
      const found = ids(await searchOrganizations(ctx, { query, members: true }));
      expect(found, query).toContain(f.orgA.orgId);
      expect(found, query).not.toContain(f.orgB.orgId);
    }
  }
  // Короткий набор цифр по номеру не ищется: меньше пяти цифр совпадает слишком часто.
  expect(ids(await searchOrganizations(staffCtx(f.l1), { query: '4517', members: true }))).not.toContain(f.orgA.orgId);
  // Чужой номер организацию не находит.
  expect(ids(await searchOrganizations(staffCtx(f.l1), { query: '+998 99 000 00 00', members: true }))).toEqual([]);
});

test('отключённый участник организацию не находит', async () => {
  const f = await seedTwoOrgs();
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998 90 555-66-77' });
  await pools.root.query(`update hdu_memberships set state = 'passive' where user_id = $1`, [f.aUser.userId]);
  const ctx = staffCtx(f.l1);
  expect(ids(await searchOrganizations(ctx, { query: 'Алиш', members: true }))).not.toContain(f.orgA.orgId);
  expect(ids(await searchOrganizations(ctx, { query: '90 555 66', members: true }))).not.toContain(f.orgA.orgId);
});

test('клиенту и AI-сотруднику поиск по участникам недоступен', async () => {
  const f = await seedTwoOrgs();
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998 90 123-45-17' });
  // Контекст клиента на месте сотрудника: проверка роли отказывает раньше запроса к базе.
  const client = (await clientCtx(f.bAdmin)) as unknown as StaffContext;
  await expect(searchOrganizations(client, { query: '+998901234517', members: true })).rejects.toMatchObject({ code: 'forbidden' });
  const bot = staffCtx(await staffWithRole('agent_bot'));
  await expect(searchOrganizations(bot, { query: 'Алиш', members: true })).rejects.toMatchObject({ code: 'forbidden' });
  // Признак проверяется схемой: не булево значение отклоняется.
  await expect(searchOrganizations(staffCtx(f.l1), { query: 'Алиш', members: 'yes' })).rejects.toMatchObject({ code: 'invalid_input' });
});
