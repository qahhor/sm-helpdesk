import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as anyTest } from 'vitest';

// Сценарий идёт на сервере Linux: на Windows нет flock, другие пути и права файлов. Здесь тест только на Linux (CI и
// сервер), на машине разработчика с Windows пропускается, а не падает (решение 0572).
const test = anyTest.skipIf(process.platform === 'win32');

// Выкладка и откат на сервере (ТЗ 13.6, шаги 7-8; решение 0187). Сценарий scripts/ops/deploy.sh запускается с
// подставными командами git, docker, curl и sleep: проверяется порядок шагов, образ по идентификатору, проверка
// /api/ready, откат на прежний образ и отказ от отката после смены схемы pg-boss (решение 0183).

const SCRIPT = join(process.cwd(), 'scripts/ops/deploy.sh');
const OLD_ID = `sha256:${'a'.repeat(64)}`;
const NEW_ID = `sha256:${'b'.repeat(64)}`;
const OLDEST_ID = `sha256:${'d'.repeat(64)}`;
const REBUILT_ID = `sha256:${'e'.repeat(64)}`;

type Opts = {
  buildFails?: boolean;
  migrateFails?: boolean;
  bumpPgboss?: boolean;
  badReady?: string[];
  composeChanged?: boolean;
  /** Образы, которых на сервере нет (docker image inspect отвечает ошибкой). */
  missingImages?: string[];
  /** Теги истории репозитория от старого к новому: у каждого свой коммит, git merge-base знает порядок. */
  tagOrder?: string[];
};

function sandbox(opts: Opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hub-deploy-'));
  const bin = join(root, 'bin');
  const src = join(root, 'src');
  const releases = join(root, 'releases');
  for (const dir of [bin, src, releases]) mkdirSync(dir);
  writeFileSync(join(root, 'compose.prod.yaml'), 'services: {} # v1\n');
  writeFileSync(join(root, 'Caddyfile'), 'caddy v1\n');
  writeFileSync(join(src, 'compose.prod.yaml'), opts.composeChanged ? 'services: {} # v2\n' : 'services: {} # v1\n');
  writeFileSync(join(src, 'Caddyfile'), 'caddy v1\n');
  writeFileSync(join(root, 'pgboss-version'), '46\n');
  writeFileSync(join(root, 'running'), `${OLD_ID}\n`);
  writeFileSync(join(releases, 'current'), `v1.0.0 ${OLD_ID} 46\n`);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const log = join(root, 'calls.log');
  stub(
    'git',
    `echo "git $*" >> "${log}"
case "$*" in
  *rev-parse*) ${
      opts.tagOrder
        ? `n=0; for t in ${opts.tagOrder.join(' ')}; do n=$((n+1)); case "$*" in *"refs/tags/$t^"*) printf '%040d\\n' "$n"; exit 0;; esac; done; exit 1`
        : `echo ${'c'.repeat(40)}`
    };;
  *"merge-base --is-ancestor"*) a="\${@: -2:1}"; b="\${@: -1}"; [ "$((10#$a))" -le "$((10#$b))" ];;
  *"show refs/tags/v0.9.0:compose.prod.yaml"*) echo 'services: {} # v1';;
  *"show refs/tags/v0.9.0:Caddyfile"*) echo 'caddy v1';;
  *"show refs/tags/v1.0.0:compose.prod.yaml"*) echo 'services: {} # v1';;
  *"show refs/tags/v1.0.0:Caddyfile"*) echo 'caddy v1';;
  *"show refs/tags/v1.1.0:"*) last="\${@: -1}"; cat "${src}/\${last#*:}";;
esac`,
  );
  stub(
    'docker',
    `case "$*" in
  build*) echo "docker $*" >> "${log}"; ${opts.buildFails ? 'exit 1' : 'exit 0'};;
  "image inspect --format {{.Id}} smartup-hub:v1.1.0") echo ${NEW_ID};;
  "image inspect --format {{.Id}} smartup-hub:v0.9.0") echo ${REBUILT_ID};;
  "image inspect"*) for id in ${(opts.missingImages ?? []).join(' ')}; do [ "\${@: -1}" = "$id" ] && exit 1; done; exit 0;;
  *"exec -T postgres psql"*) cat "${root}/pgboss-version";;
  *"run --rm -T migrate"*) echo "migrate HUB_IMAGE=$HUB_IMAGE" >> "${log}"; ${opts.bumpPgboss ? `echo 47 > "${root}/pgboss-version";` : ''} ${opts.migrateFails ? 'exit 1' : 'exit 0'};;
  *" up -d"*) echo "up HUB_IMAGE=$HUB_IMAGE \${*##*up -d}" >> "${log}"; echo "$HUB_IMAGE" > "${root}/running";;
  *"ps -q web"*) echo cid-web;;
  "inspect --format {{.Image}} cid-web") cat "${root}/running";;
  *) echo "docker $*" >> "${log}";;
esac`,
  );
  const bad = (opts.badReady ?? []).join(' ');
  stub('curl', `running=$(cat "${root}/running"); for id in ${bad}; do [ "$id" = "$running" ] && exit 22; done; echo '{"status":"ready","checks":{"db":"ok"}}'`);
  stub('sleep', 'exit 0');
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        HUB_DIR: root,
        HUB_SRC: src,
        HUB_DOMAIN: 'hub.test',
        READY_ATTEMPTS: '3',
        ...env,
      },
    });
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : '');
  const calls = () => read('calls.log').trim().split('\n').filter(Boolean);
  return { root, run, read, calls };
}

test('выкладка тега: сборка, миграции новым образом, перезапуск по идентификатору, /api/ready, запись выпуска', () => {
  const box = sandbox();
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status, result.stderr).toBe(0);
  const calls = box.calls();
  const at = (prefix: string) => calls.findIndex((line) => line.startsWith(prefix));
  expect(at('git -C')).toBeGreaterThan(-1);
  expect(calls.find((line) => line.startsWith('docker build'))).toContain('--tag smartup-hub:v1.1.0');
  // Миграции идут раньше перезапуска и тем же новым образом, перезапуск только web и worker.
  expect(at(`migrate HUB_IMAGE=${NEW_ID}`)).toBeGreaterThan(at('docker build'));
  expect(at(`up HUB_IMAGE=${NEW_ID}`)).toBeGreaterThan(at('migrate'));
  expect(calls.find((line) => line.startsWith('up '))).toMatch(/web worker$/);
  expect(box.read('releases/current').trim()).toBe(`v1.1.0 ${NEW_ID} 46`);
  expect(box.read('releases/previous').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(result.stdout).toContain('v1.1.0');
});

test('тег не по образцу и выкладка без записанного выпуска: отказ без сборки', () => {
  for (const tag of ['main', 'v1.1.0;rm -rf /', '../v1', '']) {
    const box = sandbox();
    const result = box.run(['deploy', tag]);
    expect(result.status, tag).not.toBe(0);
    expect(box.calls(), tag).toEqual([]);
  }
  const box = sandbox();
  writeFileSync(join(box.root, 'releases/current'), '');
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('record');
  expect(box.calls()).toEqual([]);
});

test('сбой сборки или миграций: работающие службы не трогаются, выпуск не меняется', () => {
  for (const opts of [{ buildFails: true }, { migrateFails: true }]) {
    const box = sandbox(opts);
    const result = box.run(['deploy', 'v1.1.0']);
    expect(result.status, JSON.stringify(opts)).not.toBe(0);
    expect(box.calls().filter((line) => line.startsWith('up '))).toEqual([]);
    expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  }
});

test('новый образ не отвечает на /api/ready: возврат прежнего образа, код ошибки, выпуск не меняется', () => {
  const box = sandbox({ badReady: [NEW_ID] });
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status).toBe(1);
  const ups = box.calls().filter((line) => line.startsWith('up '));
  expect(ups.map((line) => line.split(' ')[1])).toEqual([`HUB_IMAGE=${NEW_ID}`, `HUB_IMAGE=${OLD_ID}`]);
  expect(box.read('running').trim()).toBe(OLD_ID);
  expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(result.stderr).toContain('прежний образ');
});

test('схема pg-boss изменилась и новый образ не поднялся: автоматического отката нет, ссылка на памятку', () => {
  const box = sandbox({ bumpPgboss: true, badReady: [NEW_ID] });
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status).toBe(2);
  expect(box.calls().filter((line) => line.startsWith('up '))).toHaveLength(1);
  expect(result.stderr).toContain('0183');
  expect(result.stderr).toContain('docs/runbooks/rollback.md');
  // Записан тот выпуск, что работает: rollback откажет до плана отката pg-boss, после него вернёт прежний образ.
  expect(box.read('releases/current').trim()).toBe(`v1.1.0 ${NEW_ID} 47`);
  expect(box.read('releases/previous').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(box.run(['rollback']).status).toBe(2);
  writeFileSync(join(box.root, 'pgboss-version'), '46\n');
  const back = box.run(['rollback']);
  expect(back.status, back.stderr).toBe(0);
  expect(box.read('running').trim()).toBe(OLD_ID);
});

test('изменился compose.prod.yaml: файл копируется и пересоздаются все службы', () => {
  const box = sandbox({ composeChanged: true });
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status, result.stderr).toBe(0);
  expect(box.read('compose.prod.yaml')).toContain('# v2');
  expect(box.calls().find((line) => line.startsWith('up '))).not.toMatch(/web|worker/);
});

test('откат: прежний образ из releases/previous, выпуски меняются местами', () => {
  const box = sandbox();
  writeFileSync(join(box.root, 'releases/current'), `v1.1.0 ${NEW_ID} 46\n`);
  writeFileSync(join(box.root, 'releases/previous'), `v1.0.0 ${OLD_ID} 46\n`);
  writeFileSync(join(box.root, 'running'), `${NEW_ID}\n`);
  const result = box.run(['rollback']);
  expect(result.status, result.stderr).toBe(0);
  expect(box.calls().filter((line) => line.startsWith('up ')).map((line) => line.split(' ')[1])).toEqual([`HUB_IMAGE=${OLD_ID}`]);
  expect(box.calls().some((line) => line.startsWith('migrate'))).toBe(false);
  expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(box.read('releases/previous').trim()).toBe(`v1.1.0 ${NEW_ID} 46`);
});

test('откат после смены схемы pg-boss отказывает: сначала план отката библиотеки (решение 0183)', () => {
  const box = sandbox();
  writeFileSync(join(box.root, 'pgboss-version'), '47\n');
  writeFileSync(join(box.root, 'releases/current'), `v1.1.0 ${NEW_ID} 47\n`);
  writeFileSync(join(box.root, 'releases/previous'), `v1.0.0 ${OLD_ID} 46\n`);
  const result = box.run(['rollback']);
  expect(result.status).toBe(2);
  expect(box.calls().filter((line) => line.startsWith('up '))).toEqual([]);
  expect(result.stderr).toContain('getRollbackPlans');
});

test('откат без прежнего выпуска отказывает', () => {
  const box = sandbox();
  const result = box.run(['rollback']);
  expect(result.status).not.toBe(0);
  expect(box.calls().filter((line) => line.startsWith('up '))).toEqual([]);
});

test('record записывает выпуск, запущенный вручную по памятке, только с идентификатором образа', () => {
  const box = sandbox();
  writeFileSync(join(box.root, 'releases/current'), '');
  expect(box.run(['record', 'v1.0.0', 'smartup-hub:v1.0.0']).status).not.toBe(0);
  const result = box.run(['record', 'v1.0.0', OLD_ID]);
  expect(result.status, result.stderr).toBe(0);
  expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
});

// Откат дальше одного выпуска (решение 0228, пункт 2): прежний код свои миграции уже применил, а его migrate на базе с
// более новыми миграциями отказывает. Поэтому выкладка старого тега через deploy не проходит, а rollback <тег>
// возвращает выпуск из журнала history.log без миграций.
const threeReleases = (box: ReturnType<typeof sandbox>) => {
  writeFileSync(join(box.root, 'releases/current'), `v1.1.0 ${NEW_ID} 46\n`);
  writeFileSync(join(box.root, 'releases/previous'), `v1.0.0 ${OLD_ID} 46\n`);
  writeFileSync(join(box.root, 'running'), `${NEW_ID}\n`);
  writeFileSync(
    join(box.root, 'releases/history.log'),
    [
      `2026-11-01T10:00:00Z record v0.9.0 ${'sha256:' + '9'.repeat(64)} pgboss=46`,
      `2026-11-05T10:00:00Z deploy v0.9.0 ${OLDEST_ID} pgboss=46`,
      `2026-11-10T10:00:00Z deploy v1.0.0 ${OLD_ID} pgboss=46`,
      `2026-11-20T10:00:00Z deploy v1.1.0 ${NEW_ID} pgboss=46`,
      '',
    ].join('\n'),
  );
};

test('откат на названный выпуск дальше одного: образ из журнала, без сборки и миграций, выпуск записан', () => {
  const box = sandbox();
  threeReleases(box);
  const result = box.run(['rollback', 'v0.9.0']);
  expect(result.status, result.stderr).toBe(0);
  const calls = box.calls();
  // Берётся последняя запись выпуска в журнале, а не первая.
  expect(calls.filter((line) => line.startsWith('up ')).map((line) => line.split(' ')[1])).toEqual([`HUB_IMAGE=${OLDEST_ID}`]);
  expect(calls.some((line) => line.startsWith('migrate'))).toBe(false);
  expect(calls.some((line) => line.startsWith('docker build'))).toBe(false);
  expect(box.read('running').trim()).toBe(OLDEST_ID);
  expect(box.read('releases/current').trim()).toBe(`v0.9.0 ${OLDEST_ID} 46`);
  expect(box.read('releases/previous').trim()).toBe(`v1.1.0 ${NEW_ID} 46`);
  expect(box.read('releases/history.log')).toMatch(new RegExp(`rollback to v0\\.9\\.0 ${OLDEST_ID}\\n$`));
});

test('откат на названный выпуск: нет в журнале, тег не по образцу или это текущий выпуск - отказ без перезапуска', () => {
  for (const tag of ['v0.8.0', 'main', 'v1.1.0']) {
    const box = sandbox();
    threeReleases(box);
    const result = box.run(['rollback', tag]);
    expect(result.status, tag).not.toBe(0);
    expect(box.calls().filter((line) => line.startsWith('up ')), tag).toEqual([]);
    expect(box.read('releases/current').trim(), tag).toBe(`v1.1.0 ${NEW_ID} 46`);
  }
});

test('откат на названный выпуск после смены схемы pg-boss отказывает, как откат на один выпуск', () => {
  const box = sandbox();
  threeReleases(box);
  writeFileSync(join(box.root, 'pgboss-version'), '47\n');
  const result = box.run(['rollback', 'v0.9.0']);
  expect(result.status).toBe(2);
  expect(box.calls().filter((line) => line.startsWith('up '))).toEqual([]);
  expect(result.stderr).toContain('getRollbackPlans');
});

test('названный выпуск не ответил на /api/ready: возвращается текущий образ, выпуски не меняются, ссылка на откат базы', () => {
  const box = sandbox({ badReady: [OLDEST_ID] });
  threeReleases(box);
  const result = box.run(['rollback', 'v0.9.0']);
  expect(result.status).toBe(1);
  expect(box.calls().filter((line) => line.startsWith('up ')).map((line) => line.split(' ')[1])).toEqual([`HUB_IMAGE=${OLDEST_ID}`, `HUB_IMAGE=${NEW_ID}`]);
  expect(box.read('running').trim()).toBe(NEW_ID);
  expect(box.read('releases/current').trim()).toBe(`v1.1.0 ${NEW_ID} 46`);
  expect(box.read('releases/previous').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(result.stderr).toContain('docs/runbooks/rollback.md');
  expect(result.stderr).toContain('раздел 5');
});

test('образа названного выпуска на сервере нет: тег собирается заново, миграции не запускаются', () => {
  const box = sandbox({ missingImages: [OLDEST_ID] });
  threeReleases(box);
  const result = box.run(['rollback', 'v0.9.0']);
  expect(result.status, result.stderr).toBe(0);
  const calls = box.calls();
  expect(calls.find((line) => line.startsWith('docker build'))).toContain('--tag smartup-hub:v0.9.0');
  expect(calls.some((line) => line.startsWith('migrate'))).toBe(false);
  expect(box.read('releases/current').trim()).toBe(`v0.9.0 ${REBUILT_ID} 46`);
});

test('выкладка тега старее текущего отказывает до сборки и называет rollback <тег>', () => {
  const box = sandbox({ tagOrder: ['v0.9.0', 'v1.0.0', 'v1.1.0'] });
  threeReleases(box);
  const result = box.run(['deploy', 'v0.9.0']);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('deploy.sh rollback v0.9.0');
  const calls = box.calls();
  expect(calls.some((line) => line.startsWith('docker build'))).toBe(false);
  expect(calls.some((line) => line.startsWith('migrate'))).toBe(false);
  expect(calls.filter((line) => line.startsWith('up '))).toEqual([]);
  // Тег новее текущего при той же истории выкладывается как обычно.
  const forward = sandbox({ tagOrder: ['v0.9.0', 'v1.0.0', 'v1.1.0'] });
  const ok = forward.run(['deploy', 'v1.1.0']);
  expect(ok.status, ok.stderr).toBe(0);
});
