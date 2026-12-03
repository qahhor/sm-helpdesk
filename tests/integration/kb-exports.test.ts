import { afterEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { requestKbExport } from '@/modules/hdk/api/exports';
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
