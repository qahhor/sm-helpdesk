import { expect, test } from 'vitest';
import { clientsAttention, orgHealth } from '@/modules/hdt/api/client-health';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Качество работы с клиентом (план SQ1, шаг SQ1-6; решение 0426; окно ST1): счёт за 90 дней и признаки "нужно внимание".

async function ticket(orgId: string, authorId: string, opts: { csat?: number; priority?: string; reopened?: boolean; daysAgo?: number } = {}) {
  const row = (
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, resolved_on, csat_score)
       values ($1, $2, 'bug', 'major', $3, 'org', 'Клиент', 'Описание', 'ru', 'portal', 'resolved', now(), $4) returning ticket_id`,
      [orgId, authorId, opts.priority ?? 'p3', opts.csat ?? null],
    )
  ).rows[0];
  if (opts.reopened) {
    await pools.root.query(`insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, payload, is_internal) values ($1, $2, 'status', 'client', '{"from":"resolved","to":"in_progress"}', false)`, [orgId, row.ticket_id]);
  }
  if (opts.daysAgo) {
    // Дата создания ставится в обход триггера stamp_row, как в других тестах показателей.
    const client = await pools.root.connect();
    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      await client.query(`update hdt_tickets set created_on = now() - make_interval(days => $2::int) where ticket_id = $1`, [row.ticket_id, opts.daysAgo]);
      await client.query('commit');
    } finally {
      client.release();
    }
  }
  return row.ticket_id as string;
}

test('карточка организации: счёт за 90 дней, старые обращения не входят; признаки по порогам', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  await ticket(f.orgA.orgId, f.aUser.userId, { csat: 2, priority: 'p1' });
  await ticket(f.orgA.orgId, f.aUser.userId, { csat: 1 });
  await ticket(f.orgA.orgId, f.aUser.userId, { csat: 5 });
  await ticket(f.orgA.orgId, f.aUser.userId, { csat: 1, daysAgo: 91 });
  for (let i = 0; i < 3; i += 1) await ticket(f.orgA.orgId, f.aUser.userId, { reopened: true });
  // Правая граница не входит в период. Берём следующий миллисекундный отсчёт после
  // последней записи БД: часы Node и PostgreSQL могут расходиться, Date округляет до мс.
  const { rows: [period] } = await pools.root.query<{ end_at: Date }>(
    `select date_trunc('milliseconds', max(created_on)) + interval '1 millisecond' as end_at
       from hdt_tickets where org_id = $1`, [f.orgA.orgId],
  );
  const health = await orgHealth(care, f.orgA.orgId, period!.end_at);
  // Три исходных обращения организации, три оценки и три возврата в работу.
  expect(health).toMatchObject({ created: 9, low: 2, reopened: 3, urgent: 1 });
  expect(health?.flags).toEqual(expect.arrayContaining(['low_ratings', 'reopened']));
  // Первая линия среза по организациям не видит.
  expect(await orgHealth(staffCtx(f.l1), f.orgA.orgId)).toBeNull();
});

test('список "нужно внимание": критик NPS даёт признак, организация без признаков не попадает; первой линии закрыт', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  await ticket(f.orgB.orgId, f.bUser.userId, { csat: 5 });
  await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state, score, channel, answered_on) values ($1, $2, 'answered', 3, 'portal', now())`, [f.orgA.orgId, f.aUser.userId]);
  const { rows } = await clientsAttention(care);
  const a = rows.find((row) => row.orgId === f.orgA.orgId);
  expect(a?.flags).toContain('nps_detractor');
  expect(a?.orgName).toBe(f.orgA.name);
  expect(rows.find((row) => row.orgId === f.orgB.orgId)).toBeUndefined();
  await expect(clientsAttention(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
});

test('CC1 П11. Локальная сводка учитывает начало 90 суток и исключает верхнюю границу', async () => {
  const f = await seedTwoOrgs();
  const orgId = f.orgA.orgId;
  const end = new Date('2026-08-04T00:00:00.000Z');
  const start = +end - 90 * 86400000;
  const times = [start - 1, start, start + 1, +end - 1, +end];
  const ids = await Promise.all(times.map(() => ticket(orgId, f.aUser.userId, { csat: 1 })));
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    for (const [index, time] of times.entries()) {
      await client.query('update hdt_tickets set created_on=$1 where ticket_id=$2', [new Date(time), ids[index]]);
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  expect(await orgHealth(staffCtx(f.care), orgId, end)).toMatchObject({ created: 3, low: 3 });
});
