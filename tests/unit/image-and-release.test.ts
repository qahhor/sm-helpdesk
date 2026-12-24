import { existsSync, readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { RELEASE_TAG } from '../../scripts/ops/release-check.mjs';

// Образ портала, проверка образа в полном прогоне и проверка перед выкладкой. GitHub Actions не используется
// (решение 0575, п. 19): прежние задания CI идут шагами pnpm full, проверки задания verify из deploy.yml делает
// scripts/ops/release-check.mjs, выкладка вручную сценарием scripts/ops/deploy.sh (launch.md, раздел 13).
const dockerfile = readFileSync('Dockerfile', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const smoke = readFileSync('scripts/checks/image-smoke.mjs', 'utf8');

test('RDY1. Проверка образа удаляет только свой контейнер по ID, даже при неверном порте', async () => {
  const { checkContainer } = await import('../../scripts/checks/image-smoke.mjs');
  const id = 'a'.repeat(64);
  const commands: string[][] = [];
  function docker(args: string[]) {
    commands.push(args);
    if (args[0] === 'create') return id;
    if (args[0] === 'inspect') return `${id} hlpdsk_tmp_grp test-run`;
    if (args[0] === 'port') return '0.0.0.0:50000';
    return '';
  }
  await expect(checkContainer(docker, 'test-image', 'test-run')).rejects.toThrow('порт');
  expect(commands[0]).toEqual(expect.arrayContaining(['--label', 'hlpdsk.group=hlpdsk_tmp_grp', 'hlpdsk.run=test-run', 'hlpdsk.project=smartup-hub', 'hlpdsk.environment=temp']));
  const publish = commands[0]![commands[0]!.indexOf('--publish') + 1];
  expect(publish).toMatch(/^127\.0\.0\.1:[1-9]\d{3,4}:3000$/);
  expect(commands.at(-1)).toEqual(['rm', '--force', id]);
  commands.length = 0;
  await expect(checkContainer((args: string[]) => args[0] === 'port' ? '127.0.0.1:1' : docker(args),
    'test-image', 'test-run')).rejects.toThrow('порт');
  expect(commands.at(-1)).toEqual(['rm', '--force', id]);
  commands.length = 0;
  await expect(checkContainer(docker, 'test-image', 'other-run')).rejects.toThrow('владелец');
  expect(commands.some(([verb]) => verb === 'rm' || verb === 'start')).toBe(false);
  commands.length = 0;
  let interrupted = false;
  await expect(checkContainer((args: string[]) => {
    if (args[0] === 'inspect' && !interrupted) {
      interrupted = true;
      throw new Error('inspect interrupted');
    }
    return docker(args);
  }, 'test-image', 'test-run')).rejects.toThrow('inspect interrupted');
  expect(commands.at(-1)).toEqual(['rm', '--force', id]);
});
const release = readFileSync('scripts/ops/release-check.mjs', 'utf8');

test('GitHub Actions не используется: папки .github/workflows нет', () => {
  expect(existsSync('.github/workflows')).toBe(false);
});

test('контейнер не работает от root', () => {
  expect(dockerfile).toMatch(/^USER 1001:1001$/m);
  expect(dockerfile.trimEnd().split('\n').at(-1)).toBe('CMD ["node", "server.js"]');
});

test('файлы приложения принадлежат root: процесс не может их изменить (проверка main, S10)', () => {
  expect(dockerfile).not.toMatch(/--chown/);
  // Писать процессу можно только в каталог кеша Next.js.
  expect(dockerfile).toMatch(/^RUN mkdir -p \.next\/cache && chown 1001:1001 \.next\/cache$/m);
});

test('базовый образ закреплён по digest (проверка main, S10)', () => {
  expect(dockerfile).toMatch(/^ARG NODE_IMAGE=node:[0-9.]+-slim@sha256:[0-9a-f]{64}$/m);
});

test('образ собран на той же версии Node.js и pnpm, что и проект', () => {
  const node = readFileSync('.node-version', 'utf8').trim();
  expect(dockerfile).toContain(`node:${node}-`);
  expect(dockerfile).toContain(pkg.packageManager);
});

test('телеметрия Next.js выключена в образе', () => {
  expect(dockerfile).toContain('NEXT_TELEMETRY_DISABLED=1');
});

test('в образ не попадают секреты и лишние файлы', () => {
  const ignore = readFileSync('.dockerignore', 'utf8').split('\n');
  for (const line of ['.env*', '.git', 'node_modules', 'tests', 'docs']) expect(ignore).toContain(line);
});

test('команда hub попадает в образ', () => {
  expect(dockerfile).toMatch(/^COPY --from=build \/app\/dist\/hub\.mjs \.\/hub\.mjs$/m);
  expect(pkg.scripts.build).toContain('scripts/build-cli.mjs');
});

test('проверка образа: миграции грузятся без сети, контейнер отвечает на /api/health и работает не от root', () => {
  expect(smoke).toMatch(/'--network', 'none'/);
  expect(smoke).toContain("import('./scripts/db/migrate.mjs')");
  expect(smoke).toContain("getRollbackPlans('pgboss', 47)");
  expect(smoke).toContain("docs/brand/fonts/Montserrat/OFL.txt");
  expect(smoke).toContain('/api/health');
  expect(smoke).toContain("'id', '-u'");
  expect(smoke).toContain("'1001'");
  // Контейнер только для чтения, временные файлы в памяти, как на серверах.
  expect(smoke).toContain("'--read-only'");
  expect(smoke).toContain("'--tmpfs', '/tmp'");
  expect(smoke).toContain('hlpdsk.group=hlpdsk_tmp_grp');
  expect(smoke).toContain('127.0.0.1:');
  expect(smoke).toContain('randomUUID()');
  expect(smoke).not.toContain('smartup-hub:full-run');
});

test('контейнер в проверке образа получает все обязательные переменные окружения (итоговая проверка M1)', () => {
  for (const name of ['HUB_URL', 'HUB_DOMAIN', 'DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'BETTER_AUTH_SECRET', 'ENCRYPTION_KEY']) expect(smoke, name).toContain(`${name}=`);
});

test('Lighthouse запускается проектом Playwright: старой настройки lhci и своего сервера нет', () => {
  expect(existsSync('lighthouserc.json')).toBe(false);
  expect(existsSync('scripts/lighthouse-server.mjs')).toBe(false);
  expect(pkg.scripts.lighthouse).toBe('LIGHTHOUSE=1 playwright test --project=lighthouse --trace off');
});

test('проект lighthouse есть только с LIGHTHOUSE=1, зависит от setup, остальные проекты его файл не берут', async () => {
  process.env.LIGHTHOUSE = '1';
  vi.resetModules();
  const { default: config } = await import('../../playwright.config');
  delete process.env.LIGHTHOUSE;
  const lighthouse = config.projects?.find((p) => p.name === 'lighthouse');
  expect(lighthouse?.dependencies).toEqual(['setup']);
  expect(String(lighthouse?.testMatch)).toContain('lighthouse');
  for (const name of ['phone', 'desktop', 'narrow']) {
    const project = config.projects?.find((p) => p.name === name);
    expect((project?.testIgnore as RegExp[]).some((re) => re.test('tests/e2e/lighthouse.spec.ts')), name).toBe(true);
  }
  vi.resetModules();
  const { default: plain } = await import('../../playwright.config');
  expect(plain.projects?.some((p) => p.name === 'lighthouse')).toBe(false);
});

test('проект webkit не получает флаги запуска Chromium: WebKit с ними не стартует', async () => {
  process.env.PW_WEBKIT = '1';
  vi.resetModules();
  const { default: config } = await import('../../playwright.config');
  delete process.env.PW_WEBKIT;
  const webkit = config.projects?.find((p) => p.name === 'webkit');
  expect(webkit).toBeDefined();
  // Свои параметры проекта заменяют общие целиком: смотрим то, что получит браузер.
  const args = (webkit?.use?.launchOptions ?? config.use?.launchOptions)?.args ?? [];
  expect(args).not.toContain('--font-render-hinting=none');
});

test.each(['v1.3.0', 'v1.3.0-rc.1', 'v10.20.30'])('тег выпуска %s проходит', (tag) => {
  expect(RELEASE_TAG.test(tag)).toBe(true);
});

test.each(['1.3.0', 'v1.3', 'v1.3.0 ; rm', 'main', 'v1.3.0\n'])('тег выпуска %j не проходит', (tag) => {
  expect(RELEASE_TAG.test(tag)).toBe(false);
});

test('проверка перед выкладкой: тег в main, полный прогон зелёный для его дерева, digest образов, SBOM без реестра', () => {
  expect(release).toContain("'merge-base', '--is-ancestor'");
  expect(release).toContain('origin/main');
  expect(release).toContain('isGreen(');
  expect(release).toContain('scripts/ops/image-digests.mjs');
  expect(smoke).toContain("'--sbom=true'");
  expect(smoke).toContain('type=oci,dest=');
  expect(smoke).toContain('inspectArchive(');
  expect(release).not.toMatch(/'buildx'|'build'|--no-sbom/);
  expect(release).toContain('verifyBuild');
  expect(release).toContain('readGreen');
  expect(readFileSync('scripts/full-run.mjs', 'utf8')).toContain('HUB_RELEASE_DIR');
  // Образ не уходит в реестр и не подписывается; на сервер сценарий сам не ходит: выкладку запускает человек.
  expect(release).not.toMatch(/cosign|'push'|'login'|\bssh\b/);
});

test('выкладка на сервере: сценарий deploy.sh остаётся, ручной порядок в памятке без GitHub Actions', () => {
  const deploy = readFileSync('scripts/ops/deploy.sh', 'utf8');
  expect(deploy).not.toContain('GitHub Actions');
  expect(deploy).toContain('release-check.mjs');
  expect(deploy).not.toMatch(/docker (?:build|buildx)|build_image|git .*checkout/);
  expect(deploy).toContain('docker image load');
  const launch = readFileSync('docs/runbooks/launch.md', 'utf8');
  expect(launch).not.toMatch(/GitHub Actions|\.github\/workflows/);
  expect(launch).toContain('node scripts/ops/release-check.mjs');
});

test('ресурсы превью попадают в образ, локальные данные и демонстрация исключены', () => {
  const ignore = readFileSync('.dockerignore', 'utf8').split(/\r?\n/);
  for (const file of [
    'docs/brand/fonts/Montserrat/OFL.txt',
    'docs/brand/fonts/Montserrat/Montserrat_600SemiBold.ttf',
    'docs/brand/fonts/Montserrat/Montserrat_700Bold.ttf',
    'docs/brand/logo/smartup-logo-dark-bg.png',
    'src/ui/tokens.css',
  ]) {
    expect(existsSync(file), file).toBe(true);
    if (file.startsWith('docs/')) expect(ignore).toContain('!' + file);
    expect(dockerfile).toContain(`COPY --from=build /app/${file} ./${file}`);
  }
  expect(ignore).toEqual(expect.arrayContaining(['.full-run', '*.tsbuildinfo', 'scripts/db/widget-demo.mjs']));
  expect(dockerfile).not.toContain('COPY scripts/db ./scripts/db');
  expect(dockerfile).toContain('COPY scripts/db/bootstrap.mjs');
});

test('проверка комплекта отвергает подмену архива, конфигурации, платформы и отсутствие SBOM', async () => {
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { makeManifest, verifyManifest } = await import('../../scripts/ops/release-manifest.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'rdy1-check-'));
  try {
    mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
    const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
    const expected = {
      tag: 'v1.2.3', commit: 'a'.repeat(40), tree: 'b'.repeat(40), image: 'sha256:' + 'c'.repeat(64),
      platform: 'linux/amd64', migration: '0600_srch1_title_mask.sql',
    };
    for (const path of ['image.tar', 'compose.prod.yaml', 'Caddyfile', 'docker/kb-export/Caddyfile.gate']) write(path, path);
    await expect(makeManifest(dir, expected)).rejects.toThrow();
    write('sbom.spdx.json', JSON.stringify({ spdxVersion: 'SPDX-2.3', packages: [{ name: 'test' }] }));
    const manifest = await makeManifest(dir, expected);
    await expect(verifyManifest(dir, expected, manifest)).resolves.toBeUndefined();
    for (const change of [{ image: 'sha256:' + 'd'.repeat(64) }, { platform: 'linux/arm64' }, { tree: 'a'.repeat(40) }]) {
      await expect(verifyManifest(dir, { ...expected, ...change }, manifest)).rejects.toThrow();
    }
    for (const file of ['image.tar', 'compose.prod.yaml', 'Caddyfile', 'docker/kb-export/Caddyfile.gate', 'sbom.spdx.json']) {
      const old = readFileSync(join(dir, file), 'utf8');
      write(file, 'changed');
      await expect(verifyManifest(dir, expected, manifest)).rejects.toThrow();
      write(file, old);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
