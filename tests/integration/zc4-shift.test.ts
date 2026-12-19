import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { listFilters, saveFilter } from '@/modules/hdt/api';
import { rulePickRoundRobinTx } from '@/modules/hdt/api/automation';
import { editShift, shiftBoard, topicReport } from '@/modules/hdt/api/shift';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

test('ZC4. Обзор виден автору и только выбранной роли', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const filterId = await saveFilter(admin, { name: 'Линия 1', query: { queue: 'new' }, isShared: true, shareRole: 'agent_l1' });
  expect((await listFilters(staffCtx(f.l1))).map((r) => r.filterId)).toContain(filterId);
  expect((await listFilters(admin)).map((r) => r.filterId)).toContain(filterId);
  expect((await listFilters(staffCtx(f.care))).map((r) => r.filterId)).not.toContain(filterId);
  await expect(saveFilter(admin, { name: 'Бот', query: { queue: 'all' }, isShared: true, shareRole: 'agent_bot' })).rejects.toThrow();
});

test('ZC4. Лимит исключает перегруженного сотрудника только из нужного источника до освобождения', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const setting = { kind: 'limit', userId: f.l1.userId, source: 'portal', capacity: 1 };
  await expect(editShift(staffCtx(f.care), setting)).rejects.toThrow();
  await editShift(admin, setting);
  await pools.root.query("update hdt_tickets set assignee_id=$1, status='in_progress' where ticket_id=$2", [f.l1.userId, f.tickets.aOrg.ticketId]);
  const pick = (source: string) => withActor({ type: 'system', job: 'chat.assign' }, (tx) =>
    rulePickRoundRobinTx(tx, [f.l1.userId], source));
  expect(await pick('portal')).toBeNull();
  expect(await pick('email')).toBe(f.l1.userId);
  await pools.root.query('update hdt_tickets set assignee_id=null where ticket_id=$1', [f.tickets.aOrg.ticketId]);
  expect(await pick('portal')).toBe(f.l1.userId);
  await editShift(admin, { ...setting, capacity: 0 });
  expect((await shiftBoard(admin)).limits).toEqual([]);
});

test('ZC4. Личные темы считают обращения, а не число сообщений. Заметка не является сигналом', async () => {
  const f = await seedTwoOrgs();
  const actor = staffCtx(f.care);
  await editShift(actor, { kind: 'topic', name: 'Оплата', terms: 'сбой оплаты,ошибка оплаты' });
  const [topic] = (await shiftBoard(actor)).topics;
  expect((await shiftBoard(staffCtx(f.adminStaff))).topics).toHaveLength(0);
  await expect(topicReport(staffCtx(f.adminStaff), topic!.id)).rejects.toThrow();
  await pools.root.query("update hdt_tickets set title='Сбой оплаты', description='Ошибка оплаты' where ticket_id=$1", [f.tickets.aOrg.ticketId]);
  await pools.root.query("update hdt_ticket_messages set body='Ошибка оплаты' where is_internal");
  const report = await topicReport(actor, topic!.id);
  expect(report.current).toBe(1);
  expect(report.tickets[0]?.number).toBe(f.tickets.aOrg.number);
  const run = await pools.root.query("insert into hda_runs(org_id,purpose,model,outcome) values ($1,'first_line','stub-model','ok') returning run_id", [f.orgA.orgId]);
  await pools.root.query(`insert into hda_triage_suggestions(org_id,ticket_id,run_id,field,value)
    values ($1,$2,$3,'summary','Сбой оплаты при подтверждении заказа')`, [f.orgA.orgId, f.tickets.aPrivate.ticketId, run.rows[0].run_id]);
  const withAi = await topicReport(actor, topic!.id);
  expect(withAi.current).toBe(2);
  expect(withAi.tickets.find((r) => r.number === f.tickets.aPrivate.number)?.ai).toBe(true);
  await pools.root.query("update hda_triage_suggestions set status='rejected', decided_on=now(), decided_by=$1 where run_id=$2", [f.l1.userId, run.rows[0].run_id]);
  expect((await topicReport(actor, topic!.id)).current).toBe(1);
  await editShift(actor, { kind: 'remove', id: topic!.id });
  expect((await shiftBoard(actor)).topics).toHaveLength(0);
});
