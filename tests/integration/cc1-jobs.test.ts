import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import * as training from '@/modules/hdt/api/contact-quality-training';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard } from '@/modules/hdt/api/contacts';
import { changeCampaign, listCampaigns } from '@/modules/hdt/api/contact-campaigns';
import {
  stageImport,
  contactJobs,
  finishImport,
  cancelContactJob,
  queueTraining,
  trainingResult,
  runContactJobs,
} from '@/modules/hdt/api/contact-jobs';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';
import { pools } from './helpers/db';

channelsPerTest();
const worker = { type: 'system', job: 'contact.process' } as const;
const header = 'organization,contact,goal,due';
async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff),
    care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  const due = new Date(Date.now() + 4 * 86400000).toISOString();
  const plan = { name: 'Пробная кампания', goal: 'check', mode: 'manual', limit: 5, team: [f.care.userId], ids: [], due };
  const line = [orgId, f.aUser.userId, 'check', due].join(',');
  return { admin, care, f, orgId, plan, line };
}

test('П12, П29. 10 000 строк, повторы между частями, возобновление и явное подтверждение', async () => {
  const { admin, care, plan, line, f } = await setup();
  const id = randomUUID();
  const chunk = (part: number) => ({ id, part, total: 10000, plan, csv: [header, ...Array(500).fill(line)].join('\n') });
  await expect(stageImport(care, chunk(0))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(stageImport(admin, { ...chunk(0), total: 10001 })).rejects.toMatchObject({ code: 'invalid_input' });
  await stageImport(admin, chunk(0));
  await stageImport(admin, chunk(0));
  await expect(
    stageImport(admin, { ...chunk(0), csv: chunk(0).csv.replace(f.aUser.userId, f.bUser.userId) }),
  ).rejects.toMatchObject({ code: 'changed' });
  await expect(finishImport(admin, id)).rejects.toMatchObject({ code: 'changed' });
  await runContactJobs(worker, 1);
  expect(await contactJobs(admin)).toMatchObject([{ id, processed: 500, total: 10000 }]);
  for (let part = 1; part < 20; part++) await stageImport(admin, chunk(part));
  await setSetting('cc1.campaigns', false);
  await runContactJobs(worker);
  expect((await contactJobs(admin))[0]?.processed).toBe(500);
  await setSetting('cc1.campaigns', true);
  await Promise.all([runContactJobs(worker), runContactJobs(worker)]);
  expect((await contactJobs(admin))[0]?.processed).toBe(10000);
  expect((await contactBoard(admin, {})).tasks).toHaveLength(0);
  const campaign = await finishImport(admin, id);
  expect(await finishImport(admin, id)).toBe(campaign);
  const [draft] = await listCampaigns(admin);
  expect(draft!.rules.rows).toHaveLength(10000);
  expect(draft!.rules.rows[500]).toMatchObject({ line: 502, reason: 'duplicate' });
  expect(draft!.rules.ids).toHaveLength(1);
  expect((await contactBoard(admin, {})).tasks).toHaveLength(0);
  await changeCampaign(admin, { kind: 'launch', id: campaign, version: 1 });
  expect((await contactBoard(admin, {})).tasks).toHaveLength(1);
}, 90000);

test('П13, П28, П30. Отмена удаляет данные и не воскрешает команду. Изменение состава до подтверждения', async () => {
  const { admin, plan, line, f } = await setup();
  const req = {
    id: randomUUID(),
    part: 0,
    total: 2,
    plan,
    csv: header + '\n' + line + '\n' + line.replace(f.aUser.userId, f.bUser.userId),
  };
  await stageImport(admin, req);
  const other = staffCtx(await staffWithRole('admin'));
  expect(await contactJobs(other)).toEqual([]);
  await expect(cancelContactJob(other, req.id)).rejects.toMatchObject({ code: 'not_found' });
  expect(await contactJobs(admin)).toHaveLength(1);
  await cancelContactJob(admin, req.id);
  await cancelContactJob(admin, req.id);
  const erased = await pools.root.query('select payload, result, status from hdt_contact_jobs where job_id=$1', [req.id]);
  expect(erased.rows).toEqual([{ status: 'cancelled', payload: {}, result: {} }]);
  const audit = await pools.root.query("select actor_id from hdc_audit_log where object_id=$1 and diff->>'kind'='jobCancelled'", [req.id]);
  expect(audit.rows).toEqual([{ actor_id: admin.actor.userId }]);
  await expect(stageImport(admin, req)).rejects.toMatchObject({ code: 'changed' });
  expect(await contactJobs(admin)).toEqual([]);
  const id = randomUUID();
  await stageImport(admin, { ...req, id });
  await runContactJobs(worker);
  await pools.root.query("update hdu_memberships set state='passive' where user_id=$1", [f.aUser.userId]);
  await finishImport(admin, id);
  const [draft] = await listCampaigns(admin);
  expect(draft!.rules.ids).toHaveLength(0);
  expect(draft!.rules.rows.map((r) => r.reason)).toEqual(['person', 'person']);
});

test('П24, П30. Приостановка импорта, отключение расшифровки и анализа не смешивают очереди', async () => {
  const { admin, plan, line } = await setup();
  const request = { id: randomUUID(), part: 0, total: 1, plan, csv: header + '\n' + line };
  await stageImport(admin, request);
  await setSetting('cc1.analysis', true);
  await setSetting('cc1.transcription', true);
  const phone = { id: randomUUID(), language: 'ru', channel: 'phone' };
  const chat = { id: randomUUID(), language: 'ru', channel: 'chat' };
  await queueTraining(admin, phone);
  await queueTraining(admin, chat);
  await setSetting('cc1.campaigns', false);
  await setSetting('cc1.transcription', false);
  await expect(queueTraining(admin, { ...phone, id: randomUUID() })).rejects.toMatchObject({ code: 'forbidden' });
  await runContactJobs(worker);
  expect(await trainingResult(admin, phone.id)).toMatchObject({ status: 'disabled' });
  expect(await trainingResult(admin, chat.id)).toMatchObject({ status: 'draft' });
  expect((await contactJobs(admin))[0]?.processed).toBe(0);
  await setSetting('cc1.analysis', false);
  await expect(queueTraining(admin, { ...chat, id: randomUUID() })).rejects.toMatchObject({ code: 'forbidden' });
  await runContactJobs(worker);
  await setSetting('cc1.campaigns', true);
  await setSetting('cc1.transcription', true);
  await setSetting('cc1.analysis', true);
  for (const sample of [phone, chat]) {
    await expect(queueTraining(admin, sample)).rejects.toMatchObject({ code: 'changed' });
    expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'disabled' });
  }
  const next = { ...phone, id: randomUUID() };
  await queueTraining(admin, next);
  await Promise.all([runContactJobs(worker), runContactJobs(worker)]);
  expect(await trainingResult(admin, next.id)).toMatchObject({ status: 'draft' });
  expect((await contactJobs(admin))[0]?.processed).toBe(1);
  const campaign = await finishImport(admin, request.id);
  expect(await finishImport(admin, request.id)).toBe(campaign);
  expect(await listCampaigns(admin)).toHaveLength(1);
});

test('П24-П26. Восстановление учебного задания, отмена согласия, истечение срока и запрет реальных данных', async () => {
  const { admin, care } = await setup();
  await setSetting('cc1.analysis', true);
  await setSetting('cc1.transcription', true);
  const sample = { id: randomUUID(), language: 'ru', channel: 'phone' };
  await expect(queueTraining(admin, { ...sample, text: 'текст' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(queueTraining(care, sample)).rejects.toMatchObject({ code: 'forbidden' });
  await queueTraining(admin, sample);
  await queueTraining(admin, sample);
  expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'queued' });
  await pools.root.query(
    "update hdt_contact_jobs set status='processing',lease_id=uuidv7(),lease_until=now()+interval '1 minute' where job_id=$1",
    [sample.id],
  );
  await runContactJobs(worker);
  expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'processing' });
  await pools.root.query("update hdt_contact_jobs set lease_until=now()-interval '1 minute' where job_id=$1", [sample.id]);
  await Promise.all([runContactJobs(worker), runContactJobs(worker)]);
  expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'draft', model: 'local-v3' });
  await setSetting('cc1.transcription', false);
  expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'disabled' });
  await runContactJobs(worker);
  await setSetting('cc1.transcription', true);
  expect(await trainingResult(admin, sample.id)).toMatchObject({ status: 'disabled' });
  await pools.root.query("update hdt_contact_jobs set expires_on=now()-interval '1 second' where job_id=$1", [sample.id]);
  await runContactJobs(worker);
  expect((await pools.root.query('select * from hdt_contact_jobs where job_id=$1', [sample.id])).rowCount).toBe(0);
});

test('П24, П25. Отзыв в ходе вычисления, смена роли и сбой без остановки очереди', async () => {
  const { admin } = await setup();
  await setSetting('cc1.analysis', true);
  const submit = async (example: number) => {
    const request = { id: randomUUID(), language: 'ru', channel: 'chat', example };
    await queueTraining(admin, request);
    await queueTraining(admin, request);
    return request.id;
  };
  const first = await submit(1);
  const second = await submit(2);
  const run = training.runTrainingExample;
  const spy = vi.spyOn(training, 'runTrainingExample');
  try {
    spy.mockRejectedValueOnce(new Error('TEST-SENSITIVE'));
    await runContactJobs(worker);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await trainingResult(admin, first)).toEqual({ status: 'manual' });
    expect(await trainingResult(admin, second)).toMatchObject({ status: 'draft' });
    await pools.root.query("update hdt_contact_jobs set expires_on=now()-interval '1 second' where job_id=$1", [second]);
    await expect(trainingResult(admin, second)).rejects.toMatchObject({ code: 'not_found' });
    for (const disabled of ['analysis', 'role']) {
      const id = await submit(disabled === 'analysis' ? 3 : 4);
      spy.mockImplementationOnce(async (input) => {
        const answer = await run(input);
        if (disabled === 'analysis') await setSetting('cc1.analysis', false);
        else await pools.root.query("update hdu_staff set role='agent_l2' where user_id=$1", [admin.actor.userId]);
        return answer;
      });
      await runContactJobs(worker);
      const row = await pools.root.query(
        'select status,payload,result,lease_id from hdt_contact_jobs where job_id=$1', [id],
      );
      expect(row.rows).toEqual([{ status: 'cancelled', payload: {}, result: {}, lease_id: null }]);
      const audit = await pools.root.query("select diff from hdc_audit_log where object_id=$1 and diff->>'kind'='jobStopped'", [id]);
      expect(audit.rows).toHaveLength(1);
      await setSetting('cc1.analysis', true);
    }
    expect(spy).toHaveBeenCalledTimes(4);
  } finally {
    spy.mockRestore();
  }
});

test('П12-П13. Запуск и остановка списка из 10 000 разных организаций', async () => {
  const { admin, f, plan, orgId } = await setup();
  const orgs = await pools.root.query<{ org_id: string }>(
    `
   with created as (
     insert into hdu_organizations(server_id,external_company_id,name)
     select o.server_id, 'cc1-'||n, 'Тест '||n from hdu_organizations o cross join generate_series(1,10000) n
     where o.org_id=$1 returning org_id
   )
   insert into hdu_memberships(org_id,user_id,role,source)
   select c.org_id,m.user_id,m.role,m.source from created c join hdu_memberships m on m.org_id=$1 and m.user_id=$2
   returning org_id`,
    [orgId, f.aUser.userId],
  );
  const ids = orgs.rows.map((o) => o.org_id);
  expect(ids).toHaveLength(10000);
  await setSetting('cc1.org_ids', ids);
  const id = randomUUID();
  for (let part = 0; part < 20; part++) {
    const lines = ids.slice(part * 500, part * 500 + 500).map((org) => [org, f.aUser.userId, 'check', plan.due].join(','));
    await stageImport(admin, { id, part, total: 10000, plan, csv: [header, ...lines].join('\n') });
  }
  await runContactJobs(worker);
  const campaign = await finishImport(admin, id);
  await changeCampaign(admin, { kind: 'launch', id: campaign, version: 1 });
  const count = async (status: string) =>
    (
      await pools.root.query('select count(distinct org_id)::int n from hdt_contact_tasks where campaign_id=$1 and status=$2', [
        campaign,
        status,
      ])
    ).rows[0].n;
  expect(await count('ready')).toBe(10000);
  await changeCampaign(admin, { kind: 'cancel', id: campaign, version: 2 });
  expect(await count('cancelled')).toBe(10000);
}, 120000);

test('П25-П26. Встроенные примеры всех шести групп и ограничение учебной очереди', async () => {
  const { admin } = await setup();
  await setSetting('cc1.analysis', true);
  await setSetting('cc1.transcription', true);
  const inputs = ['ru', 'uz', 'en'].flatMap((language) =>
    ['chat', 'phone'].map((channel) => ({ id: randomUUID(), language, channel })),
  );
  for (const input of inputs) await queueTraining(admin, input);
  await runContactJobs(worker);
  for (const input of inputs) expect(await trainingResult(admin, input.id)).toMatchObject({ status: 'draft', model: 'local-v3' });
  for (const [example, reason] of [
    [30, 'critical'],
    [40, 'insufficient'],
  ] as const) {
    const sample = { ...inputs[0], id: randomUUID(), example };
    await queueTraining(admin, sample);
    await runContactJobs(worker);
    const result = await trainingResult(admin, sample.id);
    expect(result).toMatchObject({ status: 'manual', reason });
    expect(result).not.toHaveProperty('score');
    if (reason === 'critical') expect(result).toMatchObject({ source: 'a', analysis: { criticalSource: 'a' } });
    else expect(result).not.toHaveProperty('analysis');
  }
  for (let i = 8; i < 30; i++) await queueTraining(admin, { ...inputs[0], id: randomUUID() });
  await expect(queueTraining(admin, { ...inputs[0], id: randomUUID() })).rejects.toMatchObject({ code: 'forbidden' });
  await queueTraining(admin, inputs[0]);
}, 30000);
