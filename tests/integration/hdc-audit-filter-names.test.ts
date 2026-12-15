import { expect, test } from 'vitest';
import { auditFilterNames } from '@/modules/hdu/api';
import { staffCtx } from './helpers/auth';
import { seedTwoOrgs } from './isolation/fixture';

// Отбор журнала по автору или организации (план HDC1, шаг 6; разбор hdc И5): строка "Отбор: ..." показывает имя,
// даже если на странице нет строк этого автора. Имена читает модуль людей отдельным запросом.

test('имя автора и организации отбора без строк журнала', async () => {
  const f = await seedTwoOrgs();
  const names = await auditFilterNames(staffCtx(f.adminStaff), { actorId: f.aUser.userId, orgId: f.orgA.orgId });
  expect(names).toEqual({ actorName: f.aUser.name, orgName: f.orgA.name });
});

test('неизвестный или негодный идентификатор: имени нет; без отбора запросов нет', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  expect(await auditFilterNames(ctx, { actorId: '00000000-0000-7000-8000-000000000000', orgId: 'not-a-uuid' })).toEqual({ actorName: null, orgName: null });
  expect(await auditFilterNames(ctx, {})).toEqual({ actorName: null, orgName: null });
});

test('имена отбора читает только администратор, как и сам журнал', async () => {
  const f = await seedTwoOrgs();
  await expect(auditFilterNames(staffCtx(f.l1), { actorId: f.aUser.userId })).rejects.toThrow();
});
