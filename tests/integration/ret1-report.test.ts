import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { careMonthResponse } from '@/modules/hdt/api/care-month-http';
import { previewMonth, publishMonth } from '@/modules/hdt/api/care-import';
import { monthReport } from '@/modules/hdt/api/care-report';
import { changeCare, configureCare, openCare } from '@/modules/hdt/api/client-care';
import { lossReport } from '@/modules/hdt/api/care-losses';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  await pools.root.query(
    `insert into hdc_settings(code,value) values ('care.pilot','{"enabled":true,"ownerId":null}') on conflict(code) do update set value=excluded.value`,
  );
  const input = {
    period: '2026-11',
    source: 'fixture',
    asOf: '2026-12-01',
    control: { rows: 2, links: 2, paidOpen: 2, paidClose: 1, renewals: 2 },
    portfolio: Buffer.from('payer_key,paid_open,paid_close,reason_code,hub_scope\nA,1,1,,linked\nB,1,0,price,outside'),
    links: Buffer.from(
      `payer_key,server_id,external_company_id\nA,${f.server.serverId},501\nA,${f.server.serverId},502`,
    ),
    renewals: Buffer.from('payer_key,due_on,result\nA,2026-11-12,renewed\nB,2026-11-14,not_renewed'),
  };
  return { f, admin, care, input };
}

test('RET1. Реальное предупреждение до месяца, повтор, два филиала, исправление реестра и права', async () => {
  const { f, admin, care, input } = await setup();
  const a = f.orgA.orgId, b = f.orgB.orgId;
  await pools.root.query(
    `insert into hdc_settings(code,value) values ('pilot.org_ids',$1::jsonb) on conflict(code) do update set value=excluded.value`,
    [JSON.stringify([a, b])],
  );
  const alert = (orgId: string, date: string, reason = 'leaving') =>
    openCare(care, { commandId: randomUUID(), orgId, reason, note: 'Проверить продление' }, new Date(date + '+05:00'));
  await alert(a, '2026-10-02T00:00');
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  await alert(b, '2026-10-31T23:00', 'problem');
  const high = await alert(b, '2026-11-01T00:00');
  await changeCare(care, {
    commandId: randomUUID(), kind: 'contact', caseId: high.caseId, version: high.version, reason: 'service',
    note: 'Проверить обмен', channel: 'phone', nextOn: new Date('2026-11-02T15:00+05:00'),
  }, new Date('2026-11-01T11:00+05:00'));
  await alert(b, '2026-11-02T09:00');
  expect((await monthReport(care, input.period)).warnings).toBeNull();
  const check = await previewMonth(admin, input);
  if (check.status === 'rejected') throw Error('Первичный реестр отклонён');
  await publishMonth(admin, input, { digest: check.digest, revision: 0, reason: '' });
  const report = await monthReport(care, input.period);
  expect(report.warnings).toMatchObject({
    cases: 1, total: { base: 1, retained: 1, lost: 0 }, withContact: { base: 1 },
    beforeDue: { due: 1, renewed: 1 }, staff: [{ contacts: 1, lateContacts: 0 }],
  });
  expect(report.team.contacts).toBe(0);
  const earlier = await monthReport(care, input.period, 1, undefined, 'prior');
  expect(earlier.warnings).toMatchObject({ cases: 1, withoutContact: { base: 1 }, staff: [] });
  const correction = {
    ...input,
    portfolio: Buffer.from(input.portfolio.toString().replace('1,1,,linked', '1,0,service,linked')),
    control: { ...input.control, paidClose: 0, renewals: undefined },
    renewals: undefined,
  };
  const change = await previewMonth(admin, correction);
  if (change.status === 'rejected') throw Error('Исправленный реестр отклонён');
  await publishMonth(admin, correction, { digest: change.digest, revision: 1, reason: 'Исправление статуса' });
  expect((await monthReport(care, input.period)).warnings).toMatchObject({
    total: { lost: 1 }, renewals: null, beforeDue: null,
  });
  expect((await monthReport(care, input.period, 1)).warnings?.total.lost).toBe(0);
  await expect(monthReport(care, input.period, 1, undefined, 'bad')).rejects.toMatchObject({ code: 'invalid_input' });
  await configureCare(admin, { enabled: false, ownerId: null });
  await expect(monthReport(care, input.period)).rejects.toMatchObject({ code: 'forbidden' });
});

test('RET1. Уход с двумя филиалами, история разрешённых дел, возврат кодов без второй публикации', async () => {
  const { f, admin, care, input } = await setup();
  const packet = {
    ...input,
    portfolio: Buffer.from(
      input.portfolio
        .toString()
        .replace('A,1,1,,linked', 'A,1,0,service,linked')
        .replace('price,outside', 'unknown,unresolved'),
    ),
    control: { ...input.control, paidClose: 0 },
  };
  const preview = await previewMonth(admin, packet);
  if (preview.status === 'rejected') throw Error('preview');
  await publishMonth(admin, packet, { digest: preview.digest, revision: 0, reason: '' });
  const q = { period: input.period, revision: 1 };
  const list = await lossReport(care, q);
  expect(list.items).toMatchObject([
    { code: 'A', scope: 'linked', branches: 2 },
    { code: 'B', scope: 'unresolved', reason: 'unknown' },
  ]);
  const id = list.items[0]!.id;
  const service = await lossReport(care, { ...q, reason: 'service' });
  expect(service.total).toBe(1);
  expect(service.items).toMatchObject([{ code: 'A' }]);
  await expect(lossReport(care, { ...q, reason: 'unknown', id })).rejects.toMatchObject({ code: 'not_found' });
  await expect(lossReport(care, { ...q, reason: 'fake' })).rejects.toMatchObject({ code: 'invalid_input' });
  await pools.root.query(
    `with c as (
 insert into hdt_care_cases(org_id,status,detected_on,contact_due_on,contacted_on,reason_code,version)
 select org,'working','2026-10-31 03:00+05','2026-11-01 03:00+05','2026-11-01 05:00+05','price',2
 from unnest($1::uuid[]) org returning case_id,org_id,contacted_on)
 insert into hdt_care_events(org_id,case_id,event_kind,actor_id,event_on,channel,command_id,payload_hash,note,details)
 select org_id,case_id,'contact',$2,contacted_on,'phone',uuidv7(),'test','secret-note','{}' from c`,
    [[f.orgA.orgId, f.orgB.orgId], f.care.userId],
  );
  await pools.root.query(
    `insert into hdc_settings(code,value) values ('pilot.org_ids',$1::jsonb) on conflict(code) do update set value=excluded.value`,
    [JSON.stringify([f.orgA.orgId])],
  );
  const view = await lossReport(care, { ...q, id });
  expect(view.detail?.cases).toMatchObject([
    { conflict: true, earlier: true, contact: { late: 120 }, events: [{ kind: 'contact', channel: 'phone' }] },
  ]);
  expect(JSON.stringify(view)).not.toContain('secret-note');
  expect(view.detail?.hidden).toBe(1);
  await pools.root.query(
    `insert into hdt_care_events(org_id,case_id,event_kind,actor_id,event_on,command_id,payload_hash,details)
     select org_id,case_id,'assign',$2::uuid,'2026-12-01 00:00+05',uuidv7(),'test',jsonb_build_object('ownerId',$2::uuid)
     from hdt_care_cases where org_id=$1`,
    [f.orgA.orgId, f.care.userId],
  );
  const updated = await lossReport(care, { ...q, id });
  expect(updated.detail?.cases[0]?.events).toMatchObject([
    { kind: 'contact', after: false },
    { kind: 'assign', after: true, assigned: expect.any(String) },
  ]);
  await pools.root.query('delete from hdt_care_losses');
  const old = await lossReport(care, q);
  expect(old.items).toMatchObject([{ code: null, branches: 2 }]);
  expect(old.unavailable).toBe(1);
  expect(await lossReport(care, { ...q, reason: 'unknown' })).toMatchObject({ total: 1, unavailable: 1, items: [] });
  const check = await previewMonth(admin, packet);
  expect(check).toMatchObject({ restore: 1, unchanged: true });
  const consent = { digest: preview.digest, revision: 1, reason: '' };
  await expect(publishMonth(admin, packet, consent)).rejects.toMatchObject({ code: 'changed' });
  await expect(publishMonth(admin, packet, { ...consent, restore: 2 })).rejects.toMatchObject({ code: 'changed' });
  expect(await publishMonth(admin, packet, { ...consent, restore: 1 })).toMatchObject({ restored: true, revision: 1 });
  expect((await lossReport(care, q)).items.map((i) => i.code)).toEqual(['A', 'B']);
  expect((await monthReport(care, input.period)).versions).toHaveLength(1);
  await pools.root.query(`update hdc_settings set value='{"enabled":false,"ownerId":null}' where code='care.pilot'`);
  await expect(lossReport(care, q)).rejects.toMatchObject({ code: 'forbidden' });
  expect((await lossReport(admin, q)).items).toHaveLength(2);
});

test('RET1. Сроки по филиалам, одна причина на плательщика, защищённый список нарушений', async () => {
  const { f, admin, care, input } = await setup();
  const packet = {
    ...input,
    portfolio: Buffer.from(input.portfolio.toString().replace('A,1,1,,linked', 'A,1,0,service,linked')),
    control: { ...input.control, paidClose: 0 },
  };
  const check = await previewMonth(admin, packet);
  if (check.status !== 'final') throw Error('preview');
  await publishMonth(admin, packet, { digest: check.digest, revision: 0, reason: '' });
  await pools.root.query(
    `with cases as (
      insert into hdt_care_cases(org_id,status,detected_on,contact_due_on,contacted_on,reason_code,version)
      select org,'working','2026-11-01 09:00+05','2026-11-02 09:00+05','2026-11-02 11:00+05','product',2
      from unnest($1::uuid[]) org returning *)
     insert into hdt_care_events(org_id,case_id,event_kind,actor_id,event_on,command_id,payload_hash,details)
     select org_id,case_id,'contact',$2,contacted_on,uuidv7(),'test','{}' from cases`,
    [[f.orgA.orgId, f.orgB.orgId], f.care.userId],
  );
  await pools.root.query(
    `insert into hdc_settings(code,value) values ('pilot.org_ids',$1::jsonb) on conflict(code) do update set value=excluded.value`,
    [JSON.stringify([f.orgA.orgId])],
  );
  const query = { stage: 'contact', page: 1 };
  const report = await monthReport(care, input.period, 1, query);
  expect(report.portfolio).toMatchObject({ base: 1, retained: 0, lost: 1 });
  expect(report.reasons).toContainEqual({
    reason: 'service',
    count: 1,
    linked: 1,
    reached: 1,
    lateContacts: 1,
    lateReviews: 0,
  });
  expect(report.reasons).toContainEqual({
    reason: 'price',
    count: 1,
    linked: 0,
    reached: 0,
    lateContacts: 0,
    lateReviews: 0,
  });
  expect(report.staff).toMatchObject([{ contacts: 2, lateContacts: 2 }]);
  expect(report.delays).toMatchObject({ hidden: 1, total: 2, rows: [{ minutes: 120, code: 'A' }] });
  expect(JSON.stringify(report.delays)).not.toContain(f.orgB.orgId);
  expect((await monthReport(care, input.period, 1, { stage: 'review' })).delays?.rows).toEqual([]);
  await expect(monthReport(care, input.period, 1, { stage: 'other' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(monthReport(staffCtx(f.l1), input.period, 1, query)).rejects.toMatchObject({ code: 'forbidden' });
});

test('RET1. Предпросмотр, атомарная публикация и повтор, коррекция под версией, доступ', async () => {
  const { f, admin, care, input } = await setup();
  const preview = await previewMonth(admin, input);
  if (preview.status === 'rejected') throw Error(JSON.stringify(preview));
  expect(preview).toMatchObject({ percent: 50, linkedOpen: 1, revision: 0 });
  expect(JSON.stringify(preview)).not.toContain(f.server.serverId);
  const confirmation = { digest: preview.digest, revision: 0, reason: '' };
  await expect(publishMonth(admin, { ...input, source: 'changed' }, confirmation)).rejects.toMatchObject({
    code: 'changed',
  });
  await expect(publishMonth({ ...admin, freshAuthAt: null }, input, confirmation)).rejects.toMatchObject({
    code: 'stale_session',
  });
  await expect(previewMonth(care, input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(publishMonth(care, input, confirmation)).rejects.toMatchObject({ code: 'forbidden' });
  expect((await monthReport(care, input.period)).versions).toHaveLength(0);
  const both = await Promise.all([publishMonth(admin, input, confirmation), publishMonth(admin, input, confirmation)]);
  expect(both.map((r) => r.revision)).toEqual([1, 1]);
  expect((await pools.root.query('select * from hdt_care_outcomes')).rowCount).toBe(2);
  expect((await pools.root.query("select 1 from hdc_audit_log where action='org.care_imported'")).rowCount).toBe(1);
  for (const actor of [f.l1.actor, f.aUser.actor, f.aAdmin.actor, f.bUser.actor, { type: 'public' } as const]) {
    for (const table of ['hdt_care_imports', 'hdt_care_outcomes', 'hdt_care_losses']) {
      expect((await withActor(actor, (tx) => tx.execute('select * from ' + table))).rows).toHaveLength(0);
    }
  }
  await expect(monthReport(staffCtx(f.l1), input.period)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(lossReport(staffCtx(f.l1), { period: input.period, revision: 1 })).rejects.toMatchObject({
    code: 'forbidden',
  });
  const query = { period: input.period, revision: 1 };
  const saved = await lossReport(care, query);
  expect(saved.items).toMatchObject([{ code: 'B', scope: 'outside', reason: 'price', renewal: 'not_renewed' }]);
  expect((await lossReport(care, { ...query, id: saved.items[0]!.id })).detail?.cases).toHaveLength(0);
  const corrected = { ...input, source: 'updated' };
  const next = await previewMonth(admin, corrected);
  if (next.status === 'rejected') throw Error('preview');
  const replace = { digest: next.digest, revision: 1, reason: 'Сверка с реестром' };
  await expect(publishMonth(admin, corrected, { ...replace, reason: '' })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await expect(publishMonth(admin, corrected, { ...replace, revision: 0 })).rejects.toMatchObject({ code: 'changed' });
  await publishMonth(admin, corrected, replace);
  await expect(lossReport(admin, { ...query, revision: 2, id: saved.items[0]!.id })).rejects.toMatchObject({
    code: 'not_found',
  });
  await expect(lossReport(admin, { ...query, period: '2026-10', id: saved.items[0]!.id })).rejects.toMatchObject({
    code: 'not_found',
  });
  const report = await monthReport(care, input.period);
  expect(report.versions.map((r) => r.revision)).toEqual([2, 1]);
  expect(report.current?.totals).toMatchObject({ percent: 50, renewal: { renewed: 1, notRenewed: 1 } });
  expect((await monthReport(admin, input.period, 1)).current?.source).toBe('fixture');
  // Восстановление старой версии не должно становиться исправлением текущей.
  await pools.root.query(
    'delete from hdt_care_losses where import_id in (select import_id from hdt_care_imports where revision=1)',
  );
  expect(await previewMonth(admin, input)).toMatchObject({ restore: 1, revision: 2, unchanged: false });
  const restore = { ...confirmation, restore: 1, revision: 2 };
  expect(await publishMonth(admin, input, restore)).toMatchObject({ revision: 1, restored: true });
  await expect(publishMonth(admin, input, restore)).rejects.toMatchObject({ code: 'changed' });
  expect((await monthReport(admin, input.period)).current?.revision).toBe(2);
  expect((await lossReport(admin, query)).items[0]?.code).toBe('B');
  expect(
    (await previewMonth(admin, { ...input, links: Buffer.from(input.links.toString().replace('501', '0501')) })).status,
  ).toBe('rejected');
});

test('RET1. Страницы уходов без организаций сверяются с итогом, у кода без связи нет истории', async () => {
  const { admin, care, input } = await setup();
  const packet = {
    ...input,
    links: Buffer.from('payer_key,server_id,external_company_id\n'),
    renewals: undefined,
    control: { rows: 26, links: 0, paidOpen: 26, paidClose: 0 },
    portfolio: Buffer.from(
      'payer_key,paid_open,paid_close,reason_code,hub_scope\n' +
        Array.from({ length: 26 }, (_, i) => 'P' + (99 - i) + ',1,0,unknown,outside').join('\n'),
    ),
  };
  const check = await previewMonth(admin, packet);
  if (check.status !== 'final') throw Error(JSON.stringify(check));
  await publishMonth(admin, packet, { digest: check.digest, revision: 0, reason: '' });
  const q = { period: input.period, revision: 1 };
  const a = await lossReport(care, q);
  const b = await lossReport(care, { ...q, page: 2 });
  expect(a.more).toBe(true);
  expect(b.more).toBe(false);
  expect(a.items).toHaveLength(25);
  expect(b.items).toMatchObject([{ code: 'P99', renewal: null, branches: 0 }]);
  expect(new Set([...a.items, ...b.items].map((r) => r.code)).size).toBe(check.lost);
  expect((await lossReport(care, { ...q, id: b.items[0]!.id, page: 2 })).detail?.cases).toEqual([]);
  await expect(lossReport(care, { ...q, page: 3 })).rejects.toMatchObject({ code: 'not_found' });
});

test('RET1. Запросы извне и без полномочий отклонены, неполная сверка не заменяет отчёт', async () => {
  const { admin, care, input } = await setup();
  const request = (origin = env.HUB_URL) => {
    const data = new FormData();
    for (const k of ['portfolio', 'links', 'renewals'] as const)
      data.set(k, new File([new Uint8Array(input[k])], k + '.csv'));
    for (const [k, v] of Object.entries({
      mode: 'preview',
      period: input.period,
      source: input.source,
      asOf: input.asOf,
      rows: '2',
      linksCount: '2',
      paidOpen: '2',
      paidClose: '1',
      renewalCount: '2',
    }))
      data.set(k, v);
    return new Request(env.HUB_URL + '/api/agent/care-month', { method: 'POST', headers: { origin }, body: data });
  };
  for (const ctx of [null, care]) expect((await careMonthResponse(ctx, request())).status).toBe(403);
  expect((await careMonthResponse(admin, request('https://other.example'))).status).toBe(403);
  const preview = await (await careMonthResponse(admin, request())).json();
  expect(preview).toMatchObject({ status: 'final', percent: 50 });
  await publishMonth(admin, input, { revision: 0, digest: preview.digest, reason: '' });
  const incomplete = { ...input, control: { ...input.control, rows: 3 } };
  const check = await previewMonth(admin, incomplete);
  if (check.status === 'rejected') throw Error('preview');
  expect(check.percent).toBeNull();
  await expect(
    publishMonth(admin, incomplete, { revision: 1, digest: check.digest, reason: 'Неполный отчёт' }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await monthReport(care, input.period)).current?.revision).toBe(1);
});

test.each(['hdt_care_outcomes', 'hdt_care_losses'])(
  'RET1. Сбой записи в %s не оставляет версию, связи, коды и аудит',
  async (table) => {
    const { admin, input } = await setup();
    const preview = await previewMonth(admin, input);
    if (preview.status === 'rejected') throw Error('preview');
    await pools.root.query(`alter table ${table} add constraint fail_insert check (false) not valid`);
    try {
      await expect(publishMonth(admin, input, { digest: preview.digest, revision: 0, reason: '' })).rejects.toThrow();
      expect((await monthReport(admin, input.period)).versions).toHaveLength(0);
      expect((await pools.root.query('select 1 from hdt_care_losses')).rowCount).toBe(0);
      expect((await pools.root.query('select 1 from hdt_care_outcomes')).rowCount).toBe(0);
      expect((await pools.root.query("select 1 from hdc_audit_log where action='org.care_imported'")).rowCount).toBe(0);
    } finally {
      await pools.root.query(`alter table ${table} drop constraint fail_insert`);
    }
  },
);

test('RET1 К09. Сбой записи уходов не меняет опубликованную версию, повтор безопасен', async () => {
  const { admin, input } = await setup();
  const preview = await previewMonth(admin, input);
  if (preview.status !== 'final') throw Error('Пакет не готов');
  await publishMonth(admin, input, { digest: preview.digest, revision: 0, reason: '' });
  const fix = { ...input, portfolio: Buffer.from(input.portfolio.toString().replace('price', 'service')) };
  const next = await previewMonth(admin, fix);
  if (next.status !== 'final') throw Error('Не удалось проверить исправление');
  const confirm = { digest: next.digest, revision: 1, reason: 'Уточнена причина' };
  await pools.root.query('alter table hdt_care_losses add constraint ret1_test_stop check (false) not valid');
  try {
    await expect(publishMonth(admin, fix, confirm)).rejects.toThrow();
    const report = await monthReport(admin, input.period);
    expect(report.versions).toHaveLength(1);
    expect(report.current?.totals.reasons).toMatchObject({ price: 1 });
    expect((await pools.root.query('select 1 from hdt_care_outcomes')).rowCount).toBe(2);
  } finally {
    await pools.root.query('alter table hdt_care_losses drop constraint ret1_test_stop');
  }
  await publishMonth(admin, fix, confirm);
  expect((await publishMonth(admin, fix, confirm)).unchanged).toBe(true);
  const report = await monthReport(admin, input.period);
  expect(report.versions).toHaveLength(2);
  expect(report.current?.totals.reasons).toMatchObject({ service: 1 });
});

test('RET1 P0. При равных остатках новый плательщик не скрывает уход и филиалы не удваивают оплату', async () => {
  const { admin, care, input } = await setup();
  const data = { ...input, control: { ...input.control, rows: 3, paidClose: 2 },
    portfolio: Buffer.from(input.portfolio.toString() + '\nC,0,1,,outside') };
  const preview = await previewMonth(admin, data);
  if (preview.status !== 'final') throw Error('Ожидается сверенный месяц');
  await publishMonth(admin, data, { digest: preview.digest, revision: 0, reason: '' });
  expect((await monthReport(care, data.period)).current?.totals).toMatchObject({
    paidOpen: 2, paidClose: 2, retained: 1, added: 1, lost: 1, percent: 50, linkedOpen: 1,
  });
  const losses = await lossReport(care, { period: data.period, revision: 1 });
  expect(losses.items).toMatchObject([{ code: 'B', reason: 'price', renewal: 'not_renewed' }]);
});
