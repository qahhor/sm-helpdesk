import { afterEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { requestReleaseItems, getReleaseItemSuggestion, getReleaseSources, runReleaseItemsJob } from '@/modules/hdk/api/release-ai';
import { RELEASE_SUBJECT_MARK } from '@/modules/hdk/release-draft';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

afterEach(() => { setAiClientForTests(); setJobQueueForTests(null); });

test('Claude drafts wording while selected task titles and identifiers stay in the portal', async () => {
  const staff = staffCtx(await member('product'));
  const other = staffCtx(await member('admin'));
  const orgs = await seedTwoOrgs();
  const idea = await addIdea(orgs.orgA.orgId, orgs.aUser, 'in_development', { title: 'Группировка накладных по периоду' });
  const open = await addIdea(orgs.orgA.orgId, orgs.aUser, 'open');
  const released = await addIdea(orgs.orgA.orgId, orgs.aUser, 'released');
  const stub = new StubAiClient();
  setAiClientForTests(stub);
  setJobQueueForTests(new MemoryJobQueue());
  const { rows: [task] } = await pools.root.query(`insert into hdw_dev_tasks(tracker,external_id,url,title,status)
    values ('manual','TASK-13','https://tracker.example/TASK-13','Исправление отчёта для Контрагент 58','done') returning dev_task_id`);
  const input = { locale: 'ru', ideaNumbers: [idea.number], taskIds: [task.dev_task_id] };
  await pools.root.query("delete from hdc_settings where code='kb.ai_authoring_enabled'");
  await expect(requestReleaseItems(staff, input)).rejects.toMatchObject({ code: 'not_ready' });
  await pools.root.query("insert into hdc_settings(code,value) values ('kb.ai_authoring_enabled','true')");
  expect((await getReleaseSources(staff, { locale: 'ru' })).ideas.map((i) => i.number)).toEqual([idea.number]);
  for (const unavailable of [open, released]) {
    await expect(requestReleaseItems(staff, { ...input, ideaNumbers: [unavailable.number] })).rejects.toMatchObject({ code: 'invalid_input' });
  }
  const { jobId } = await requestReleaseItems(staff, input);
  await expect(getReleaseItemSuggestion(other, { jobId })).rejects.toMatchObject({ code: 'not_found' });
  await runReleaseItemsJob({ type: 'system', job: 'kb.release_draft' }, { jobId });
  const result = await getReleaseItemSuggestion(staff, { jobId });
  expect(result.status).toBe('ready');
  expect(result.items).toHaveLength(2);
  expect(result.items[0]).toMatchObject({ ideaNumber: idea.number, texts: { ru: expect.stringContaining('Группировка накладных') } });
  // Название задачи трекера может назвать клиента: в текст пункта оно не попадает, редактор пишет формулировку сам
  // на месте метки, а публикация с меткой закрыта (решение 0254).
  expect(result.items[1]?.texts.ru).toContain(RELEASE_SUBJECT_MARK);
  expect(JSON.stringify(result.items[1])).not.toMatch(/Исправление отчёта|Контрагент|TASK-13|tracker.example/);
  expect(stub.calls).toHaveLength(1);
  expect(JSON.stringify(stub.calls[0])).not.toMatch(/Группировка накладных|Контрагент|Исправление отчёта|TASK-13|tracker.example/);
});

test('HDK2 К20: задача ставится после фиксации запроса, сбой очереди даёт failed, а не вечный pending', async () => {
  const staff = staffCtx(await member('product'));
  const orgs = await seedTwoOrgs();
  const idea = await addIdea(orgs.orgA.orgId, orgs.aUser, 'in_development', { title: 'Отчёт по остаткам' });
  await pools.root.query("insert into hdc_settings(code,value) values ('kb.ai_authoring_enabled','true') on conflict (code) do update set value = excluded.value");
  const seen: number[] = [];
  const queue = new MemoryJobQueue();
  const send = queue.send.bind(queue);
  queue.send = async (name, data, opts) => {
    // Другое соединение видит строку запроса только после фиксации.
    seen.push((await pools.root.query('select count(*)::int as n from hdk_release_draft_jobs where job_id = $1', [data.jobId])).rows[0].n);
    return send(name, data, opts);
  };
  setJobQueueForTests(queue);
  const input = { locale: 'ru', ideaNumbers: [idea.number], taskIds: [] };
  const { jobId } = await requestReleaseItems(staff, input);
  expect(seen).toEqual([1]);
  expect(queue.sent).toMatchObject([{ name: 'kb.release_draft', data: { jobId } }]);
  setJobQueueForTests({ send: async () => { throw new Error('queue down'); } });
  await expect(requestReleaseItems(staff, input)).rejects.toThrow();
  const { rows } = await pools.root.query("select status from hdk_release_draft_jobs where job_id <> $1", [jobId]);
  expect(rows.map((r) => r.status)).toEqual(['failed']);
});
