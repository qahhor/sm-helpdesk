import { afterEach, expect, test, vi } from 'vitest';
import type { StaffContext } from '@/modules/hdu/api';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { handleKbImportRequest } from '@/modules/hdk/api/import-http';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';

// Обработчик загрузки импорта справки (ТЗ 18.13; разбор модуля hdk, план MR2, пункт Д): запрос только со своей
// страницы формой multipart, сессия сотрудника, права управляющего пространством проверяет модуль. Итог переходом на
// страницу импортов с номером запуска или пометкой ошибки.

const session: { current: StaffContext | null } = { current: null };
vi.mock('@/modules/hdu/api', async (original) => ({
  ...(await original<typeof import('@/modules/hdu/api')>()),
  currentStaff: async () => session.current,
}));

afterEach(() => {
  session.current = null;
  setJobQueueForTests(null);
  setStorageForTests(null);
});

const HUB = process.env.HUB_URL as string;
function upload(fields: Record<string, string>, file?: { name: string; text: string }, opts: { origin?: string; site?: string } = {}): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set('upload', new File([file.text], file.name, { type: 'text/markdown' }));
  const request = new Request(`${HUB}/api/kb/imports`, { method: 'POST', body: form });
  const headers = new Headers(request.headers);
  headers.set('origin', opts.origin ?? HUB);
  headers.set('sec-fetch-site', opts.site ?? 'same-origin');
  return new Request(request, { headers });
}
const FIELDS = { returnLocale: 'ru', source: 'markdown', spaceCode: 'help', locale: 'ru' };
const LESSON = { name: 'lesson.md', text: '# Урок\n\nПрочитайте это.\n' };

test('чужой сайт, не форма и без сессии: отказ до чтения тела, запуска нет', async () => {
  expect((await handleKbImportRequest(upload(FIELDS, LESSON, { origin: 'https://evil.example', site: 'cross-site' }))).status).toBe(403);
  const json = new Request(`${HUB}/api/kb/imports`, { method: 'POST', headers: { origin: HUB, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: '{}' });
  expect((await handleKbImportRequest(json)).status).toBe(403);
  expect((await handleKbImportRequest(upload(FIELDS, LESSON))).status).toBe(401);
  expect((await pools.root.query(`select count(*)::int as n from hdk_import_runs`)).rows[0].n).toBe(0);
});

test('управляющий загружает файл: переход на страницу импортов с номером запуска; автор получает 403; неверный язык 400', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  setStorageForTests(new MemoryStorage());
  session.current = staffCtx(await member('agent_l2', 5, ['help']));
  const done = await handleKbImportRequest(upload(FIELDS, LESSON));
  expect(done.status).toBe(303);
  const location = new URL(done.headers.get('location')!);
  expect(location.pathname).toBe('/ru/agent/kb/imports');
  const runId = location.searchParams.get('run');
  expect(runId).toMatch(/^[0-9a-f-]{36}$/);
  expect((await pools.root.query(`select source, locale from hdk_import_runs where run_id = $1`, [runId])).rows[0]).toEqual({ source: 'markdown', locale: 'ru' });
  expect(done.headers.get('cache-control')).toBe('private, no-store');

  expect((await handleKbImportRequest(upload({ ...FIELDS, returnLocale: 'de' }, LESSON))).status).toBe(400);
  session.current = staffCtx(await member('agent_l1', 2, ['help']));
  expect((await handleKbImportRequest(upload(FIELDS, LESSON))).status).toBe(403);
  // Файл не того вида: переход с пометкой ошибки, без запуска.
  session.current = staffCtx(await member('agent_l2', 5, ['help']));
  // Форма называет только "файл", вид узнаёт сервер по имени (план HDK3, А7).
  const byName = await handleKbImportRequest(upload({ ...FIELDS, source: 'file' }, { name: 'second.MD', text: '# Второй\n\nТекст.\n' }));
  expect((await pools.root.query(`select source from hdk_import_runs where run_id = $1`, [new URL(byName.headers.get('location')!).searchParams.get('run')])).rows).toEqual([{ source: 'markdown' }]);
  const wrong = await handleKbImportRequest(upload(FIELDS, { name: 'lesson.exe', text: 'x' }));
  expect(new URL(wrong.headers.get('location')!).searchParams.get('error')).toBe('invalid');
});
