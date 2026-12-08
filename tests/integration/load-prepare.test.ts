import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { runCli } from '@/cli/commands';
import { handleChatMessages } from '@/modules/hdt/api/chat-http';
import { loadStandAllowed } from '@/modules/hdu/api/load';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха CA, поток Б, задача Б5 (план CA, решение 16; строка CA-S5): данные для замера 500 потоков чата на staging.
// hub load:prepare создаёт тестовую организацию с пометкой "нагрузка", клиентов и токены виджета (общее обращение
// создаёт скрипт замера),
// hub load:cleanup выключает организацию и членства: токены перестают действовать. Обращения не удаляются (удаление
// обращений требует отдельного согласования политик RLS, решение 0296, ответ 7; решение 0312). Обе команды отказывают
// вне staging и локального стенда: в production данных не создаётся.

const HUB = process.env.HUB_URL as string;
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
});

function fakeIo(env: Record<string, string | undefined>) {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, io: { env: { ...process.env, ...env }, out: (line: string) => void lines.push(line), err: (line: string) => void errors.push(line), readSecret: async () => '' } };
}

const loadOrgs = () => pools.root.query(`select org_id, name, state from hdu_organizations where server_id = $1 and external_company_id like 'load-%'`, [f.server.serverId]).then((r) => r.rows);
const chatView = (token: string) => handleChatMessages(new Request(`${HUB}/api/chat/messages`, { headers: { authorization: `Bearer ${token}` } }));

test('где команды разрешены: только по адресу портала (локальный стенд и staging); production нет при любом NODE_ENV', () => {
  const allowed = (NODE_ENV: string | undefined, HUB_URL: string | undefined) => {
    const env = { NODE_ENV, HUB_URL };
    return loadStandAllowed(env);
  };
  // NODE_ENV=development или test на машине с адресом production не открывает команды (проверка 08.12.2026).
  expect(allowed('development', 'https://hub.smartup24.com')).toBe(false);
  expect(allowed('test', 'https://hub.smartup24.com')).toBe(false);
  expect(allowed('development', 'http://localhost:3000')).toBe(true);
  expect(allowed('production', 'http://localhost:3000')).toBe(true);
  expect(allowed('production', 'http://hub.localhost:3000')).toBe(true);
  expect(allowed('production', 'https://staging.hub.smartup24.com')).toBe(true);
  expect(allowed('production', 'https://hub-staging.smartup24.com')).toBe(true);
  expect(allowed('production', 'https://hub.smartup24.com')).toBe(false);
  expect(allowed('production', 'https://nostaging.smartup24.com')).toBe(false);
  expect(allowed('production', 'не адрес')).toBe(false);
  expect(allowed('development', undefined)).toBe(false);
});

test('CA-S5: load:prepare и load:cleanup в production отказывают, данных не создано', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'hub-load-')), 'tokens.json');
  const prod = { NODE_ENV: 'production', HUB_URL: 'https://hub.smartup24.com' };
  const prepare = fakeIo(prod);
  expect(await runCli(['load:prepare', '--streams', '5', '--server', f.server.code, '--out', out], prepare.io)).toBe(1);
  expect(prepare.errors.join('\n')).toContain('только на staging');
  expect(await loadOrgs()).toEqual([]);
  const cleanup = fakeIo(prod);
  expect(await runCli(['load:cleanup', '--server', f.server.code], cleanup.io)).toBe(1);
});

test('load:prepare создаёт организацию "нагрузка", клиентов и токены виджета; load:cleanup выключает всё созданное', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'hub-load-')), 'tokens.json');
  const local = { NODE_ENV: 'development', HUB_URL: HUB };
  // Неверное число потоков: ошибка использования.
  expect(await runCli(['load:prepare', '--streams', '0', '--server', f.server.code, '--out', out], fakeIo(local).io)).toBe(2);
  const prepare = fakeIo(local);
  expect(await runCli(['load:prepare', '--streams', '3', '--server', f.server.code, '--out', out], prepare.io)).toBe(0);
  const file = JSON.parse(readFileSync(out, 'utf8')) as { hubUrl: string; run: string; tokens: string[] };
  expect(file.hubUrl).toBe(HUB);
  expect(file.tokens).toHaveLength(3);
  expect(file.run).toMatch(/^\d{14}$/);
  // Токены в вывод команды не попадают: только в файл.
  expect(prepare.lines.join('\n')).not.toContain(file.tokens[0]);
  const [org, ...more] = await loadOrgs();
  expect(more).toEqual([]);
  expect(org).toMatchObject({ state: 'active' });
  expect(org.name).toContain('Нагрузка');
  expect((await pools.root.query(`select count(*)::int as n from hdu_memberships where org_id = $1 and state = 'active'`, [org.org_id])).rows[0].n).toBe(3);
  for (const token of file.tokens) expect((await chatView(token)).status).toBe(200);

  const cleanup = fakeIo(local);
  expect(await runCli(['load:cleanup', '--server', f.server.code], cleanup.io)).toBe(0);
  expect(await loadOrgs()).toEqual([expect.objectContaining({ org_id: org.org_id, state: 'passive' })]);
  expect((await pools.root.query(`select count(*)::int as n from hdu_memberships where org_id = $1 and state = 'active'`, [org.org_id])).rows[0].n).toBe(0);
  for (const token of file.tokens) expect((await chatView(token)).status).toBe(403);
  // Повтор очистки ничего не меняет и не падает.
  expect(await runCli(['load:cleanup', '--server', f.server.code], fakeIo(local).io)).toBe(0);
  // Обычные организации сервера не тронуты.
  expect((await pools.root.query(`select state from hdu_organizations where org_id = $1`, [f.orgA.orgId])).rows[0].state).toBe('active');
});
