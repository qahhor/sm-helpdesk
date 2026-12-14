import { expect, test } from 'vitest';
import { orgTicketPulse, orgTicketSummary } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Сводка по обращениям организации для администратора клиента (ТЗ 5.1; волна 7, T8). Числа по статусам считаются
// под актором клиента: организация берётся из актора, а не из запроса; политика RLS не даёт строк другой организации.

test('администратор клиента видит числа по статусам только своей организации', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await pools.root.query(`update hdt_tickets set status = 'resolved', resolved_on = now(), resolution_type = 'solved' where ticket_id = $1`, [f.tickets.aPrivate.ticketId]);
  const summary = await orgTicketSummary(await clientCtx(f.aAdmin));
  const expected = (await pools.root.query(`select status, count(*)::int as n from hdt_tickets where org_id = $1 group by status`, [f.orgA.orgId])).rows as { status: string; n: number }[];
  expect(summary.total).toBe(expected.reduce((sum, row) => sum + row.n, 0));
  expect(summary.total).toBeGreaterThanOrEqual(3);
  for (const row of expected) expect(summary.byStatus[row.status as keyof typeof summary.byStatus], row.status).toBe(row.n);
  expect(summary.byStatus.in_progress).toBeGreaterThanOrEqual(1);
  expect(summary.byStatus.resolved).toBeGreaterThanOrEqual(1);
  expect(summary.open).toBe(expected.filter((row) => !['resolved', 'closed'].includes(row.status)).reduce((sum, row) => sum + row.n, 0));
  // Организация Б считается отдельно, и её числа не совпадают с общими.
  const other = await orgTicketSummary(await clientCtx(f.bAdmin));
  const all = (await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n as number;
  expect(summary.total + other.total).toBe(all);
});

test('обычный участник сводку не получает; лишний ввод не принимается', async () => {
  const f = await seedTwoOrgs();
  await expect(orgTicketSummary(await clientCtx(f.aUser))).rejects.toMatchObject({ code: 'forbidden' });
  // Организацию нельзя подсказать вводом: у функции нет параметров, кроме контекста.
  expect(orgTicketSummary.length).toBe(1);
});

// Блок "Клиент" страницы обращения сотрудника (сверка с холстом 14.12, решение 0389 п. 26): открытые, созданные за 30
// дней и средняя оценка за тот же срок. Объединённые не считаются; оценку видят только со срезом по организациям.
test('счётчики организации для блока "Клиент": открытые, за 30 дней, оценка только со срезом', async () => {
  const f = await seedTwoOrgs();
  const now = new Date();
  // Дата создания меняется в обход триггеров, как в kb-client-fit.test.ts.
  const set = async (ticketId: string, sql: string, args: unknown[] = []) => {
    const client = await pools.root.connect();
    try {
      await client.query('begin');
      await client.query(`set local session_replication_role = replica`);
      await client.query(`update hdt_tickets set ${sql} where ticket_id = $1`, [ticketId, ...args]);
      await client.query('commit');
    } finally {
      client.release();
    }
  };
  await set(f.tickets.aMine.ticketId, `status = 'resolved', resolved_on = now(), resolution_type = 'solved', csat_score = 4, created_on = $2`, [new Date(now.getTime() - 2 * 86_400_000)]);
  await set(f.tickets.aPrivate.ticketId, `csat_score = 5, created_on = $2`, [new Date(now.getTime() - 3 * 86_400_000)]);
  await set(f.tickets.aOrg.ticketId, `created_on = $2`, [new Date(now.getTime() - 40 * 86_400_000)]);
  const expected = (
    await pools.root.query(
      `select count(*) filter (where status not in ('resolved', 'closed'))::int as open,
              count(*) filter (where created_on >= $2)::int as recent
         from hdt_tickets where org_id = $1 and merged_into_id is null`,
      [f.orgA.orgId, new Date(now.getTime() - 30 * 86_400_000)],
    )
  ).rows[0] as { open: number; recent: number };

  const care = await orgTicketPulse(staffCtx(f.care), f.orgA.orgId, now);
  expect(care).toMatchObject({ open: expected.open, recent: expected.recent, csatAverage: 4.5, rated: 2 });
  // Первая линия без среза по организациям: числа те же, оценки нет.
  const l1 = await orgTicketPulse(staffCtx(f.l1), f.orgA.orgId, now);
  expect(l1).toEqual({ open: expected.open, recent: expected.recent, csatAverage: null, rated: 0 });
  // Чужая организация считается отдельно; клиенту функция не дана; испорченный номер организации отклоняется.
  expect((await orgTicketPulse(staffCtx(f.care), f.orgB.orgId, now)).recent).toBeGreaterThanOrEqual(1);
  await expect(orgTicketPulse({ actor: (await clientCtx(f.aUser)).actor } as never, f.orgA.orgId, now)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(orgTicketPulse(staffCtx(f.care), 'not-a-uuid', now)).rejects.toMatchObject({ code: 'invalid_input' });
});
