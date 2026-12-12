import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

// Учебный стенд по compose.prod.yaml (план RD1, шаг А6): восстановление из копии, замер потоков и скан OWASP ZAP на
// машине разработчика. Набор docker/drill не должен уметь работать против настоящего адреса и не должен менять
// настройки безопасности стенда сверх того, что нужно без Cloudflare.

const DIR = join(process.cwd(), 'docker/drill');
const SCRIPT = join(DIR, 'drill.sh');

test('сценарий учений: синтаксис bash и список команд без аргументов', () => {
  expect(spawnSync('bash', ['-n', SCRIPT]).status).toBe(0);
  const run = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, HUB_IMAGE: 'smartuphub:test' } });
  expect(run.status).toBe(2);
  for (const command of ['up', 'data', 'backup', 'crash', 'restore', 'load', 'zap', 'down']) expect(run.stderr).toContain(command);
});

test('сценарий учений: без образа и с настоящим адресом не запускается', () => {
  const env = { ...process.env, HUB_IMAGE: '' };
  const noImage = spawnSync('bash', [SCRIPT, 'up'], { encoding: 'utf8', env });
  expect(noImage.status).toBe(2);
  expect(noImage.stderr).toContain('HUB_IMAGE');
  const real = spawnSync('bash', [SCRIPT, 'up'], { encoding: 'utf8', env: { ...process.env, HUB_IMAGE: 'smartuphub:test', HUB_DOMAIN: 'hub.smartup24.com' } });
  expect(real.status).toBe(2);
  expect(real.stderr).toContain('localhost');
});

test('надстройка compose: только доверие к адресам без Cloudflare, тома файлов и фоновый процесс без ClamAV', () => {
  const drill = parse(readFileSync(join(DIR, 'compose.drill.yaml'), 'utf8'), { logLevel: 'error' }) as { services: Record<string, Record<string, unknown>> };
  expect(Object.keys(drill.services).sort()).toEqual(['caddy', 'files-init', 'web', 'worker']);
  expect(drill.services.caddy).toEqual({ environment: { TRUSTED_PROXIES: '0.0.0.0/0 ::/0' } });
  expect(drill.services.web).toEqual({ volumes: ['files:/data'] });
  expect(drill.services['files-init']!.profiles).toEqual(['tools']);
  // Ограничения контейнеров compose.prod.yaml (только чтение, без привилегий) надстройка не трогает.
  for (const service of Object.values(drill.services)) for (const key of ['read_only', 'cap_drop', 'cap_add', 'security_opt', 'user', 'privileged']) if (service !== drill.services['files-init']) expect(service).not.toHaveProperty(key);
});

test('данные учений и сверка строк: SQL без удаления и без обхода RLS', () => {
  for (const file of ['data.sql', 'counts.sql']) {
    const sql = readFileSync(join(DIR, file), 'utf8').toLowerCase();
    expect(sql).not.toMatch(/\b(delete|truncate table hd|drop|disable row level|no force)\b/);
  }
});
