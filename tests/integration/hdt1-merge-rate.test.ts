import { expect, test } from 'vitest';
import { createTicket, mergeTicket, rateTicket } from '@/modules/hdt/api';
import { ensureServiceOrg } from '@/modules/hdu/api/guests';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// План HDT1: Б3 (FR-AG-07: клиент дубля видит номер основного, только если основное ему видно; гостей из
// "Неопознанных" не сливают между собой), Б4 (FR-TK-11: оценка всегда в журнале аудита, дубль и снятое клиентом не
// оцениваются), аудит смены статуса при слиянии.

const SERVICE_ORG_ID = '00000000-0000-7000-8000-000000000001';

const newTicket = async (member: { userId: string }, description: string, visibility?: 'private') => {
  const { number } = await createTicket(await clientCtx(member), { description, type: 'bug', impact: 'minor', locale: 'ru', ...(visibility ? { visibility } : {}) });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
};
const mergedMail = (ticketId: string, userId: string) =>
  pools.root
    .query(`select payload from hdn_outbox where ticket_id = $1 and recipient_user_id = $2 and template = 'ticket_status' and channel = 'email'`, [ticketId, userId])
    .then((r) => r.rows.map((x) => x.payload as Record<string, unknown>));
const audit = (ticketId: string) =>
  pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 order by created_on, audit_id`, [ticketId]).then((r) => r.rows as { action: string; diff: unknown }[]);

test('основное личное обращение другого автора: письмо автору дубля без номера основного', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const dup = await newTicket(f.aUser, 'Не печатается накладная');
  // Основное: личное обращение администратора А, автору дубля оно не видно.
  await mergeTicket(l1, { number: dup.number, intoNumber: f.tickets.aPrivate.number });
  const mails = await mergedMail(dup.ticketId, f.aUser.userId);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toHaveProperty('mergedInto', null);
  expect(JSON.stringify(mails[0])).not.toContain(String(f.tickets.aPrivate.number));
  // Ссылки оценки у дубля по-прежнему нет.
  expect(mails[0]).not.toHaveProperty('rateUrl');
});

test('основное видно автору дубля: номер в письме', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const dup = await newTicket(f.aUser, 'Отчёт не грузится, второй раз');
  await mergeTicket(l1, { number: dup.number, intoNumber: f.tickets.aOrg.number });
  const mails = await mergedMail(dup.ticketId, f.aUser.userId);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toHaveProperty('mergedInto', f.tickets.aOrg.number);
});

test('слияние пишет в журнал аудита смену статуса дубля', async () => {
  const f = await seedTwoOrgs();
  const dup = await newTicket(f.aUser, 'Дубль для журнала');
  await mergeTicket(staffCtx(f.l1), { number: dup.number, intoNumber: f.tickets.aOrg.number });
  const actions = await audit(dup.ticketId);
  expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['ticket.status_changed', 'ticket.merged']));
  expect(actions.find((a) => a.action === 'ticket.status_changed')?.diff).toMatchObject({ to: 'closed', reason: 'merged' });
});

test('обращения двух разных гостей из "Неопознанных" не сливаются', async () => {
  const f = await seedTwoOrgs();
  await ensureServiceOrg();
  const insert = (authorId: string) =>
    pools.root
      .query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
         values ($1, $2, 'question', 'minor', 'p3', 'private', 'Гость', 'Гость пишет', 'ru', 'email') returning number`,
        [SERVICE_ORG_ID, authorId],
      )
      .then((r) => Number(r.rows[0].number));
  const first = await insert(f.aUser.userId);
  const second = await insert(f.bUser.userId);
  await expect(mergeTicket(staffCtx(f.l1), { number: second, intoNumber: first })).rejects.toMatchObject({ code: 'merge_refused' });
  // Тот же гость написал дважды: слить можно.
  const third = await insert(f.aUser.userId);
  await expect(mergeTicket(staffCtx(f.l1), { number: third, intoNumber: first })).resolves.toEqual({ intoNumber: first });
});

test('оценка из портала пишется в журнал аудита', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set status = 'closed', resolution_type = 'solved', resolved_on = now(), closed_on = now() where ticket_id = $1`, [t.ticketId]);
  await rateTicket(await clientCtx(f.aUser), { number: t.number, score: 4 });
  const rated = (await audit(t.ticketId)).filter((a) => a.action === 'ticket.rated');
  expect(rated).toHaveLength(1);
  expect(rated[0]!.diff).toEqual({ score: 4 });
});

test('дубль и снятое клиентом обращение не оцениваются', async () => {
  const f = await seedTwoOrgs();
  const client = await clientCtx(f.aUser);
  const dup = await newTicket(f.aUser, 'Дубль для оценки');
  await mergeTicket(staffCtx(f.l1), { number: dup.number, intoNumber: f.tickets.aOrg.number });
  await expect(rateTicket(client, { number: dup.number, score: 5 })).rejects.toMatchObject({ code: 'transition_refused' });
  const withdrawn = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set status = 'closed', resolution_type = 'withdrawn', resolved_on = now(), closed_on = now() where ticket_id = $1`, [withdrawn.ticketId]);
  await expect(rateTicket(client, { number: withdrawn.number, score: 5 })).rejects.toMatchObject({ code: 'transition_refused' });
});
