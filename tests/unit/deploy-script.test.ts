import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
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


type Opts = {
  staleReplica?: boolean;
  staleWorker?: boolean;
  invalidGate?: boolean;
  loadFails?: boolean;
  wrongId?: boolean;
  migrateFails?: boolean;
  unreadableAfter?: boolean;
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
  for (const dir of [root, src]) {
    mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
    writeFileSync(join(dir, 'docker/kb-export/Caddyfile.gate'), 'gate v1\n');
  }
  mkdirSync(join(root, 'trusted'));
  for (const [tag, image] of [['v1.0.0', OLD_ID], ['v1.1.0', NEW_ID], ['v0.9.0', OLDEST_ID]] as const) {
    const dir = join(root, 'bundles', tag);
    mkdirSync(join(dir, 'docker/kb-export'), { recursive: true });
    const commit = opts.tagOrder ? String(opts.tagOrder.indexOf(tag) + 1).padStart(40, '0') : 'c'.repeat(40);
    const lines = [`RDY1 ${tag} ${commit} ${commit} ${image} linux/amd64 0600_srch1_title_mask.sql`];
    for (const file of ['image.tar', 'sbom.spdx.json', 'compose.prod.yaml', 'Caddyfile', 'docker/kb-export/Caddyfile.gate']) {
      const body = file === 'image.tar' ? image : file === 'sbom.spdx.json' ? '{"spdxVersion":"SPDX-2.3"}' : readFileSync(join(tag === 'v1.1.0' ? src : root, file), 'utf8');
      writeFileSync(join(dir, file), body);
      lines.push(createHash('sha256').update(body).digest('hex') + '  ' + file);
    }
    writeFileSync(join(root, 'trusted', tag + '.manifest'), lines.join('\n') + '\n');
  }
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
  *"show refs/tags/"*":docker/kb-export/Caddyfile.gate"*) echo 'gate v1';;
  *"show refs/tags/v1.1.0:"*) last="\${@: -1}"; cat "${src}/\${last#*:}";;
esac`,
  );
  stub(
    'docker',
    `case "$*" in
  build*) echo "docker $*" >> "${log}"; exit 1;;
  "image load"*) echo "load $(cat "\${@: -1}")" >> "${log}"; ${opts.loadFails ? 'exit 1' : 'exit 0'};;
  "image inspect --format"*) echo "${opts.wrongId ? 'wrong' : '${@: -1}'} linux/amd64";;
  "image inspect"*) for id in ${(opts.missingImages ?? []).join(' ')}; do [ "\${@: -1}" = "$id" ] && exit 1; done; exit 0;;
  *"exec -T postgres psql"*) ${opts.unreadableAfter ? `if grep -q '^migrate ' "${log}"; then exit 1; fi;` : ''} cat "${root}/pgboss-version";;
  *"-T migrate"*) echo "migration-config $*" >> "${log}"; echo "migrate HUB_IMAGE=$HUB_IMAGE" >> "${log}"; ${opts.bumpPgboss ? `echo 47 > "${root}/pgboss-version";` : ''} ${opts.migrateFails ? 'exit 1' : 'exit 0'};;
  *" up -d"*) echo "profiles \${COMPOSE_PROFILES:-}" >> "${log}"; echo "up HUB_IMAGE=$HUB_IMAGE \${*##*up -d}" >> "${log}"; echo "$HUB_IMAGE" > "${root}/running";;
  *"exec -T caddy cat"*) cat "${root}/Caddyfile";;
  *"exec -T export-gate cat"*) cat "${root}/docker/kb-export/Caddyfile.gate";;
  *"Caddyfile.gate"*"caddy validate"*) ${opts.invalidGate ? 'exit 1' : 'exit 0'};;
  *"--profile replica ps -q web2"*) if [ "\${COMPOSE_PROFILES:-}" = replica ]; then echo cid-web2; fi;;
  *"ps -q web2"*) echo cid-web2;;
  *"ps -q worker"*) echo cid-worker;;
  *"ps -q web"*) echo cid-web;;
  "inspect --format {{.Image}} cid-web2") ${opts.staleReplica ? `echo ${OLD_ID}` : `cat "${root}/running"`};;
  "inspect --format {{.Image}} cid-worker") cat "${root}/running";;
  "exec cid-worker node scripts/worker-healthcheck.mjs") ${opts.staleWorker ? `[ "$(cat "${root}/running")" != "${NEW_ID}" ]` : 'exit 0'};;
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

test('выкладка тега: загрузка, миграции новым образом, перезапуск по идентификатору, /api/ready, запись выпуска', () => {
  const box = sandbox();
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status, result.stderr).toBe(0);
  const calls = box.calls();
  const at = (prefix: string) => calls.findIndex((line) => line.startsWith(prefix));
  expect(at('git -C')).toBeGreaterThan(-1);
  expect(at('docker build')).toBe(-1);
  expect(at(`load ${NEW_ID}`)).toBeGreaterThan(-1);
  // Миграции идут раньше перезапуска и тем же новым образом, перезапуск только web и worker.
  expect(at(`migrate HUB_IMAGE=${NEW_ID}`)).toBeGreaterThan(at('load '));
  const command = calls.find((line) => line.startsWith('migration-config '));
  expect(command).toContain(`--project-directory ${box.root}`);
  expect(command).not.toContain(`-f ${box.root}/compose.prod.yaml`);
  expect(command).toContain('--profile tools run --rm --no-deps -T migrate');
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

test('сбой загрузки или миграций: работающие службы не трогаются, выпуск не меняется', () => {
  for (const opts of [{ loadFails: true }, { migrateFails: true }]) {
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
  // Неготовый выпуск не заменяет последний проверенный даже при смене схемы.
  expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
  expect(box.read('releases/unready').trim()).toBe(`v1.1.0 ${NEW_ID} 47`);
  expect(box.run(['deploy', 'v1.1.0']).status).toBe(2);
  expect(box.run(['rollback']).status).toBe(2);
  writeFileSync(join(box.root, 'pgboss-version'), '46\n');
  const back = box.run(['rollback']);
  expect(back.status, back.stderr).toBe(0);
  expect(box.read('running').trim()).toBe(OLD_ID);
  expect(box.read('releases/unready')).toBe('');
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

test('образа названного выпуска на сервере нет: загружается проверенный архив, миграции не запускаются', () => {
  const box = sandbox({ missingImages: [OLDEST_ID] });
  threeReleases(box);
  const result = box.run(['rollback', 'v0.9.0']);
  expect(result.status, result.stderr).toBe(0);
  const calls = box.calls();
  expect(calls.some((line) => line.startsWith('docker build'))).toBe(false);
  expect(calls).toContain(`load ${OLDEST_ID}`);
  expect(calls.some((line) => line.startsWith('migrate'))).toBe(false);
  expect(box.read('releases/current').trim()).toBe(`v0.9.0 ${OLDEST_ID} 46`);
});

test('выкладка тега старее текущего отказывает до загрузки и называет rollback <тег>', () => {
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

test('общий ответ не скрывает прежнюю реплику или остановившийся worker', () => {
  for (const opts of [{ staleReplica: true }, { staleWorker: true }]) {
    const box = sandbox(opts);
    expect(box.run(['deploy', 'v1.1.0'], { COMPOSE_PROFILES: 'replica' }).status).not.toBe(0);
    expect(box.read('releases/current')).toContain(OLD_ID);
  }
});

test('некорректный шлюз останавливает выпуск до миграций', () => {
  const box = sandbox({ invalidGate: true });
  expect(box.run(['deploy', 'v1.1.0']).status).not.toBe(0);
  expect(box.calls().some((call) => call.startsWith('migrate'))).toBe(false);
  expect(box.read('releases/current')).toContain(OLD_ID);
});

test('профиль второй копии из deploy.env передан в Compose при смене настройки', () => {
  const box = sandbox({ composeChanged: true });
  writeFileSync(join(box.root, 'deploy.env'), 'COMPOSE_PROFILES=replica\n');
  const result = box.run(['deploy', 'v1.1.0']);
  expect(result.status, result.stderr).toBe(0);
  expect(box.calls()).toContain('profiles replica');
});

test('до миграций требуется доступный образ возврата и исходный комплект конфигурации', () => {
  const missing = sandbox({ missingImages: [OLD_ID] });
  const changed = sandbox();
  writeFileSync(join(changed.root, 'Caddyfile'), 'manual edit\n');
  for (const box of [missing, changed]) {
    expect(box.run(['deploy', 'v1.1.0']).status).not.toBe(0);
    expect(box.calls().some((line) => line.startsWith('migrate'))).toBe(false);
  }
});

test('испорченный комплект или чужой ID останавливает выкладку до миграций', () => {
  for (const target of ['image.tar', 'sbom.spdx.json', 'docker/kb-export/Caddyfile.gate', 'trusted', 'wrongId']) {
    const box = sandbox({ wrongId: target === 'wrongId' });
    if (target !== 'wrongId') {
      const path = target === 'trusted' ? 'trusted/v1.1.0.manifest' : 'bundles/v1.1.0/' + target;
      writeFileSync(join(box.root, path), 'changed');
    }
    expect(box.run(['deploy', 'v1.1.0']).status, target).not.toBe(0);
    expect(box.calls().some((line) => /^(up |migrate |docker build)/.test(line))).toBe(false);
    if (target !== 'wrongId') expect(box.calls().some((line) => line.startsWith('load '))).toBe(false);
    expect(box.read('releases/current')).toContain(OLD_ID);
  }
});

test('первый запуск устанавливает только проверенные файлы и не перезаписывает действующий выпуск', () => {
  const box = sandbox({ composeChanged: true });
  expect(box.run(['prepare', 'v1.1.0']).status).not.toBe(0);
  unlinkSync(join(box.root, 'releases/current'));
  expect(box.run(['prepare', 'v1.1.0']).status).not.toBe(0);
  expect(box.read('compose.prod.yaml')).toContain('# v1');
  for (const file of ['Caddyfile', 'compose.prod.yaml', 'docker/kb-export/Caddyfile.gate']) unlinkSync(join(box.root, file));
  const result = box.run(['prepare', 'v1.1.0']);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe(`HUB_IMAGE=${NEW_ID}`);
  expect(box.read('compose.prod.yaml')).toContain('# v2');
  expect(box.read('docker/kb-export/Caddyfile.gate')).toBe('gate v1\n');
  expect(box.read('releases/current')).toBe('');
  expect(box.calls().some((line) => /^(migrate|up )/.test(line))).toBe(false);
});

test('record не перезаписывает уже зарегистрированный выпуск', () => {
  const box = sandbox();
  writeFileSync(join(box.root, 'running'), NEW_ID + '\n');
  expect(box.run(['record', 'v1.1.0', NEW_ID]).status).not.toBe(0);
  expect(box.read('releases/current')).toContain(OLD_ID);
});

test('обычный откат восстанавливает отсутствующий образ из проверенного комплекта', () => {
  const box = sandbox({ missingImages: [OLD_ID] });
  writeFileSync(join(box.root, 'releases/current'), `v1.1.0 ${NEW_ID} 46\n`);
  writeFileSync(join(box.root, 'releases/previous'), `v1.0.0 ${OLD_ID} 46\n`);
  const result = box.run(['rollback']);
  expect(result.status, result.stderr).toBe(0);
  expect(box.calls()).toContain(`load ${OLD_ID}`);
  expect(box.calls().some((line) => line.startsWith('migrate'))).toBe(false);
});

test('после ошибки мигратора новая или неизвестная схема блокирует выкладку до вмешательства DBA', () => {
  for (const opts of [{ bumpPgboss: true, migrateFails: true }, { unreadableAfter: true }]) {
    const box = sandbox(opts);
    const failed = box.run(['deploy', 'v1.1.0']);
    expect(failed.status, failed.stderr).toBe(2);
    expect(box.read('releases/current').trim()).toBe(`v1.0.0 ${OLD_ID} 46`);
    expect(box.read('releases/unready').trim()).toBe(`v1.1.0 ${NEW_ID} ${opts.bumpPgboss ? '47' : 'unknown'}`);
    expect(box.run(['deploy', 'v1.1.0']).status).toBe(2);
    expect(box.calls().filter(line => line.startsWith('migrate '))).toHaveLength(1);
    expect(box.calls().some(line => line.startsWith('up '))).toBe(false);
  }
});

test('остановка до миграций, если схема уже расходится с записью текущего выпуска', () => {
  const box = sandbox();
  writeFileSync(join(box.root, 'pgboss-version'), '47\n');
  expect(box.run(['deploy', 'v1.1.0']).status).toBe(2);
  expect(box.calls().some(line => line.startsWith('migrate '))).toBe(false);
});

test('после заполнения окружения первичная проверка требует готовых конфигураций обоих прокси', () => {
  for (const invalidGate of [false, true]) {
    const box = sandbox({ invalidGate });
    unlinkSync(join(box.root, 'releases/current'));
    expect(box.run(['prepare', 'v1.0.0']).status).toBe(0);
    const check = box.run(['preflight', 'v1.0.0', OLD_ID]);
    expect(check.status, check.stderr).toBe(invalidGate ? 1 : 0);
    expect(box.run(['preflight', 'v1.0.0', NEW_ID]).status).not.toBe(0);
    writeFileSync(join(box.root, 'Caddyfile'), 'manual');
    expect(box.run(['preflight', 'v1.0.0', OLD_ID]).status).not.toBe(0);
    expect(box.calls().some(line => /^(migrate|up )/.test(line))).toBe(false);
  }
});
