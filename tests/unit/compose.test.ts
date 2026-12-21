import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import { temporaryDockerLabels } from '../integration/setup/docker-labels';

const compose = parse(readFileSync('compose.yaml', 'utf8'));

test('окружения Hub можно различить по меткам без чтения переменных контейнера', () => {
  const demo = parse(readFileSync('compose.test.yaml', 'utf8'));
  const temp = parse(readFileSync('compose.tmp.yaml', 'utf8'));
  for (const [config, role] of [[compose, 'dev'], [demo, 'demo'], [temp, 'temp']] as const) {
    for (const item of Object.values<{ labels: Record<string, string> }>(config.services)) {
      expect(item.labels).toMatchObject({ 'hlpdsk.project': 'smartup-hub', 'hlpdsk.environment': role });
    }
  }
  expect(temporaryDockerLabels).toMatchObject({ 'hlpdsk.project': 'smartup-hub', 'hlpdsk.environment': 'temp' });
  expect(temp.services.postgres.labels['hlpdsk.port']).toContain('PG_PORT');
  // Изменение меток общей сети заставляет Compose пересоздать её даже при работающих соседних базах.
  const group = { 'hlpdsk.group': 'hlpdsk_tmp_grp' };
  expect(temp.networks.default.labels).toEqual(group);
  expect(temp.volumes.pg_data.labels).toEqual(group);
  for (const config of [compose, demo]) {
    expect(config.networks).toBeUndefined();
    for (const volume of Object.values(config.volumes)) expect(volume).toEqual({});
  }
});

test('временная база Helpdesk изолирована от разработки и не запускается после перезапуска Docker', () => {
  const temporary = parse(readFileSync('compose.tmp.yaml', 'utf8'));
  expect(compose.name).toBe('smartup-hub');
  expect(temporary.name).toBe('hlpdsk_tmp_grp');
  expect(temporaryDockerLabels['hlpdsk.group']).toBe(temporary.name);
  expect(temporary.services.postgres.extends).toEqual({ file: 'compose.yaml', service: 'postgres' });
  expect(temporary.services.postgres.restart).toBe('no');
  expect(temporary.volumes.pg_data.name).toMatch(/^hlpdsk_tmp_grp_pg_\$\{PG_PORT:\?/);
  for (const resource of [temporary.services.postgres, temporary.volumes.pg_data, temporary.networks.default]) {
    expect(resource.labels['hlpdsk.group']).toBe(temporary.name);
  }
});

test('том базы смонтирован туда, где образ PostgreSQL 18 хранит данные', () => {
  const pg = compose.services.postgres;
  expect(pg.volumes).toEqual(['pg_data:/var/lib/postgresql']);
  expect(pg.ports[0]).toMatch(/^127\.0\.0\.1:/);
});

test('образ базы задаётся переменной и по умолчанию это PostgreSQL 18 с pgvector', () => {
  expect(compose.services.postgres.image).toBe('${PG_IMAGE:-pgvector/pgvector:pg18}');
});

test('пароль суперпользователя не записан в файле', () => {
  const password = String(compose.services.postgres.environment.POSTGRES_PASSWORD);
  expect(password).toMatch(/^\$\{POSTGRES_PASSWORD:\?/);
});

test('локальный SmartupHUB публикует порты только на этой машине и запускает портал после миграций', () => {
  const local = parse(readFileSync('compose.test.yaml', 'utf8'));
  expect(local.name).toBe('smartuphub');
  expect(local.services.web.container_name).toBe('SmartupHUB');
  expect(local.services.postgres.ports).toBeUndefined();
  for (const port of local.services.web.ports) expect(port).toMatch(/^127\.0\.0\.1:/);
  for (const service of [local.services.web, local.services.worker]) {
    expect(service.depends_on.migrate.condition).toBe('service_completed_successfully');
    expect(service.environment).not.toHaveProperty('DATABASE_URL_SUPERUSER');
    expect(service.environment).not.toHaveProperty('DATABASE_URL_OWNER');
  }
});
test('демонстрация Docker использует открытый ключ и не передаёт серверу демонстрации доступ к базе', () => {
  const services = parse(readFileSync('compose.test.yaml', 'utf8')).services;
  expect(services.oidc.environment.HUB_DEMO_KEY_FILE).toBe('/demo/embed-key');
  expect(services.oidc.environment).not.toHaveProperty('DATABASE_URL_SUPERUSER');
  expect(services.oidc.volumes).toContain('demo_meta:/demo:ro');
  expect(services.web.environment.SITE_SEARCH_EMBED_ORIGINS).toBe('http://localhost:3190');
});
