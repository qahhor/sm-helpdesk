import { beforeEach, expect, test } from 'vitest';
import { saveTimings } from '@/modules/hdt/api';
import { readBuiltinBlock } from '@/modules/hdt/api/builtin-rules';
import { staffCtx } from './helpers/auth';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Блок "Встроенные" на экране "Правила" (веха CA, поток В; FR-AUTO-12, решение 0296 ответ 2, решение 0313): напоминание
// клиенту, автозакрытие решённого и ждущего ответа клиента, подсветка перед сроком SLA. Только чтение: блок отдаёт те
// же сроки, что читают задача раз в минуту (housekeeping.ts) и очередь, и меняется вместе с настройкой "Сроки".

let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
});

test('the block shows the current terms from the settings and follows their change', async () => {
  const admin = staffCtx(f.adminStaff);
  expect(await readBuiltinBlock(admin)).toEqual({ waitingReminderDays: 3, autocloseResolvedDays: 5, autocloseWaitingDays: 7, soonPercent: 20, soonNotice: true });
  await saveTimings(admin, { waitingReminderDays: 2, autocloseResolvedDays: 4, autocloseWaitingDays: 10, updateIntervalDays: 6, notifySoon: false });
  expect(await readBuiltinBlock(admin)).toEqual({ waitingReminderDays: 2, autocloseResolvedDays: 4, autocloseWaitingDays: 10, soonPercent: 20, soonNotice: false });
});

test('only the admin reads the block, as the rules screen itself', async () => {
  for (const staff of [f.care, f.l1]) await expect(readBuiltinBlock(staffCtx(staff))).rejects.toMatchObject({ code: 'forbidden' });
});
