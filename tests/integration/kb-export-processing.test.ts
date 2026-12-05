import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { requestKbExport } from '@/modules/hdk/api/exports';
import { downloadKbExport, getKbExportStatus } from '@/modules/hdk/api/export-access';
import { processNextKbExport, expireKbExports } from '@/modules/hdk/api/export-jobs';
import { pools } from './helpers/db';
import { article, docWith, readerStaff, section, uploadImage } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  setStorageForTests(null);
  setJobQueueForTests(null);
});

test('прерванная попытка и временный отказ записи восстанавливаются с тем же идентификатором', async () => {
  const f = await seedTwoOrgs();
  const a = await article(await readerStaff(), { title: 'Проверка восстановления', audience: 'clients' });
  const { exportId } = await requestKbExport(f.aUser.actor, { target: 'article', number: a.number, locale: 'ru', format: 'docx' });
  await pools.root.query("update hdk_exports set status='running', attempt=1, lease_id=gen_random_uuid(), lease_until=now()-interval '1 minute' where export_id=$1", [exportId]);
  vi.spyOn(storage, 'putParts').mockRejectedValueOnce(new Error('Temporary storage failure'));
  await processNextKbExport();
  expect((await getKbExportStatus(f.aUser.actor, exportId))?.status).toBe('queued');
  expect(await downloadKbExport(f.aUser.actor, exportId)).toBeNull();
  expect(await processNextKbExport()).toBe(false);
  await pools.root.query("update hdk_exports set next_attempt_on=now() where export_id=$1", [exportId]);
  expect(await processNextKbExport()).toBe(true);
  const result = await downloadKbExport(f.aUser.actor, exportId);
  expect(result?.filename).toMatch(/\.docx$/);
  expect(Buffer.from(await new Response(result!.body).arrayBuffer()).readUInt32LE(0)).toBe(0x04034b50);
  expect(storage.objects.size).toBe(1);
});

test('доступ отменён после запроса: обработчик не сохраняет файл', async () => {
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const a = await article(staff, { title: 'Условия оплаты', audience: 'clients' });
  const result = await requestKbExport(f.aUser.actor, { target: 'article', number: a.number, locale: 'ru', format: 'markdown' });
  await pools.root.query("update hdu_memberships set state='passive' where org_id=$1 and user_id=$2", [f.orgA.orgId, f.aUser.userId]);
  expect(await processNextKbExport()).toBe(true);
  expect((await pools.root.query('select status, storage_key from hdk_exports where export_id=$1', [result.exportId])).rows)
    .toEqual([{ status: 'failed', storage_key: null }]);
  expect(storage.objects.size).toBe(0);
});

test('K-I9: состав выгрузки раздела без внутренней статьи, владелец, повторная проверка и срок файла', async () => {
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const top = await section(staff, 'help', { ru: 'Продажи' });
  const child = await section(staff, 'help', { ru: 'Заказы' }, top.sectionId);
  await article(staff, { title: 'Приём заказа', audience: 'clients', sectionId: child.sectionId });
  await article(staff, { title: 'Проверка менеджера', audience: 'internal', sectionId: child.sectionId });
  const { exportId } = await requestKbExport(f.aUser.actor, { target: 'section', number: top.number, locale: 'ru', format: 'markdown' });
  const claims = await Promise.all([processNextKbExport(), processNextKbExport()]);
  expect(claims.sort()).toEqual([false, true]);
  expect((await getKbExportStatus(f.aUser.actor, exportId))?.status).toBe('ready');
  const file = await downloadKbExport(f.aUser.actor, exportId);
  expect(file?.mime).toContain('text/markdown');
  const markdown = await new Response(file!.body).text();
  expect(markdown).toContain('Приём заказа');
  expect(markdown).not.toContain('Проверка менеджера');
  expect(await getKbExportStatus(f.bUser.actor, exportId)).toBeNull();
  expect((await getKbExportStatus(staff.admin.actor, exportId))?.status).toBe('ready');
  expect(await downloadKbExport(f.bUser.actor, exportId)).toBeNull();
  expect(await downloadKbExport(staff.admin.actor, exportId)).toBeNull();
  await pools.root.query("update hdu_memberships set state='passive' where org_id=$1 and user_id=$2", [f.orgA.orgId, f.aUser.userId]);
  expect(await downloadKbExport(f.aUser.actor, exportId)).toBeNull();
  await pools.root.query("update hdk_exports set expires_at=now()-interval '1 minute' where export_id=$1", [exportId]);
  await expireKbExports();
  expect(storage.objects.size).toBe(0);
  expect((await getKbExportStatus(f.aUser.actor, exportId))?.status).toBe('expired');
});

test('изображение без чистой проверки пропускается, выгрузка готова без него', async () => {
  const f = await seedTwoOrgs();
  const staff = await readerStaff();
  const clean = await uploadImage(staff, storage);
  const bad = await uploadImage(staff, storage);
  const a = await article(staff, { title: 'Склад со снимками', audience: 'clients', doc: docWith({ text: 'Текст про склад', images: [{ fileId: clean.mediaId }, { fileId: bad.mediaId }] }) });
  await pools.root.query("update hdk_media set scan_status = 'rejected' where media_id = $1", [bad.mediaId]);
  const { exportId } = await requestKbExport(f.aUser.actor, { target: 'article', number: a.number, locale: 'ru', format: 'markdown' });
  expect(await processNextKbExport()).toBe(true);
  expect((await getKbExportStatus(f.aUser.actor, exportId))?.status).toBe('ready');
  const markdown = await new Response((await downloadKbExport(f.aUser.actor, exportId))!.body).text();
  expect(markdown).toContain('Текст про склад');
  expect(markdown).toContain(`[image-${clean.mediaId}]: <data:image/png;base64,`);
  expect(markdown).not.toContain(`[image-${bad.mediaId}]: <data:`);
});
