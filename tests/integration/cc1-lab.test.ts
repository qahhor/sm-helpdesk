import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { contactCommand } from '@/modules/hdt/api/contacts';
import { labOverview, signLab } from '@/modules/hdt/api/contact-lab';
import { queueTraining, runContactJobs, cancelContactJob, trainingResult } from '@/modules/hdt/api/contact-jobs';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';
import { pools } from './helpers/db';

channelsPerTest();
const worker = { type: 'system', job: 'contact.process' } as const;

async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  for (const name of ['enabled', 'analysis', 'transcription']) await setSetting('cc1.' + name, true);
  async function start(channel: 'phone' | 'chat' = 'phone') {
    const ref = await contactCommand(care, {
      kind: 'start', orgId, channel, goal: 'help', commandId: randomUUID(),
      ...(channel === 'chat' ? { ticketId: f.tickets.aOrg.ticketId } : {}),
    });
    const request = { contactId: ref.id, id: randomUUID(), language: 'ru', channel, example: 0 };
    const close = () => contactCommand(care, {
      ...ref, kind: 'finish', orgId, commandId: randomUUID(),
      outcome: 'resolved', summary: 'Учебный итог 9999', progress: {
        path: ['yes', 'done'], surveySkip: 'Опрос уже проходили',
        checked: ['hello', 'identity', 'history', 'purpose', 'result', 'confirmation', 'followup', 'agreement'],
      }
    });
    return { request, close };
  }
  return { admin, care, orgId, start };
}
const vote = { values: [2, 1, 2, 2, 2], critical: false, confirmed: true, reasons: Array(5).fill('agree') };

test('CC1.11-15. После закрытия обрабатывается только встроенный пример. Решение, отчёт, отзыв и очистка', async () => {
  const { admin, care, orgId, start } = await setup();
  const { request, close } = await start();
  const { contactId, id } = request;
  await expect(queueTraining(care, request)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(queueTraining(admin, { ...request, text: 'приватный текст' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await queueTraining(admin, request)).toBe(id);
  expect(await queueTraining(admin, { ...request, id: randomUUID() })).toBe(id);
  await runContactJobs(worker);
  const detail = async () => (await labOverview(admin, { contactId }))!.items[0];
  expect(await detail()).toMatchObject({ status: 'waiting', lines: [] });
  await close();
  await Promise.all([runContactJobs(worker), runContactJobs(worker)]);
  expect(await detail()).toMatchObject({ status: 'draft', score: null, analysis: { issue: { source: 'q' } } });
  expect(JSON.stringify(await detail())).not.toContain('9999');
  expect(await labOverview(care, {})).toBeNull();
  expect((await labOverview(staffCtx(await staffWithRole('admin')), {}))?.items).toEqual([]);
  expect((await labOverview(admin, { orgId }))?.items[0]).toMatchObject({ lines: [], analysis: null });
  await expect(trainingResult(admin, id)).rejects.toMatchObject({ code: 'not_found' });
  await expect(signLab(admin, { id, ...vote, values: [1, 1, 2, 2, 2] })).rejects.toMatchObject({ code: 'invalid_input' });
  await signLab(admin, { id, ...vote, values: [1, 1, 2, 2, 2], reasons: ['context', 'agree', 'agree', 'agree', 'agree'] });
  expect(await detail()).toMatchObject({ status: 'signed', score: 80 });
  await expect(signLab(admin, { id, ...vote })).rejects.toMatchObject({ code: 'changed' });
  expect((await labOverview(admin, {}))?.groups.find(g => g.total)).toMatchObject({ count: 1, agreement: 0.8, error: 10 });
  await cancelContactJob(admin, id);
  expect(await detail()).toBeUndefined();
  expect((await pools.root.query('select payload,result,decision,source_id from hdt_contact_jobs where job_id=$1', [id])).rows)
    .toEqual([{ payload: {}, result: {}, decision: null, source_id: null }]);
});

test('CC1.14-15. Пропуск риска останавливает только свою группу. Отзыв пилота скрывает и стирает результат', async () => {
  const { admin, start } = await setup();
  const { request, close } = await start();
  await close();
  await queueTraining(admin, request);
  await runContactJobs(worker);
  await signLab(admin, { id: request.id, ...vote, critical: true, reasons: ['risk', 'agree', 'agree', 'agree', 'agree'] });
  expect((await labOverview(admin, {}))!.groups.filter(g => g.paused)).toMatchObject([{ language: 'ru', channel: 'phone', missed: 1 }]);
  const next = await start();
  await expect(queueTraining(admin, next.request)).rejects.toMatchObject({ code: 'changed' });
  await queueTraining(admin, { ...next.request, language: 'uz' });
  await setSetting('cc1.org_ids', []);
  expect((await labOverview(admin, {}))!.items).toEqual([]);
  await runContactJobs(worker);
  expect((await pools.root.query('select 1 from hdt_contact_jobs where decision is not null or source_id is not null')).rowCount).toBe(0);
});

test.each(['expiry', 'switch', 'version'])('CC1.15. Подписанное решение скрывается и очищается при изменении %s', async (cause) => {
  const { admin, start } = await setup();
  const { request, close } = await start();
  await close();
  await queueTraining(admin, request);
  await runContactJobs(worker);
  await signLab(admin, { id: request.id, ...vote });
  expect((await labOverview(admin, {}))?.items[0]?.status).toBe('signed');
  if (cause === 'expiry') {
    await pools.root.query("update hdt_contact_jobs set expires_on=now()-interval '1 second' where job_id=$1", [request.id]);
  } else if (cause === 'switch') {
    await setSetting('cc1.transcription', false);
  } else {
    await pools.root.query('update hdt_contacts set version=version+1 where contact_id=$1', [request.contactId]);
  }
  expect((await labOverview(admin, {}))?.items).toEqual([]);
  await runContactJobs(worker);
  const { rows } = await pools.root.query(
    'select status,payload,result,decision,source_id,source_org_id,source_version from hdt_contact_jobs where job_id=$1',
    [request.id],
  );
  expect(rows).toEqual(cause === 'expiry' ? [] : [{
    status: 'cancelled', payload: {}, result: {}, decision: null, source_id: null, source_org_id: null, source_version: null,
  }]);
});

test('CC1.14. Порог пяти решений для телефона не закрывает чат того же языка', async () => {
  const { admin, start } = await setup();
  for (let n = 1; n <= 5; n++) {
    const { request, close } = await start();
    await close();
    await queueTraining(admin, request);
    await runContactJobs(worker);
    await signLab(admin, {
      id: request.id, ...vote, values: [1, 1, 2, 2, 2], reasons: ['content', 'agree', 'agree', 'agree', 'agree'],
    });
    const phone = (await labOverview(admin, {}))!.groups.find(g => g.total);
    expect(phone).toMatchObject({ count: n, agreement: 0.8, paused: n === 5 });
  }
  const { request, close } = await start('chat');
  await queueTraining(admin, request);
  await close();
  await runContactJobs(worker);
  const detail = (await labOverview(admin, { contactId: request.contactId }))!.items[0]!;
  expect(detail).toMatchObject({ channel: 'chat', language: 'ru', status: 'draft' });
  expect(detail.lines[0]).not.toHaveProperty('from');
  await signLab(admin, { id: request.id, ...vote });
  const active = (await labOverview(admin, {}))!.groups.filter(g => g.total > 0);
  expect(active).toMatchObject([{ channel: 'chat', paused: false }, { channel: 'phone', paused: true }]);
  await setSetting('cc1.transcription', false);
  await runContactJobs(worker);
  expect((await labOverview(admin, {}))?.items).toMatchObject([{ channel: 'chat', status: 'signed' }]);
});
