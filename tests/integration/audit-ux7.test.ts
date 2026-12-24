import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/audit';
import { auditGroupActions, exportAudit, listAudit } from '@/modules/hdc/api';
import { articleNumbersForStaff } from '@/modules/hdk/api/article-numbers';
import { ideaNumbersForStaff } from '@/modules/hdi/api/idea-numbers';
import { problemNumbersForStaff } from '@/modules/hdp/api/problem-numbers';
import { ticketNumbersForStaff } from '@/modules/hdt/api/ticket-numbers';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// UX7-а (план docs/archive/plans/UX7.md, решения 3, 4, 5): "Назад" в журнале аудита (А7), отбор по группе действий (Н6) и
// номера объектов для строк журнала (А4).

type Page = Awaited<ReturnType<typeof listAudit>>;
const idsOf = (page: Page) => page.items.map((row) => row.auditId);

test('"Дальше", затем "Назад" возвращает ровно прошлую страницу; у первой страницы "Назад" нет (А7)', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  // Три транзакции по 45 записей: внутри транзакции у записей одно время, порядок держит идентификатор.
  for (let batch = 0; batch < 3; batch++)
    await withActor(f.adminStaff.actor, async (tx) => {
      for (let i = 0; i < 45; i++) await writeAudit(tx, { action: 'server.added', objectType: 'server', objectId: `back-${batch}-${i}` });
    });

  const first = await listAudit(ctx, {});
  expect(first.items).toHaveLength(50);
  expect(first.prevCursor).toBeNull();
  expect(first.nextCursor).not.toBeNull();

  const second = await listAudit(ctx, { cursor: first.nextCursor ?? undefined });
  expect(second.items).toHaveLength(50);
  expect(second.prevCursor).toBe(second.items[0]?.auditId);
  const third = await listAudit(ctx, { cursor: second.nextCursor ?? undefined });
  expect(third.items).toHaveLength(35);
  expect(third.nextCursor).toBeNull();

  // Все 135 записей ровно по одному разу, от новых к старым.
  const all = [...idsOf(first), ...idsOf(second), ...idsOf(third)];
  expect(new Set(all).size).toBe(135);

  const backToSecond = await listAudit(ctx, { before: third.prevCursor ?? undefined });
  expect(idsOf(backToSecond)).toEqual(idsOf(second));
  expect(backToSecond.nextCursor).toBe(second.nextCursor);
  expect(backToSecond.prevCursor).toBe(second.prevCursor);

  const backToFirst = await listAudit(ctx, { before: backToSecond.prevCursor ?? undefined });
  expect(idsOf(backToFirst)).toEqual(idsOf(first));
  expect(backToFirst.prevCursor).toBeNull();
  expect(backToFirst.nextCursor).toBe(first.nextCursor);

  await expect(listAudit(ctx, { before: 'не курсор' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(ctx, { before: first.nextCursor ?? undefined, cursor: first.nextCursor ?? undefined })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('"Назад" с отбором листает в пределах отбора', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  await withActor(f.adminStaff.actor, async (tx) => {
    for (let i = 0; i < 120; i++)
      await writeAudit(tx, { action: i % 2 ? 'server.added' : 'sla.policy_changed', objectType: i % 2 ? 'server' : 'sla_policy', objectId: `fb-${i}` });
  });
  const filter = { action: 'server.added' };
  const first = await listAudit(ctx, filter);
  expect(first.items).toHaveLength(50);
  const second = await listAudit(ctx, { ...filter, cursor: first.nextCursor ?? undefined });
  expect(second.items).toHaveLength(10);
  expect(second.items.every((row) => row.action === 'server.added')).toBe(true);
  const back = await listAudit(ctx, { ...filter, before: second.prevCursor ?? undefined });
  expect(idsOf(back)).toEqual(idsOf(first));
  expect(back.prevCursor).toBeNull();
});

test('отбор по группе действий показывает только действия группы (Н6)', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  await withActor(f.adminStaff.actor, async (tx) => {
    await writeAudit(tx, { action: 'sla.policy_changed', objectType: 'sla_policy', objectId: 'g-sla' });
    await writeAudit(tx, { action: 'server.added', objectType: 'server', objectId: 'g-server' });
    await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket', objectId: 'g-ticket' });
    await writeAudit(tx, { action: 'ticket.viewed_by_staff', objectType: 'ticket', objectId: 'g-ticket' });
    await writeAudit(tx, { action: 'webhook.created', objectType: 'webhook', objectId: 'g-webhook' });
    await writeAudit(tx, { action: 'staff.reset', objectType: 'staff', objectId: 'g-staff' });
  });
  const actions = (page: Page) => page.items.map((row) => row.action).sort();
  expect(actions(await listAudit(ctx, { group: 'settings' }))).toEqual(['server.added', 'sla.policy_changed']);
  expect(actions(await listAudit(ctx, { group: 'automation' }))).toEqual(['webhook.created']);
  expect(actions(await listAudit(ctx, { group: 'people' }))).toEqual(['staff.reset']);
  // Чтения в группе скрыты так же, как без группы, и видны флажком.
  expect(actions(await listAudit(ctx, { group: 'tickets' }))).toEqual(['ticket.status_changed']);
  expect(actions(await listAudit(ctx, { group: 'tickets', reads: 'show' }))).toEqual(['ticket.status_changed', 'ticket.viewed_by_staff']);
  // Группа без действий ничего не находит, а не показывает всё.
  expect(auditGroupActions('other')).toEqual([]);
  expect((await listAudit(ctx, { group: 'other' })).items).toEqual([]);
  // Каждая строка любой группы - действие этой группы.
  for (const row of (await listAudit(ctx, { group: 'settings' })).items) expect(auditGroupActions('settings')).toContain(row.action);
  await expect(listAudit(ctx, { group: 'made_up' })).rejects.toMatchObject({ code: 'invalid_input' });

  // Выгрузка с тем же отбором: в журнал выгрузки пишется ключ группы, а не перечень её действий.
  const out = await exportAudit(ctx, { group: 'settings' });
  expect(out.items.map((row) => row.action).sort()).toEqual(['server.added', 'sla.policy_changed']);
  const logged = await pools.root.query(`select diff from hdc_audit_log where action = 'audit.exported'`);
  expect(logged.rows).toEqual([{ diff: { rows: 2, filters: { group: 'settings' } } }]);
});

test('номера объектов журнала: обращения, решения и статьи, идеи, проблемы под актором сотрудника (А4)', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  const article = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('internal', 'ru') returning article_id, number`)).rows[0];
  const idea = (
    await pools.root.query(`insert into hdi_ideas (org_id, author_id, author_name, original_locale) values ($1, $2, $3, 'ru') returning idea_id, number`, [
      f.orgA.orgId,
      f.aUser.userId,
      f.aUser.name,
    ])
  ).rows[0];
  const problem = (await pools.root.query(`insert into hdp_problems (internal_title) values ('Номер в журнале') returning problem_id, number`)).rows[0];
  const missing = '00000000-0000-7000-8000-000000000001';

  expect(await ticketNumbersForStaff(ctx, [f.tickets.aOrg.ticketId, f.tickets.bPrivate.ticketId, missing])).toEqual(
    new Map([
      [f.tickets.aOrg.ticketId, f.tickets.aOrg.number],
      [f.tickets.bPrivate.ticketId, f.tickets.bPrivate.number],
    ]),
  );
  expect(await articleNumbersForStaff(ctx, [article.article_id, missing])).toEqual(new Map([[article.article_id, Number(article.number)]]));
  expect(await ideaNumbersForStaff(ctx, [idea.idea_id, missing])).toEqual(new Map([[idea.idea_id, Number(idea.number)]]));
  expect(await problemNumbersForStaff(ctx, [problem.problem_id, missing])).toEqual(new Map([[problem.problem_id, Number(problem.number)]]));
  for (const lookup of [articleNumbersForStaff, ideaNumbersForStaff, problemNumbersForStaff]) {
    expect(await lookup(ctx, [])).toEqual(new Map());
    // Клиент номеров не получает; ввод проверяется схемой.
    await expect(lookup({ actor: f.aAdmin.actor } as never, [missing])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(lookup(ctx, ['не идентификатор'])).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(lookup(ctx, Array.from({ length: 501 }, () => missing))).rejects.toMatchObject({ code: 'invalid_input' });
  }
});

test('вид автора применяется до выдачи страницы и одинаково при выгрузке', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await withActor(f.adminStaff.actor, (tx) => writeAudit(tx, { action: 'server.added', objectType: 'server', objectId: 'ux9' }));
  await pools.root.query(`insert into hdc_audit_log (actor_type, action, object_type, object_id)
    select 'system', 'server.updated', 'server', 'ux9' from generate_series(1, 55)`);
  const input = { actorType: 'staff', objectId: 'ux9' };
  const page = await listAudit(admin, input);
  expect(page.items).toMatchObject([{ actorType: 'staff', action: 'server.added' }]);
  expect((await exportAudit(admin, input)).items).toEqual(page.items);
  expect((await listAudit(admin, { ...input, actorType: 'system' })).items).toHaveLength(50);
  await expect(listAudit(admin, { actorType: 'unknown' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(staffCtx(f.l1), input)).rejects.toMatchObject({ code: 'forbidden' });
});
