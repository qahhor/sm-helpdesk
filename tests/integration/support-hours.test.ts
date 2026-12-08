import { expect, test } from 'vitest';
import { saveCalendar } from '@/modules/hdr/api';
import { supportReturn } from '@/modules/hdt/api/hours';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Текст "чего ждать" вне рабочего времени (UX-C-04; план U1, решение 10; решение 0302): клиент читает рабочий график
// поддержки из настроек сроков под своим актором. Рабочее время: null; вне его: когда сотрудник начнёт работу.

const restoreDefaults = () => pools.root.query(`delete from hdr_sla_policies; delete from hdr_business_calendars;`);
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+05:00`);

test('клиент видит, когда ответит сотрудник, по графику из настроек сроков', async () => {
  await restoreDefaults();
  const f = await seedTwoOrgs();
  const ctx = await clientCtx(f.aUser);
  expect(await supportReturn(ctx, at('2026-11-24 10:00'))).toBeNull();
  expect(await supportReturn(ctx, at('2026-11-28 18:00'))).toEqual({ day: 'mon', at: at('2026-11-30 08:00').toISOString(), timeZone: 'Asia/Tashkent' });
  // Администратор сдвинул начало понедельника: клиент видит новый график.
  await saveCalendar(staffCtx(f.adminStaff), {
    timeZone: 'Asia/Tashkent',
    week: { 0: null, 1: ['09:30', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: ['09:00', '17:00'] },
  });
  expect(await supportReturn(ctx, at('2026-11-28 18:00'))).toEqual({ day: 'mon', at: at('2026-11-30 09:30').toISOString(), timeZone: 'Asia/Tashkent' });
  await restoreDefaults();
});
