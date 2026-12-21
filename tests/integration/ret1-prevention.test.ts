import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { careBoard, configureCare, previewCare, runCare, openCare } from '@/modules/hdt/api/client-care';
import { checkFeed, publishFeed, setPrevention, preventionDesk, warningQuality, exportTrend } from '@/modules/hdt/api/care-prevention';
import { observeTx } from '@/modules/hdt/core/care-observation';
import { headers } from '@/modules/hdt/care-prevention';
import { previewMonth, publishMonth } from '@/modules/hdt/api/care-import';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

const now = new Date('2026-12-01T11:00:00+05:00');
const scan = { type: 'system', job: 'care.evaluate' } as const;

async function prepare() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff), care = staffCtx(f.care);
  await setPilotOrg(admin, { orgId: f.orgA.orgId, pilot: true });
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  const load = (kind: keyof typeof headers, date: string, data: string) => ({
    kind, date, source: 'test', count: 1, file: Buffer.from(headers[kind] + '\n' + data),
  });
  const usage = (date: string, seats: number) => load('usage', date,
    f.server.serverId + ',501,standard,' + seats + ',1,2026-10-01T00:00:00+05:00,2026-09-01T00:00:00+05:00,full');
  const publish = async (packet: ReturnType<typeof load>) => {
    const { digest, revision } = await checkFeed(admin, packet);
    return publishFeed(admin, packet, { digest, revision, reason: revision ? 'Уточнение' : '' });
  };
  return { f, admin, care, load, usage, publish };
}

test('RET1. Импорт по ролям, исправление, повтор и устаревшая версия', async () => {
  const { f, admin, care, usage, publish } = await prepare();
  const file = usage('2026-11-30', 80);
  await expect(checkFeed(care, file)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(preventionDesk(staffCtx(f.l1), now)).rejects.toMatchObject({ code: 'forbidden' });
  const { digest, revision } = await checkFeed(admin, file);
  await expect(publishFeed(admin, usage('2026-11-30', 1), { digest, revision, reason: '' })).rejects.toMatchObject({ code: 'changed' });
  await publish(file);
  await publish(file);
  await publish(usage('2026-11-30', 83));
  await expect(publishFeed(admin, file, { digest, revision, reason: 'Старая версия' })).rejects.toMatchObject({ code: 'changed' });
  expect((await pools.root.query('select 1 from hdt_care_feeds')).rowCount).toBe(2);
  const hidden = await withActor(staffCtx(f.l1).actor, (tx) => tx.execute('select 1 from hdt_care_feeds'));
  expect(hidden.rows).toHaveLength(0);
});

test('RET1. Падение мест и тишина дают одно дело. Просмотр не отправляет задач, старый срез не открывает дело', async () => {
  const { admin, care, usage, publish } = await prepare();
  await publish(usage('2026-10-31', 100));
  await publish(usage('2026-11-30', 80));
  await runCare(scan, now);
  expect((await careBoard(care, {})).total).toBe(0);
  await setPrevention(admin, { seats: true, logins: true, calendar: true });
  expect((await previewCare(admin, now)).rows[0]?.flags).toEqual(expect.arrayContaining(['licences_drop','no_login_14d']));
  await runCare(scan, new Date('2026-12-03T08:00:00Z'));
  expect((await careBoard(care, {})).total).toBe(0);
  await runCare(scan, now);
  await runCare(scan, now);
  await runCare(scan, new Date('2026-12-03T08:00:00Z'));
  const board = await careBoard(care, { risk: true }, now);
  expect(board.rows).toHaveLength(1);
  expect(board.rows[0]?.signals).toHaveLength(2);
  expect((await pools.root.query("select 1 from hdt_care_reminders where reminder_kind='risk_task'")).rowCount).toBe(1);
});

test('RET1. При отсутствии источника подтверждённых повторов число неизвестно, список клиентов доступен', async () => {
  const { f, care } = await prepare();
  const { rows: [source] } = await pools.root.query<{ available: boolean }>(
    "select to_regclass('public.hdt_repeat_reviews') is not null as available",
  );
  const desk = await preventionDesk(care, now);
  expect(desk.repeatsAvailable).toBe(source!.available);
  expect(desk.rows.find((r) => r.orgId === f.orgA.orgId)?.repeats).toBe(source!.available ? 0 : null);
});

test('RET1. План продления даёт напоминание, без ложного дела. При отмене запись исчезает', async () => {
  const { f, admin, care, load, publish } = await prepare();
  await setPrevention(admin, { seats: false, logins: false, calendar: true });
  const plan = (state: string) => load('schedule', '2026-11-30', f.server.serverId + ',501,2026-12-08,' + state);
  await publish(plan('planned'));
  await Promise.all([runCare(scan, now), runCare(scan, now)]);
  expect((await careBoard(care, {})).total).toBe(0);
  expect((await preventionDesk(care, now)).rows[0]?.step).toBe(7);
  expect((await pools.root.query("select 1 from hdn_notifications where payload->>'reason'='renewal_due'")).rowCount).toBe(1);
  await publish(load('schedule', '2026-11-30', f.server.serverId + ',501,2026-12-15,planned'));
  await runCare(scan, now);
  expect((await preventionDesk(care, now)).rows[0]?.step).toBe(14);
  expect((await pools.root.query("select 1 from hdn_notifications where payload->>'reason'='renewal_due'")).rowCount).toBe(2);
  await publish(plan('cancelled'));
  expect((await preventionDesk(care, now)).rows[0]?.step).toBeNull();
});

test('RET1. Сумма только по сверенным уходам и версии, доступна администратору', async () => {
  const { f, admin, care, load, publish } = await prepare();
  const month = { period: '2026-11', source: 'test', asOf: '2026-12-01',
    control: { rows: 1, links: 1, paidOpen: 1, paidClose: 0 },
    portfolio: Buffer.from('payer_key,paid_open,paid_close,reason_code,hub_scope\nC002,1,0,service,linked'),
    links: Buffer.from('payer_key,server_id,external_company_id\nC002,' + f.server.serverId + ',501') };
  const check = await previewMonth(admin, month);
  if (check.status !== 'final') throw Error('Не сверено');
  await publishMonth(admin, month, { digest: check.digest, revision: 0, reason: '' });
  const amounts = load('amounts', '2026-11-30', 'C002,USD,120.25');
  await expect(checkFeed(admin, load('amounts', '2026-11-30', 'BAD,USD,100'))).rejects.toThrow();
  await publish(amounts);
  await expect(setPrevention(admin, { seats:false, logins:false, calendar:false, historyFrom:'2099-01-01' })).rejects.toMatchObject({ code:'invalid_input' });
  const q = await warningQuality(care, month.period);
  expect(q?.verified).toBe(false);
  expect([...(q?.groups.values() ?? [])]).toEqual([{ base: 1, lost: 1 }]);
  await setPrevention(admin, { seats:false, logins:false, calendar:false, historyFrom:'2026-09-01' });
  expect(await warningQuality(care, month.period)).toMatchObject({ verified: true,
    observed: { all: 1, lost: 1, hits: 0, warned: 0 }, validation: null });
  await expect(exportTrend({ ...care, freshAuthAt: new Date(0) })).rejects.toMatchObject({code:'stale_session'});
  expect((await exportTrend(care)).split('\r\n')[1]).toBe('2026-11,1,1,0,1,0,0,1');
  expect((await preventionDesk(admin)).months[0]?.amounts).toEqual({ USD: '120.25' });
  expect((await preventionDesk(care)).months[0]?.amounts).toBeNull();
  const hidden = await withActor(care.actor, (tx) => tx.execute("select 1 from hdt_care_feeds where feed_kind='amounts'"));
  expect(hidden.rows).toHaveLength(0);
});

test('RET1 К10. Полный расчёт 5 001 организации, только пилот получает дела. Остановка между организациями', async () => {
  const { f, admin, publish, load } = await prepare();
  await setPilotOrg(admin, { orgId: f.orgB.orgId, pilot: true });
  const extra = await pools.root.query<{id:string; code:string}>(`
    insert into hdu_organizations(server_id,external_company_id,name)
    select $1,'load-'||n,'RET '||n from generate_series(1,4999) n
    returning org_id as id, external_company_id as code`, [f.server.serverId]);
  const list = [{ id:f.orgA.orgId, code:'501' },{ id:f.orgB.orgId, code:'502' }, ...extra.rows];
  const packet = load('usage','2026-11-30',list.map((r) =>
    f.server.serverId + ',' + r.code + ',standard,40,1,,2026-10-01T00:00:00+05:00,full').join('\n'));
  await publish({ ...packet, count: list.length });
  const options = { seats:false, logins:true, calendar:false };
  await setPrevention(admin, options);
  const snapshot = await withActor(scan, (tx) => observeTx(tx, now, options));
  const flagged = list.filter(({id}) => snapshot.forOrg(id).flags.includes('no_login_14d')).map((r) => r.id);
  expect(new Set(flagged).size).toBe(5001);
  expect((await previewCare(admin, now)).rows).toHaveLength(2);
  // Моделируем отключение в момент завершения первой транзакции. Только одноразовая тестовая БД.
  await pools.root.query(`create function ret1_stop() returns trigger language plpgsql security definer
    set search_path=pg_catalog,public as $$ begin
      update public.hdc_settings set value=jsonb_set(value,'{enabled}','false') where code='care.pilot';
      return new;
    end $$;
    create trigger ret1_stop after insert on hdt_care_cases for each row execute function ret1_stop()`);
  try {
    await runCare(scan, now);
    await runCare(scan, now);
    expect((await pools.root.query('select org_id from hdt_care_cases')).rowCount).toBe(1);
    expect((await pools.root.query('select org_id from hdt_care_reminders')).rowCount).toBe(1);
  } finally {
    await pools.root.query('drop trigger ret1_stop on hdt_care_cases; drop function ret1_stop()');
  }
}, 45_000);

test('RET1 К12. Для категории A план разговора исключает повторный обзвон и второе напоминание', async () => {
  const { f, admin, care, publish, load } = await prepare();
  await pools.root.query("update hdu_organizations set category='A' where org_id=$1",[f.orgA.orgId]);
  const date = now;
  expect((await preventionDesk(care, date)).rows[0]?.call).toBe(true);
  await openCare(care, { orgId:f.orgA.orgId, reason:'other', commandId:randomUUID(), note:'Согласовать план' }, date);
  expect((await preventionDesk(care, date)).rows[0]?.call).toBe(false);
  await setPrevention(admin, { seats:false,logins:false,calendar:true });
  await publish(load('schedule','2026-11-30',f.server.serverId + ',501,2026-12-08,planned'));
  await runCare(scan, now);
  expect((await pools.root.query("select 1 from hdn_notifications where payload->>'reason'='renewal_due'")).rowCount).toBe(0);
});

test('RET1 К13. Отдельный знаменатель охвата, C005 вне Hub. Из двух предупреждений один уход, замечен единственный уход', async () => {
  const { f, admin, care } = await prepare();
  const third = (await pools.root.query<{id:string}>(
    "insert into hdu_organizations(server_id,external_company_id,name) values ($1,'503','Тест 3') returning org_id as id",
    [f.server.serverId])).rows[0]!;
  for (const orgId of [f.orgB.orgId,third.id]) await setPilotOrg(admin, {orgId,pilot:true});
  for (const orgId of [f.orgA.orgId,f.orgB.orgId])
    await openCare(care, {orgId, reason:'leaving', commandId:randomUUID(), note:'Тест'},new Date('2026-10-15T00:00:00Z'));
  const month = { period:'2026-11',source:'test',asOf:'2026-12-01',control:{rows:4,links:3,paidOpen:4,paidClose:3},
    portfolio:Buffer.from('payer_key,paid_open,paid_close,reason_code,hub_scope\nC001,1,1,,linked\nC002,1,0,service,linked\nC003,1,1,,linked\nC005,1,1,,outside'),
    links:Buffer.from('payer_key,server_id,external_company_id\n' + [1,2,3].map((i) => 'C00'+i+','+f.server.serverId+',50'+i).join('\n')) };
  const check = await previewMonth(admin,month);
  if (check.status !== 'final') throw Error('Не сверено');
  await publishMonth(admin, month, {digest:check.digest,revision:0,reason:''});
  await setPrevention(admin, { seats:false, logins:false, calendar:false, historyFrom:'2026-10-01' });
  expect(await warningQuality(care,month.period)).toMatchObject({ verified:true, observed:{all:3,lost:1,warned:2,hits:1} });
  await setPilotOrg(admin,{orgId:third.id,pilot:false});
  expect((await warningQuality(care,month.period))?.verified).toBe(false);
});

test('RET1. Через 30, 60 и 90 дней показываем только полный срез нужной даты и действующую версию', async () => {
  const { f, care, usage, publish } = await prepare();
  await openCare(care, { orgId:f.orgA.orgId, commandId:randomUUID(), reason:'problem',note:'Пример' },
    new Date('2026-08-31T19:00:00Z'));
  await publish(usage('2026-10-01',50));
  await publish(usage('2026-10-31',40));
  const partial = usage('2026-10-31',20);
  await publish({ ...partial,file:Buffer.from(partial.file.toString().replace('full','partial')) });
  const unpaid = usage('2026-11-30',0);
  await publish({ ...unpaid,file:Buffer.from(unpaid.file.toString().replace(',0,1,',',0,0,')) });
  const states = async (at: Date) => (await preventionDesk(care, at)).rows[0]!.follow.map((r) => r.state);
  expect(await states(new Date('2026-11-30T10:00:00Z'))).toEqual(['paid','missing','early']);
  expect(await states(now)).toEqual(['paid','missing','unpaid']);
});

test('RET1 P0. Отключение закрывает экспорт сотрудника, диагностика и импорт остаются у администратора', async () => {
  const { admin, care, f, publish, usage } = await prepare();
  await configureCare(admin, { enabled: false, ownerId: f.care.userId });
  await publish(usage('2026-11-30', 80));
  await expect(previewCare(care, now)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(exportTrend(care)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(exportTrend(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
  await setPrevention(admin, { seats: true, logins: true, calendar: true });
  await runCare(scan, now);
  const result = await previewCare(admin, now);
  expect(result.control.enabled).toBe(false);
  expect(result.rows[0]?.issues).toEqual(['baseline', 'schedule']);
  expect((await pools.root.query("select 1 from hdn_notifications where payload->>'reason'='care_data'")).rowCount).toBe(0);
});

test('RET1 P0. Пропущенный день, один сигнал администратору, восстановление и повтор без дубликатов', async () => {
  const { admin, f, usage, publish, load } = await prepare();
  await publish(usage('2026-11-29', 80));
  await setPrevention(admin, { seats: true, logins: true, calendar: true });
  const trial = await previewCare(admin, now);
  expect(trial.control).toMatchObject({ expected: '2026-11-30', baseline: '2026-10-31', day: '2026-11-29' });
  expect(trial.rows[0]?.issues).toEqual(['usage', 'schedule']);
  expect(trial.rows[0]?.flags).toEqual([]);
  const alerts = async () => (await pools.root.query(
    "select user_id, payload from hdn_notifications where payload->>'reason'='care_data'")).rows;
  await runCare(scan, new Date('2026-12-01T08:49:00+05:00'));
  expect(await alerts()).toHaveLength(0);
  await Promise.all([runCare(scan, now), runCare(scan, now)]);
  expect(await alerts()).toEqual([{ user_id: f.adminStaff.userId, payload: { reason: 'care_data', day: '2026-12-01' } }]);
  await publish(usage('2026-10-31', 100));
  await publish(usage('2026-11-30', 80));
  await publish(load('schedule','2026-11-30',f.server.serverId + ',501,2026-12-08,planned'));
  expect((await previewCare(admin, now)).rows[0]?.issues).toEqual([]);
  await runCare(scan, now);
  await runCare(scan, now);
  expect(await alerts()).toHaveLength(1);
  expect((await pools.root.query('select 1 from hdt_care_cases')).rowCount).toBe(1);
});

test('RET1 P0. Последний успех, задержка, сбой и восстановление заданий различаются', async () => {
  const { admin } = await prepare();
  const inserted: string[] = [];
  const record = async (name: string, state: string, minutes: number) => {
    const result = await pools.root.query(
      'insert into pgboss.job(name,state,completed_on) values ($1,$2,$3) returning id',
      [name, state, new Date(+now - minutes * 60_000)]);
    inserted.push(result.rows[0].id);
  };
  try {
    await record('care.evaluate', 'completed', 76);
    await record('care.due', 'completed', 7);
    await record('care.due', 'failed', 5);
    const status = async () => (await previewCare(admin, now)).control.jobs.map((j) => j.status);
    expect(await status()).toEqual(['late', 'failed']);
    await record('care.evaluate', 'completed', 75);
    await record('care.due', 'completed', 1);
    expect(await status()).toEqual(['ok', 'ok']);
  } finally {
    await pools.root.query('delete from pgboss.job where id = any($1::uuid[])', [inserted]);
  }
});

test('RET1 P0. Неполный срез и пропуск организации не означают отказ клиента', async () => {
  const { admin, f, load, publish } = await prepare();
  await setPilotOrg(admin, { orgId: f.orgB.orgId, pilot: true });
  await setPrevention(admin, { seats: true, logins: true, calendar: false });
  await publish(load('usage', '2026-11-30', f.server.serverId + ',501,standard,,1,,,partial'));
  const { rows } = await previewCare(admin, now);
  expect(rows.find((r) => r.orgId === f.orgA.orgId)?.issues).toEqual(['partial']);
  expect(rows.find((r) => r.orgId === f.orgB.orgId)?.issues).toEqual(['usage']);
  expect(rows.flatMap((r) => r.flags)).toEqual([]);
  await runCare(scan, now);
  expect((await pools.root.query('select 1 from hdt_care_cases')).rowCount).toBe(0);
});
