import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { careBoard, careDetail, changeCare, configureCare, openCare, previewCare, runCare } from '@/modules/hdt/api/client-care';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

const hour = 3600_000;
const at = (t: Date, hours: number) => new Date(t.getTime() + hours * hour);
const scan = { type: 'system', job: 'care.evaluate' } as const;
const due = { type: 'system', job: 'care.due' } as const;
const manual = (orgId: string) => ({ orgId, commandId: randomUUID(), reason: 'leaving', note: 'Обсудить продление' });

async function recipients(caseId: string, reason: string) {
  const { rows } = await pools.root.query(
    `select user_id from hdn_notifications where kind='care_reminder'
     and payload->>'caseId'=$1 and payload->>'reason'=$2 order by user_id`,
    [caseId, reason],
  );
  return rows.map((r) => r.user_id);
}

test('RET1. Два автоматических признака создают одно задание. До срока предупреждаем владельца, после - и руководителя', async () => {
  const { f, admin, care, orgId, now } = await setup();
  const lead = await staffWithRole('care');
  const other = await staffWithRole('agent_l2');
  await pools.root.query('update hdu_staff set is_lead=true where user_id=any($1)', [[lead.userId, other.userId]]);
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  await pools.root.query('update hdt_tickets set csat_score=2 where org_id=$1', [orgId]);
  await pools.root.query(
    `insert into hdt_nps_responses(org_id,user_id,state,score,channel,answered_on) values ($1,$2,'answered',3,'portal',now())`,
    [orgId, f.aUser.userId],
  );
  const start = at(now, 1);
  await Promise.all([runCare(scan, start), runCare(scan, start)]);
  const { rows, total } = await careBoard(care, { risk: true, mine: true }, start);
  expect(total).toBe(1);
  const task = rows[0]!;
  expect(task).toMatchObject({ ownerId: f.care.userId, risk: 'combined', status: 'contact', deadline: at(start, 24) });
  expect(task.signals.sort()).toEqual(['low_ratings', 'nps_detractor']);
  expect(await recipients(task.caseId, 'risk_task')).toEqual([f.care.userId]);
  expect(await recipients(task.caseId, 'assigned')).toEqual([]);
  expect(await recipients(task.caseId, 'signal')).toEqual([]);
  await runCare(due, at(start, 19));
  expect(await recipients(task.caseId, 'contact_soon')).toEqual([]);
  await runCare(due, at(start, 20));
  await runCare(scan, at(start, 21));
  expect(await recipients(task.caseId, 'contact_soon')).toEqual([f.care.userId]);
  await runCare(due, at(start, 24));
  expect(await recipients(task.caseId, 'contact')).toEqual([]);
  await Promise.all([runCare(due, at(start, 25)), runCare(scan, at(start, 25))]);
  expect(await recipients(task.caseId, 'contact')).toEqual([lead.userId, f.adminStaff.userId, f.care.userId].sort());
  expect((await careBoard(admin, { risk: true, overdue: true }, at(start, 25))).total).toBe(1);
  await pools.root.query('update hdt_tickets set csat_score=null where org_id=$1', [orgId]);
  await runCare(scan, at(start, 26));
  expect((await careBoard(care, { risk: true })).total).toBe(0);
  expect((await careBoard(care, { signal: 'low_ratings' })).total).toBe(0);
  expect((await careDetail(care, task.caseId)).signals).toHaveLength(2);
});

test('RET1. Дежурный подхватывает дело без владельца. Один вид сигнала не удваивает риск, срок сохраняется', async () => {
  const { f, admin, care, orgId, now } = await setup();
  await pools.root.query("update hdu_organizations set category='A' where org_id=$1", [orgId]);
  const first = await openCare(care, { ...manual(orgId), reason: 'problem' }, now);
  await openCare(care, { ...manual(orgId), reason: 'problem' }, at(now, 1));
  expect((await careBoard(care, { risk: true })).total).toBe(0);
  expect((await careBoard(care, {})).rows[0]?.high).toBe(true);
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  await runCare(due, at(now, 2));
  await runCare(due, at(now, 3));
  expect(await recipients(first.caseId, 'assigned')).toEqual([f.care.userId]);
  const next = await openCare(care, manual(orgId), at(now, 4));
  expect(next).toMatchObject({
    ownerId: f.care.userId,
    status: 'contact',
    contactDueOn: at(now, 24),
    caseId: first.caseId,
  });
  expect(await recipients(first.caseId, 'risk_task')).toEqual([f.care.userId]);
  expect((await careBoard(care, { risk: true })).rows[0]?.risk).toBe('leaving');
  expect((await careDetail(care, first.caseId)).risk).toBe('leaving');
});

test('RET1. Просроченное обещание и проверка. Руководитель узнаёт о пропуске проверки на следующий день по Ташкенту', async () => {
  const { f, admin, care, orgId } = await setup();
  const lead = await staffWithRole('care');
  await pools.root.query('update hdu_staff set is_lead=true where user_id=$1', [lead.userId]);
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  const start = new Date('2026-09-01T09:00:00+05:00');
  const base = await openCare(care, manual(orgId), start);
  const { caseId } = base;
  const contacted = await changeCare(
    care,
    {
      kind: 'contact',
      caseId,
      version: base.version,
      commandId: randomUUID(),
      channel: 'chat',
      reason: 'product',
      note: 'Сверить остатки',
      nextOn: at(start, 3),
    },
    at(start, 1),
  );
  await runCare(due, at(start, 4));
  await runCare(due, at(start, 5));
  expect(await recipients(caseId, 'action_late')).toEqual([f.adminStaff.userId, lead.userId].sort());
  const done = await changeCare(
    care,
    {
      kind: 'done',
      caseId,
      version: contacted.version,
      commandId: randomUUID(),
      note: 'Сверили',
    },
    at(start, 6),
  );
  const check = done.nextDueOn!;
  await runCare(due, at(check, 8));
  expect((await careBoard(care, { overdue: true }, at(check, 8))).total).toBe(0);
  expect(await recipients(caseId, 'review_late')).toEqual([]);
  expect(await recipients(caseId, 'contact_soon')).toEqual([]);
  await runCare(due, at(check, 9));
  await runCare(due, at(check, 10));
  expect(await recipients(caseId, 'review_late')).toEqual([f.adminStaff.userId, lead.userId].sort());
  expect((await careBoard(care, { overdue: true }, at(check, 10))).total).toBe(1);
  await changeCare(
    care,
    {
      kind: 'confirm',
      caseId,
      version: done.version,
      commandId: randomUUID(),
      note: 'Клиент подтвердил',
    },
    at(check, 11),
  );
  await runCare(due, at(check, 12));
  expect((await careBoard(care, { risk: true })).total).toBe(0);
  expect(await recipients(caseId, 'contact')).toEqual([]);
});

async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await expect(careBoard(care, {})).rejects.toMatchObject({ code: 'forbidden' });
  await setPilotOrg(admin, { orgId, pilot: true });
  await configureCare(admin, { enabled: true, ownerId: null });
  return { f, admin, care, orgId, now: new Date() };
}

test('RET1. Отсутствие дежурного и совмещение ролей руководителя и исполнителя', async () => {
  const { f, admin, orgId, care, now } = await setup();
  const owner = f.care.userId;
  await configureCare(admin, { enabled: true, ownerId: owner });
  await pools.root.query('update hdu_staff set is_lead=true where user_id=$1', [owner]);
  await pools.root.query('insert into hdu_staff_away(user_id, away_until) values ($1, current_date + 3)', [owner]);
  const row = await openCare(admin, manual(orgId), now);
  expect(row.ownerId).toBeNull();
  const { caseId } = row;
  expect(await recipients(caseId, 'risk_unassigned')).toEqual([f.adminStaff.userId, owner].sort());
  await pools.root.query('update hdu_staff_away set away_until=current_date - 1 where user_id=$1', [owner]);
  await runCare(due, at(now, 1));
  const assigned = (await careDetail(care, caseId)).item;
  expect(assigned.ownerId).toBe(owner);
  const contacted = await changeCare(
    care,
    {
      kind: 'contact',
      caseId,
      commandId: randomUUID(),
      version: assigned.version,
      channel: 'phone',
      reason: 'product',
      note: 'Проверить прайс',
      nextOn: at(now, 5),
    },
    at(now, 2),
  );
  await runCare(due, at(now, 6));
  await runCare(due, at(now, 7));
  expect(await recipients(caseId, 'action_late')).toEqual([owner, f.adminStaff.userId].sort());
  expect(await recipients(caseId, 'next')).toEqual([]);
  await changeCare(
    care,
    {
      kind: 'done',
      caseId,
      commandId: randomUUID(),
      version: contacted.version,
      note: 'Нашли причину',
    },
    at(now, 8),
  );
  await setPilotOrg(admin, { orgId, pilot: false });
  await runCare(due, at(now, 240));
  expect(await recipients(caseId, 'review_late')).toEqual([]);
  await expect(careDetail(care, caseId)).rejects.toMatchObject({ code: 'not_found' });
});

test('RET1. Повторный звонок и обязательный контакт в один срок дают одну просрочку', async () => {
  const { f, admin, care, orgId, now } = await setup();
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  const row = await openCare(admin, manual(orgId), now);
  await changeCare(
    care,
    {
      caseId: row.caseId,
      version: row.version,
      kind: 'attempt',
      channel: 'phone',
      commandId: randomUUID(),
      nextOn: row.contactDueOn,
    },
    at(now, 3),
  );
  await runCare(due, at(now, 25));
  expect(await recipients(row.caseId, 'contact')).toEqual([f.care.userId, f.adminStaff.userId].sort());
  expect(await recipients(row.caseId, 'action_late')).toEqual([]);
  expect(await recipients(row.caseId, 'next')).toEqual([]);
});

test('RET1 К06: по умолчанию выключено, только пилот, проверка прав в API и в RLS', async () => {
  const { f, admin, care, orgId } = await setup();
  await expect(configureCare(care, { enabled: true, ownerId: null })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(configureCare({ ...admin, freshAuthAt: null }, { enabled: true, ownerId: null })).rejects.toMatchObject({
    code: 'stale_session',
  });
  await expect(openCare(care, manual(f.orgB.orgId))).rejects.toMatchObject({ code: 'not_found' });
  const row = await openCare(care, manual(orgId));
  await expect(careDetail(staffCtx(f.l1), row.caseId)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(careBoard({ ...staffCtx(f.l1), isLead: true }, {})).rejects.toMatchObject({ code: 'forbidden' });
  for (const actor of [f.l1.actor, f.aAdmin.actor, f.bUser.actor, (await staffWithRole('product')).actor]) {
    const result = await withActor(actor, async (tx) => tx.execute('select case_id from hdt_care_cases'));
    expect(result.rows).toHaveLength(0);
  }
  await configureCare(admin, { enabled: false, ownerId: null });
  await expect(openCare(care, manual(orgId))).rejects.toMatchObject({ code: 'forbidden' });
  await runCare(due, new Date());
  expect((await pools.root.query('select * from hdt_care_cases')).rowCount).toBe(1);
});

test('RET1 К03: повтор команды, два основания и два конкурирующих назначения', async () => {
  const { orgId, care } = await setup();
  const second = staffCtx(await staffWithRole('care'));
  const input = manual(orgId);
  const [a, b] = await Promise.all([openCare(care, input), openCare(care, input)]);
  expect(a.caseId).toBe(b.caseId);
  await expect(openCare(care, { ...input, note: 'Другая причина' })).rejects.toMatchObject({ code: 'changed' });
  const c = await openCare(care, { ...manual(orgId), reason: 'problem' });
  expect(c.caseId).toBe(a.caseId);
  const claims = await Promise.allSettled(
    [care, second].map((ctx) =>
      changeCare(ctx, { caseId: c.caseId, version: c.version, kind: 'claim', commandId: randomUUID() }),
    ),
  );
  expect(claims.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const detail = await careDetail(care, a.caseId);
  expect(detail.signals).toHaveLength(2);
  expect(detail.events).toHaveLength(3);
  expect((await careBoard(care, {})).rows).toHaveLength(1);
  expect(
    (await pools.root.query(`select count(*)::int as n from hdc_audit_log where action='org.care_changed'`)).rows[0].n,
  ).toBe(3);
});

test('RET1 К04-К05: недозвон, уведомление один раз, разговор, устранение и контроль спустя семь дней', async () => {
  const { f, admin, care, orgId, now } = await setup();
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  let row = await openCare(care, manual(orgId), now);
  const change = (hours: number, kind: string, extra = {}) =>
    changeCare(
      care,
      { kind, caseId: row.caseId, version: row.version, commandId: randomUUID(), ...extra },
      at(now, hours),
    );
  expect(row.ownerId).toBe(f.care.userId);
  await expect(
    change(1, 'attempt', { channel: 'phone', nextOn: at(now, 9), ticketId: f.tickets.bOrg.ticketId }),
  ).rejects.toMatchObject({ code: 'not_found' });
  row = await change(1, 'attempt', { channel: 'phone', nextOn: at(now, 11) });
  expect(row.contactedOn).toBeNull();
  expect(row.contactDueOn).toEqual(at(now, 24));
  await runCare(due, at(now, 24));
  await runCare(due, at(now, 25));
  await runCare(due, at(now, 26));
  const n = await pools.root.query(`select recipient_id from hdt_care_reminders where reminder_kind='contact'`);
  expect(n.rows.map((x) => x.recipient_id).sort()).toEqual([f.adminStaff.userId, f.care.userId].sort());
  row = await change(27, 'contact', {
    channel: 'phone',
    reason: 'service',
    note: 'Проверить конфигурацию',
    ticketNumber: f.tickets.aOrg.number,
    nextOn: at(now, 30),
  });
  expect(row.contactedOn).toEqual(at(now, 27));
  expect((await careDetail(care, row.caseId)).events[0]?.ticketNumber).toBe(f.tickets.aOrg.number);
  row = await change(28, 'done', { note: 'Устранено' });
  expect(row.nextDueOn).toEqual(at(now, 196));
  await expect(change(195, 'confirm', { note: 'Рано' })).rejects.toMatchObject({ code: 'invalid_input' });
  row = await change(196, 'repeat', { note: 'Осталась ошибка', nextOn: at(now, 197) });
  row = await change(197, 'done', { note: 'Исправлено' });
  row = await change(365, 'confirm', { note: 'Подтверждено клиентом' });
  expect(row.status).toBe('closed');
  expect((await openCare(care, manual(orgId), at(now, 366))).previousCaseId).toBe(row.caseId);
});

test('RET1 К07-К08: повтор расчёта, новый сигнал, эскалация A и отключение исполнителя', async () => {
  const { f, admin, care, orgId, now } = await setup();
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  await pools.root.query(`update hdu_organizations set category='A' where org_id=$1`, [orgId]);
  await pools.root.query(
    `insert into hdt_nps_responses (org_id,user_id,state,score,channel,answered_on) values ($1,$2,'answered',2,'portal',now())`,
    [orgId, f.aUser.userId],
  );
  await Promise.all([runCare(scan, at(now, 1)), runCare(scan, at(now, 1))]);
  const board = await careBoard(care, {});
  expect(board.rows).toHaveLength(1);
  const item = board.rows[0]!;
  expect((await careDetail(care, item.caseId)).signals).toHaveLength(1);
  await pools.root.query(`update hdu_staff set state='passive' where user_id=$1`, [f.care.userId]);
  await runCare(due, at(now, 2));
  const r = await careDetail(admin, item.caseId);
  expect(r.item.ownerId).toBeNull();
  expect(r.item.contactDueOn).toEqual(at(now, 25));
  const alerts = await pools.root.query(`select reminder_kind from hdt_care_reminders where recipient_id=$1`, [
    f.adminStaff.userId,
  ]);
  expect(alerts.rows.map((x) => x.reminder_kind)).toEqual(
    expect.arrayContaining(['category_a', 'escalation', 'unassigned']),
  );
  await changeCare(
    admin,
    {
      kind: 'exception',
      outcome: 'false_alarm',
      caseId: item.caseId,
      version: r.item.version,
      commandId: randomUUID(),
      note: 'Причина проверена',
    },
    at(now, 3),
  );
  await runCare(scan, at(now, 4));
  expect((await careBoard(admin, {})).rows).toHaveLength(0);
  await runCare(scan, at(now, 24 * 91));
  const old = await careDetail(admin, item.caseId);
  expect(old.signals[0]?.clearedOn).toEqual(at(now, 24 * 91));
  await pools.root.query(
    `insert into hdt_nps_responses (org_id,user_id,state,score,channel,answered_on)
     values ($1,$2,'answered',3,'portal',$3)`,
    [orgId, f.aAdmin.userId, at(now, 24 * 91)],
  );
  await runCare(scan, at(now, 24 * 92));
  await runCare(scan, at(now, 24 * 93));
  const renewed = await careBoard(admin, {});
  expect(renewed.rows).toHaveLength(1);
  expect(renewed.rows[0]?.previousCaseId).toBe(item.caseId);
});

test('RET1. Повтор проблемы отменяет проверку, закрытие ухода требует сверки с договором', async () => {
  const { f, care, admin, orgId, now } = await setup();
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  let row = await openCare(care, manual(orgId), now);
  const command = (kind: string) => ({
    kind,
    caseId: row.caseId,
    version: row.version,
    commandId: randomUUID(),
    note: 'Проверено',
  });
  row = await changeCare(
    care,
    { ...command('contact'), reason: 'service', channel: 'phone', nextOn: at(now, 26) },
    at(now, 24),
  );
  expect(row.contactedOn).toEqual(row.contactDueOn);
  row = await changeCare(care, command('done'), at(now, 25));
  row = await openCare(care, manual(orgId), at(now, 26));
  expect(row.status).toBe('working');
  expect(row.nextDueOn).toEqual(at(now, 26));
  const lost = { ...command('exception'), outcome: 'lost' };
  await expect(changeCare(admin, lost, at(now, 27))).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(changeCare(admin, { ...lost, outcome: 'unreachable' }, at(now, 27))).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await expect(changeCare(care, { ...lost, contractChecked: true }, at(now, 27))).rejects.toMatchObject({
    code: 'forbidden',
  });
  const closed = await changeCare(admin, { ...lost, contractChecked: true }, at(now, 27));
  expect(closed.outcomeCode).toBe('lost');
  expect((await careBoard(admin, { status: 'closed' })).rows[0]?.caseId).toBe(row.caseId);
});

test('RET1 К10. Архив больше 200 дел, постраничный просмотр без потерь и остановка пилота', async () => {
  const { care, orgId, admin, now } = await setup();
  await pools.root.query(
    `insert into hdt_care_cases (org_id, status, detected_on, contact_due_on, closed_on, outcome_code, version)
     select $1, 'closed', now()-interval '48 hours', now()-interval '24 hours', now(), 'false_alarm', 1
     from generate_series(1,205)`,
    [orgId],
  );
  const [org] = (await careBoard(care, { orgId })).orgs.filter(o => o.orgId === orgId);
  expect(org).toBeDefined();
  const found = await careBoard(care, { q: org!.name.toLowerCase(), orgId, status: 'closed' });
  expect(found.total).toBe(205);
  expect(found.counts).toBeNull();
  expect((await careBoard(care, { q: 'unknown-' + randomUUID(), status: 'closed' })).total).toBe(0);
  const ids = new Set<string>();
  let before: string | undefined;
  for (const size of [50, 50, 50, 50, 5]) {
    const page = await careBoard(care, { orgId, status: 'closed', before });
    expect(page.total).toBe(205);
    expect(page.rows).toHaveLength(size);
    for (const row of page.rows) ids.add(row.caseId);
    before = page.next ?? undefined;
  }
  expect(before).toBeUndefined();
  expect(ids.size).toBe(205);
  const active = await openCare(care, manual(orgId), now);
  expect(ids.has(active.previousCaseId!)).toBe(true);
  const free = await careBoard(care, { ownerId: 'free', orgId }, at(now, 25));
  expect(free.rows.map(row => row.caseId)).toEqual([active.caseId]);
  expect(free.counts).toEqual({ mine: 0, overdue: 1, risk: 1 });
  expect((await careBoard(care, { mine: true, orgId }, at(now, 25))).total).toBe(0);
  expect((await careBoard(care, { overdue: true }, at(now, 24))).total).toBe(0);
  expect((await careBoard(care, { overdue: true, signal: 'leaving' }, at(now, 25))).total).toBe(1);
  await configureCare(admin, { enabled: false, ownerId: null });
  await runCare(due, at(now, 26));
  expect((await pools.root.query(`select * from hdt_care_reminders where reminder_kind='contact'`)).rowCount).toBe(0);
  await expect(careDetail(care, active.caseId)).rejects.toMatchObject({ code: 'forbidden' });
  expect((await careDetail(admin, active.caseId)).enabled).toBe(false);
});

test('RET1. Администратор видит риски до запуска без записи дел, напоминаний и смены настроек', async () => {
  const { f, admin, care, orgId, now } = await setup();
  await configureCare(admin, { enabled: false, ownerId: f.care.userId });
  await pools.root.query('update hdt_tickets set csat_score=2');
  await expect(previewCare(care)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(previewCare(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
  const result = await previewCare(admin, at(now, 1));
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0]).toMatchObject({ orgId, flags: ['low_ratings'] });
  expect(result.duty).toBe(f.care.userId);
  expect((await careBoard(admin, {})).settings.enabled).toBe(false);
  for (const table of ['hdt_care_cases', 'hdt_care_signals', 'hdt_care_reminders']) {
    expect((await pools.root.query('select 1 from ' + table)).rows).toHaveLength(0);
  }
});

test('RET1 К09. После сбоя второй организации повтор не удваивает первое дело и его уведомление', async () => {
  const { f, admin, now } = await setup();
  await setPilotOrg(admin, { orgId: f.orgB.orgId, pilot: true });
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  await pools.root.query('update hdt_tickets set csat_score=2');
  // Только одноразовая БД воркера. Имитируем отказ записи второй организации.
  const ids = (await pools.root.query("select value from hdc_settings where code='pilot.org_ids'")).rows[0].value;
  expect(ids).toHaveLength(2);
  const blocked = ids[1];
  expect([f.orgA.orgId, f.orgB.orgId]).toContain(blocked);
  await pools.root.query(`alter table hdt_care_signals add constraint ret1_test_stop check (org_id <> '${blocked}'::uuid) not valid`);
  try {
    await expect(runCare(scan, at(now, 1))).rejects.toThrow();
    expect((await careBoard(admin, {})).total).toBe(1);
  } finally {
    await pools.root.query('alter table hdt_care_signals drop constraint ret1_test_stop');
  }
  await runCare(scan, at(now, 2));
  const board = await careBoard(admin, {});
  expect(board.total).toBe(2);
  for (const row of board.rows) expect(await recipients(row.caseId, 'assigned')).toEqual([f.care.userId]);
});
