import { afterEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { RATE_RULES } from '@/modules/hdc/pref';
import { KB_EXPORT_PENDING_MAX, requestKbExport } from '@/modules/hdk/api/exports';
import { asActor, pools } from './helpers/db';
import { article, readerStaff, section } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

afterEach(() => setJobQueueForTests(null));

test('очередь экспорта проверяет видимость статьи и раздела и владельца задания', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const parent = await section(staff, 'help', { ru: 'Заказы' });
  const visible = await article(staff, { title: 'Проверить заказ', audience: 'clients', sectionId: parent.sectionId });
  const hidden = await article(staff, { title: 'Внутренняя инструкция', audience: 'internal', sectionId: parent.sectionId });
  const draft = await article(staff, { title: 'На проверке', publish: false });
  const empty = await section(staff, 'help', { ru: 'Без статей' });
  const input = { target: 'article', number: visible.number, locale: 'uz', format: 'pdf' };
  for (const number of [hidden.number, draft.number]) {
    await expect(requestKbExport(f.aUser.actor, { ...input, number })).rejects.toMatchObject({ code: 'not_found' });
  }
  await expect(requestKbExport(f.aUser.actor, { ...input, target: 'section', number: empty.number })).rejects.toMatchObject({ code: 'not_found' });
  await expect(requestKbExport(f.aUser.actor, { ...input, requestedBy: f.bUser.userId })).rejects.toMatchObject({ code: 'invalid_input' });

  const result = await requestKbExport(f.aUser.actor, input);
  expect(result.status).toBe('queued');
  const rows = (actor: typeof f.aUser.actor | typeof staff.admin.actor) => asActor(pools.app, actor, async (c) =>
    (await c.query('select requested_by, actor_kind, org_id, format, locale from hdk_exports where export_id = $1', [result.exportId])).rows);
  expect(await rows(f.aUser.actor)).toEqual([{ requested_by: f.aUser.userId, actor_kind: 'client', org_id: f.orgA.orgId, format: 'pdf', locale: 'uz' }]);
  expect(await rows(f.aAdmin.actor)).toEqual([]);
  expect(await rows(f.bUser.actor)).toEqual([]);
  expect(await rows({ ...f.aUser.actor, orgId: f.orgB.orgId })).toEqual([]);
  expect(await rows(staff.admin.actor)).toHaveLength(1);
  expect((await pools.root.query("select actor_id from hdc_audit_log where action = 'kb.export_requested' and object_id = $1", [result.exportId])).rows)
    .toEqual([{ actor_id: f.aUser.userId }]);
  expect((await requestKbExport(f.aUser.actor, { ...input, target: 'section', number: parent.number, format: 'markdown' })).status).toBe('queued');
  expect((await requestKbExport(staff.admin.actor, { ...input, number: hidden.number, format: 'docx' })).status).toBe('queued');
});

test('у читателя не больше трёх незавершённых выгрузок, завершённые место освобождают', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const visible = await article(staff, { title: 'Предел выгрузок', audience: 'clients' });
  const input = { target: 'article', number: visible.number, locale: 'ru', format: 'markdown' };
  const ids: string[] = [];
  for (let i = 0; i < KB_EXPORT_PENDING_MAX; i++) ids.push((await requestKbExport(f.aUser.actor, input)).exportId);
  await expect(requestKbExport(f.aUser.actor, input)).rejects.toMatchObject({ code: 'rate_limited' });
  // Предел считается на пользователя: соседу по организации и сотруднику он не мешает.
  expect((await requestKbExport(f.aAdmin.actor, input)).status).toBe('queued');
  await pools.root.query("update hdk_exports set status = 'failed' where export_id = $1", [ids[0]]);
  expect((await requestKbExport(f.aUser.actor, input)).status).toBe('queued');
  // Одновременные запросы не обходят предел: лишний получает отказ.
  const burst = await Promise.allSettled(Array.from({ length: 4 }, () => requestKbExport(f.bUser.actor, input)));
  expect(burst.filter((r) => r.status === 'fulfilled')).toHaveLength(KB_EXPORT_PENDING_MAX);
});

test('за час читатель ставит не больше 30 выгрузок', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const visible = await article(staff, { title: 'Частота выгрузок', audience: 'clients' });
  const input = { target: 'article', number: visible.number, locale: 'ru', format: 'markdown' };
  for (let i = 0; i < RATE_RULES.kbExportPerUser.limit; i++) {
    await requestKbExport(f.aUser.actor, input);
    await pools.root.query("update hdk_exports set status = 'failed' where requested_by = $1 and status = 'queued'", [f.aUser.userId]);
  }
  await expect(requestKbExport(f.aUser.actor, input)).rejects.toMatchObject({ code: 'rate_limited' });
});
