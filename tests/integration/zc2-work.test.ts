import { expect, test } from 'vitest';
import { workTickets } from '@/modules/hdt/api/history';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

test('ZC2. Открытые и личные черновики без текста, чужих черновиков и отметки визита', async () => {
  const f = await seedTwoOrgs();
  const { aOrg, bOrg } = f.tickets;
  await pools.root.query("insert into hdt_reply_drafts(ticket_id,user_id,body,is_internal) values ($1,$2,'PERSONAL',true),($3,$4,'OTHER',false)", [aOrg.ticketId, f.l1.userId, bOrg.ticketId, f.care.userId]);
  const data = await workTickets(staffCtx(f.l1), [bOrg.number, aOrg.number]);
  expect(data.open.map((r) => r.number)).toEqual([bOrg.number, aOrg.number]);
  expect(data.drafts.map((r) => r.number)).toEqual([aOrg.number]);
  expect(JSON.stringify(data)).not.toContain('PERSONAL');
  expect(JSON.stringify(data)).not.toContain('OTHER');
  expect((await pools.root.query('select * from hdt_ticket_reads where user_id=$1', [f.l1.userId])).rows).toHaveLength(0);
  await expect(workTickets(staffCtx(f.l1), [0])).rejects.toThrow();
});
