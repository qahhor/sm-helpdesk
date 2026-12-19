import { expect, test } from 'vitest';
import { clientsAttention, noticeClientAttention, orgHealth, saveCompetitorWords } from '@/modules/hdt/api/client-health';
import { staffCtx } from './helpers/auth';
import { afterLastTicket } from './helpers/client-health';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Признаки риска оттока из стратегии Smartup (план ST1, части Б1-Б3; решение 0570): окно 90 дней, всплеск обращений,
// упоминание конкурента в сообщениях клиента и уведомление Customer Care о новом признаке.

const SYSTEM = { type: 'system', job: 'test:client-attention' } as const;

async function ticket(orgId: string, authorId: string, daysAgo = 0): Promise<string> {
  const id = (
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
       values ($1, $2, 'bug', 'major', 'p4', 'org', 'Вопрос', 'Описание', 'ru', 'portal', 'new') returning ticket_id`,
      [orgId, authorId],
    )
  ).rows[0].ticket_id as string;
  if (daysAgo > 0) {
    // Дата создания в обход триггера stamp_row, как в других тестах показателей.
    const client = await pools.root.connect();
    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      await client.query(`update hdt_tickets set created_on = now() - make_interval(days => $2::int) where ticket_id = $1`, [id, daysAgo]);
      await client.query('commit');
    } finally {
      client.release();
    }
  }
  return id;
}

async function message(orgId: string, ticketId: string, authorId: string, body: string, opts: { authorType?: string; internal?: boolean } = {}): Promise<void> {
  await pools.root.query(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source) values ($1, $2, $3, $4, $5, $6, 'portal')`,
    [orgId, ticketId, authorId, opts.authorType ?? 'client', body, opts.internal ?? false],
  );
}

const noticesOf = async (userId: string, orgId: string) =>
  (await pools.root.query(`select payload from hdn_notifications where user_id = $1 and kind = 'client_attention' and payload ->> 'org' = $2`, [userId, orgId])).rows.map(
    (r) => r.payload.flag as string,
  );

test('Б1: окно 90 дней и всплеск обращений за 30 дней против прежних трёх месяцев', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  // Прежние 90 дней: 6 обращений, в среднем 2 в месяц. Последние 30 дней: 5 обращений (вдвое больше и не меньше пяти).
  for (const days of [40, 50, 60, 70, 80, 100]) await ticket(f.orgA.orgId, f.aUser.userId, days);
  for (let i = 0; i < 5; i += 1) await ticket(f.orgA.orgId, f.aUser.userId);
  // Старше 120 дней: ни в окно, ни в сравнение не входит.
  await ticket(f.orgA.orgId, f.aUser.userId, 130);
  const health = await orgHealth(care, f.orgA.orgId, await afterLastTicket(f.orgA.orgId));
  // В окружении теста у организации уже 3 свежих обращения: за 30 дней 8. В окне 90 дней 8 свежих и прежние
  // (40-80 дней, 5 штук); обращение 100 дней назад только в сравнении, 130 дней ни там, ни там.
  expect(health).toMatchObject({ recent: 8, prior: 6 });
  expect(health?.created).toBe(13);
  expect(health?.flags).toContain('volume_spike');
});

test('Б2: слова конкурентов задаёт администратор; признак по сообщению клиента, заметка сотрудника не в счёт', async () => {
  const f = await seedTwoOrgs();
  await expect(saveCompetitorWords(staffCtx(f.care), { words: ['Sales Doctor'] })).rejects.toMatchObject({ code: 'forbidden' });
  await saveCompetitorWords(staffCtx(f.adminStaff), { words: ['Sales Doctor', ' ritm '] });
  const audit = await pools.root.query(`select object_id from hdc_audit_log where action = 'settings.changed' and actor_id = $1 order by created_on desc limit 1`, [f.adminStaff.userId]);
  expect(audit.rows[0]?.object_id).toBe('clients.competitor_words');
  const a = await ticket(f.orgA.orgId, f.aUser.userId);
  await message(f.orgA.orgId, a, f.aUser.userId, 'Коллеги сравнивают вас с SALES DOCTOR, думаем переходить');
  const b = await ticket(f.orgB.orgId, f.bUser.userId);
  await message(f.orgB.orgId, b, f.care.userId, 'Клиент упоминал Ritm', { authorType: 'staff', internal: true });
  const { rows } = await clientsAttention(staffCtx(f.care));
  expect(rows.find((row) => row.orgId === f.orgA.orgId)?.flags).toContain('competitor');
  expect(rows.find((row) => row.orgId === f.orgB.orgId)?.flags ?? []).not.toContain('competitor');
  // Знаки шаблона LIKE в слове ищутся как текст, а не как подстановка.
  await saveCompetitorWords(staffCtx(f.adminStaff), { words: ['100%'] });
  const c = await ticket(f.orgB.orgId, f.bUser.userId);
  await message(f.orgB.orgId, c, f.bUser.userId, 'Работает на 1000 процентов');
  expect((await orgHealth(staffCtx(f.care), f.orgB.orgId))?.flags ?? []).not.toContain('competitor');
  await saveCompetitorWords(staffCtx(f.adminStaff), { words: [] });
});

test('Б3: новый признак уведомляет Customer Care один раз; клиент категории A ещё и администраторов', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state, score, channel, answered_on) values ($1, $2, 'answered', 2, 'portal', now())`, [f.orgA.orgId, f.aUser.userId]);
  await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state, score, channel, answered_on) values ($1, $2, 'answered', 1, 'portal', now())`, [f.orgB.orgId, f.bUser.userId]);
  await noticeClientAttention(SYSTEM, new Date(), { limit: 5000 });
  expect(await noticesOf(f.care.userId, f.orgA.orgId)).toEqual(['nps_detractor']);
  expect(await noticesOf(f.care.userId, f.orgB.orgId)).toEqual(['nps_detractor']);
  expect(await noticesOf(f.adminStaff.userId, f.orgA.orgId)).toEqual(['nps_detractor']);
  expect(await noticesOf(f.adminStaff.userId, f.orgB.orgId)).toEqual([]);
  // Следующий запуск тот же признак не повторяет.
  await noticeClientAttention(SYSTEM, new Date(), { limit: 5000 });
  expect(await noticesOf(f.care.userId, f.orgA.orgId)).toHaveLength(1);
});
