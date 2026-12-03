import { afterEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { requestReleaseItems, getReleaseItemSuggestion, getReleaseSources, runReleaseItemsJob } from '@/modules/hdk/api/release-ai';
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
  expect(result.items[1]?.texts.ru).toContain('Исправление отчёта');
  expect(stub.calls).toHaveLength(1);
  expect(JSON.stringify(stub.calls[0])).not.toMatch(/Группировка накладных|Контрагент|Исправление отчёта|TASK-13|tracker.example/);
});
