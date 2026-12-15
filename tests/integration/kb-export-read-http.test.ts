import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { handleExportRead } from '@/modules/hdk/api/export-read-http';
import { processNextKbExport } from '@/modules/hdk/api/export-jobs';
import { requestKbExport } from '@/modules/hdk/api/exports';
import { pools } from './helpers/db';
import { article, readerStaff } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

// HDK1 К11: обработчик чтения выгрузки справки (GET /api/kb/exports/{id} и .../download). Состояние видит тот, кому
// RLS показывает строку; файл отдаётся только владельцу запроса, пока срок не вышел и отпечаток состава совпадает.
// Ответы не кешируются.

const session: { client: { actor: Actor } | null; staff: { actor: Actor } | null } = { client: null, staff: null };
vi.mock('@/modules/hdu/api', async (original) => ({
  ...(await original<typeof import('@/modules/hdu/api')>()),
  currentClient: async () => session.client,
  currentStaff: async () => session.staff,
}));

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  session.client = null;
  session.staff = null;
  setStorageForTests(null);
  setJobQueueForTests(null);
});

async function readyExport() {
  const f = await seedTwoOrgs();
  const a = await article(await readerStaff(), { title: 'Возврат товара', audience: 'clients' });
  const { exportId } = await requestKbExport(f.aUser.actor, { target: 'article', number: a.number, locale: 'ru', format: 'markdown' });
  expect(await processNextKbExport()).toBe(true);
  return { f, exportId };
}

test('без сессии: 401 и без кеша', async () => {
  const { exportId } = await readyExport();
  for (const download of [false, true]) {
    const response = await handleExportRead(exportId, download);
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  }
});

test('владелец видит состояние и скачивает файл', async () => {
  const { f, exportId } = await readyExport();
  session.client = { actor: f.aUser.actor };
  const status = await handleExportRead(exportId, false);
  expect(status.status).toBe(200);
  expect(await status.json()).toMatchObject({ exportId, status: 'ready', format: 'markdown' });
  const file = await handleExportRead(exportId, true);
  expect(file.status).toBe(200);
  expect(file.headers.get('Content-Type')).toContain('text/markdown');
  expect(file.headers.get('Content-Disposition')).toContain('attachment');
  expect(file.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(file.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await file.text()).toContain('Возврат товара');
});

test('чужая выгрузка и неверный идентификатор: 404', async () => {
  const { f, exportId } = await readyExport();
  session.client = { actor: f.bUser.actor };
  expect((await handleExportRead(exportId, false)).status).toBe(404);
  expect((await handleExportRead(exportId, true)).status).toBe(404);
  session.client = { actor: f.aUser.actor };
  expect((await handleExportRead('not-a-uuid', false)).status).toBe(404);
  expect((await handleExportRead('00000000-0000-4000-8000-000000000000', true)).status).toBe(404);
});

test('истёкшая выгрузка: состояние expired, файл 404', async () => {
  const { f, exportId } = await readyExport();
  await pools.root.query("update hdk_exports set expires_at = now() - interval '1 minute' where export_id = $1", [exportId]);
  session.client = { actor: f.aUser.actor };
  expect(await (await handleExportRead(exportId, false)).json()).toMatchObject({ status: 'expired' });
  expect((await handleExportRead(exportId, true)).status).toBe(404);
});

test('состав изменился после сборки (отпечаток не совпал): файл 404', async () => {
  const { f, exportId } = await readyExport();
  await pools.root.query("update hdk_exports set manifest_hash = repeat('0', 64) where export_id = $1", [exportId]);
  session.client = { actor: f.aUser.actor };
  expect((await handleExportRead(exportId, false)).status).toBe(200);
  expect((await handleExportRead(exportId, true)).status).toBe(404);
});
