import { expect, test } from 'vitest';
import { mergeTicket } from '@/modules/hdt/api';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// HDT1, М6 и Б9 (решение 0553): встречные объединения цепочки не дают дедлока; автор и подписчики дубля
// подписываются на основное, только если оно им видно.

const watchers = (ticketId: string) =>
  pools.root.query(`select user_id, source from hdt_ticket_watchers where ticket_id = $1 order by user_id`, [ticketId]).then((r) => r.rows as { user_id: string; source: string }[]);

test('встречные объединения цепочки завершаются без дедлока', async () => {
  for (let round = 0; round < 5; round++) {
    const f = await seedTwoOrgs();
    const [x, y, z] = [f.tickets.aOrg, f.tickets.aMine, f.tickets.aPrivate];
    // Y уже влит в Z: объединение X с Y идёт к конечному Z, встречное объединение Z с X идёт к X.
    await mergeTicket(staffCtx(f.l1), { number: y.number, intoNumber: z.number });
    const results = await Promise.allSettled([
      mergeTicket(staffCtx(f.l1), { number: x.number, intoNumber: y.number }),
      mergeTicket(staffCtx(f.l1), { number: z.number, intoNumber: x.number }),
    ]);
    for (const r of results) if (r.status === 'rejected') expect((r.reason as { code?: string }).code, String(r.reason)).toMatch(/^(merge_refused|transition_refused)$/);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  }
});

test('подписчики дубля переходят на основное, если оно им видно', async () => {
  const f = await seedTwoOrgs();
  // Личное обращение администратора клиента влито в личное обращение пользователя: администратору видно, он подписан.
  await mergeTicket(staffCtx(f.l1), { number: f.tickets.aPrivate.number, intoNumber: f.tickets.aMine.number });
  expect((await watchers(f.tickets.aMine.ticketId)).map((w) => w.user_id)).toContain(f.aAdmin.userId);
});

test('подписчик дубля, которому основное не видно, на основное не подписывается', async () => {
  const f = await seedTwoOrgs();
  // Обращение организации от пользователя влито в личное обращение администратора: пользователю основное не видно.
  await mergeTicket(staffCtx(f.l1), { number: f.tickets.aOrg.number, intoNumber: f.tickets.aPrivate.number });
  expect((await watchers(f.tickets.aPrivate.ticketId)).map((w) => w.user_id)).not.toContain(f.aUser.userId);
});
