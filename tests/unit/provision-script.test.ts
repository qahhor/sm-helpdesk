import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as anyTest } from 'vitest';

// Подготовка сервера одной командой (план OPS1, часть Б): scripts/ops/provision.sh в режиме check только сообщает
// расхождения, в режиме apply приводит сервер к состоянию из памятки запуска. Сценарий запускается с подставными
// системными командами (id, useradd, apt-get, systemctl, docker, chown, chmod, stat) в каталоге-песочнице: настоящий
// сервер он здесь не трогает. Настоящие права и владельцы проверяются отдельным прогоном в контейнере Linux
// (docs/plans/OPS1-report.md).

// В Git Bash на Windows запуск каждой подставной команды идёт десятки миллисекунд, один прогон сценария до 15 секунд.
const test = (name: string, fn: () => void) => anyTest(name, { timeout: 120_000 }, fn);
// Второстепенные случаи на Windows идут только по просьбе (HUB_SERVER_SCRIPT_TESTS=1), на Linux всегда: так же
// сделано у остальных сценариев сервера (решение 0572).
const slow = (name: string, fn: () => void) => anyTest.skipIf(process.platform === 'win32' && !process.env.HUB_SERVER_SCRIPT_TESTS)(name, { timeout: 120_000 }, fn);

const OPS = join(process.cwd(), 'scripts/ops');
const SCRIPT = join(OPS, 'provision.sh');
const UNITS = join(OPS, 'systemd');
const SCRIPTS = ['backup.sh', 'audit-export.sh', 'wal-ship.sh', 'wal-status.sh', 'base-backup.sh', 'restore-pitr.sh', 'host-watch.sh', 'domain-certs.sh', 'server-audit.mjs'];
const TIMERS = ['hub-backup', 'hub-audit-export', 'hub-wal-ship', 'hub-base-backup', 'hub-host-watch', 'hub-domain-certs'];

const unit = (name: string) => readFileSync(join(UNITS, name), 'utf8');

type Opts = { uid?: string; backupEnv?: boolean; daemonJson?: string; crontab?: string; env?: string };

function sandbox(opts: Opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hub-provision-'));
  const bin = join(root, 'bin');
  for (const dir of ['bin', 'state', 'state/own', 'state/mode', 'hub', 'sys/etc/docker']) mkdirSync(join(root, dir), { recursive: true });
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // Ключ файла в записях владельца и прав: путь без знаков, которые не годятся в имя файла.
  const key = `key() { REPLY="\${1//[^A-Za-z0-9]/_}"; }`;
  stub(
    'id',
    `echo "id $*" >> "$SANDBOX/calls"
case "$*" in
  -u) echo "\${STUB_UID:-0}";;
  "-u deploy"|"-g deploy") grep -qx deploy "$SANDBOX/state/users" 2>/dev/null && echo 1001 || exit 1;;
  "-nG deploy") cat "$SANDBOX/state/groups" 2>/dev/null; echo deploy;;
  *) exit 1;;
esac`,
  );
  stub('getent', 'exit 0');
  stub('useradd', 'echo "useradd $*" >> "$SANDBOX/calls"; echo "${@: -1}" >> "$SANDBOX/state/users"');
  stub('usermod', 'echo "usermod $*" >> "$SANDBOX/calls"; echo docker > "$SANDBOX/state/groups"');
  // Установка пакета: после неё команды age и rclone появляются на сервере.
  stub(
    'apt-get',
    `echo "apt-get $*" >> "$SANDBOX/calls"
for arg in "$@"; do
  case "$arg" in age|rclone) printf '#!/usr/bin/env bash\\nexit 0\\n' > "$SANDBOX/bin/$arg"; chmod 755 "$SANDBOX/bin/$arg";; esac
done`,
  );
  stub('docker', 'echo "docker $*" >> "$SANDBOX/calls"; exit 0');
  stub(
    'systemctl',
    `echo "systemctl $*" >> "$SANDBOX/calls"
case "$1" in
  is-enabled) grep -qx "\${@: -1}" "$SANDBOX/state/enabled" 2>/dev/null;;
  enable) shift; for arg in "$@"; do case "$arg" in --*) ;; *) echo "$arg" >> "$SANDBOX/state/enabled";; esac; done;;
esac`,
  );
  stub('crontab', 'cat "$SANDBOX/state/crontab" 2>/dev/null || exit 1');
  stub('chown', `${key}\nowner="$1"; shift; for path in "$@"; do key "$path"; echo "$owner" > "$SANDBOX/state/own/$REPLY"; done`);
  stub('chmod', `${key}\nmode="$1"; shift; for path in "$@"; do key "$path"; echo "$mode" > "$SANDBOX/state/mode/$REPLY"; done`);
  stub(
    'stat',
    `${key}
path="\${@: -1}"; [ -e "$path" ] || exit 1
key "$path"; own=0:0; mode=644
[ -f "$SANDBOX/state/own/$REPLY" ] && read -r own < "$SANDBOX/state/own/$REPLY"
[ -f "$SANDBOX/state/mode/$REPLY" ] && read -r mode < "$SANDBOX/state/mode/$REPLY"
echo "$own $mode"`,
  );
  if (opts.backupEnv !== false) writeFileSync(join(root, 'hub/backup.env'), 'BACKUP_RECIPIENT=age1examplepublickey\nBACKUP_REMOTE=r2-backups:hub-backups\n');
  if (opts.daemonJson !== undefined) writeFileSync(join(root, 'sys/etc/docker/daemon.json'), opts.daemonJson);
  if (opts.crontab !== undefined) writeFileSync(join(root, 'state/crontab'), opts.crontab);
  if (opts.env !== undefined) writeFileSync(join(root, 'hub/.env'), opts.env);

  // В Git Bash путь к заглушкам строим уже в формате POSIX. Без заглушек запуск запрещён.
  const wrapper = `
    export SANDBOX="$PWD" PATH="$PWD/bin:$PATH" HUB_DIR="$PWD/hub" BACKUP_DIR="$PWD/backups" PROVISION_ROOT="$PWD/sys"
    for tool in id useradd usermod apt-get docker systemctl crontab chown chmod stat; do
      [[ "$(command -v "$tool")" == "$PWD/bin/$tool" ]] || exit 125
    done
    script="$1"; shift
    exec bash "$script" "$@"
  `;
  const run = (...args: string[]) =>
    spawnSync('bash', ['-c', wrapper, 'provision', SCRIPT, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, STUB_UID: opts.uid ?? '0' } });
  const read = (name: string) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : '');
  const record = (dir: 'own' | 'mode', path: string) => read(`state/${dir}/${dirKey(root, path)}`).trim();
  return { root, run, read, calls: () => read('calls'), enabled: () => read('state/enabled').split('\n').filter(Boolean), record };
}

/** Тот же ключ, что считает заглушка: путь песочницы в записи bash, знаки вне букв и цифр заменены. */
function dirKey(root: string, path: string) {
  const posix = spawnSync('bash', ['-c', 'printf %s "$PWD"'], { cwd: root, encoding: 'utf8' }).stdout;
  return `${posix}/${path}`.replace(/[^A-Za-z0-9]/g, '_');
}

test('файлы таймеров повторяют расписание памятки запуска', () => {
  expect(unit('hub-backup.timer')).toMatch(/^OnCalendar=\*-\*-\* 02:30:00$/m);
  expect(unit('hub-audit-export.timer')).toMatch(/^OnCalendar=\*-\*-\* 02:45:00$/m);
  expect(unit('hub-wal-ship.timer')).toMatch(/^OnCalendar=minutely$/m);
  expect(unit('hub-base-backup.timer')).toMatch(/^OnCalendar=Sun \*-\*-\* 01:30:00$/m);
  expect(unit('hub-host-watch.timer')).toMatch(/^OnUnitActiveSec=5min$/m);
  expect(unit('hub-domain-certs.timer')).toMatch(/^OnCalendar=\*-\*-\* 06:10:00$/m);
  // Ночная копия и выгрузка журнала после простоя сервера запускаются при старте: пропуск не остаётся незамеченным.
  for (const name of ['hub-backup', 'hub-audit-export']) expect(unit(`${name}.timer`)).toMatch(/^Persistent=true$/m);
  // Базовая копия тяжёлая: после простоя она ждёт своего окна, а не идёт в рабочее время.
  expect(unit('hub-base-backup.timer')).not.toMatch(/Persistent=true/);
  for (const name of TIMERS) expect(unit(`${name}.timer`)).toMatch(/^WantedBy=timers\.target$/m);
});

test('каждая служба запускает один сценарий из списка установки и читает настройки копий', () => {
  const scriptOf: Record<string, string> = {
    'hub-backup': 'backup.sh',
    'hub-audit-export': 'audit-export.sh',
    'hub-wal-ship': 'wal-ship.sh',
    'hub-base-backup': 'base-backup.sh',
    'hub-host-watch': 'host-watch.sh',
    'hub-domain-certs': 'domain-certs.sh',
  };
  expect(readdirSync(UNITS).sort()).toEqual(TIMERS.flatMap((name) => [`${name}.service`, `${name}.timer`]).sort());
  const provision = readFileSync(SCRIPT, 'utf8');
  for (const [name, script] of Object.entries(scriptOf)) {
    const service = unit(`${name}.service`);
    expect(service).toMatch(/^Type=oneshot$/m);
    expect(service).toContain(`/opt/smartup-hub/${script}`);
    // Настройки копий подключаются так же, как делала строка cron: файл backup.env целиком в окружение.
    if (name !== 'hub-host-watch' && name !== 'hub-domain-certs') expect(service).toContain('set -a; . /opt/smartup-hub/backup.env; set +a;');
    expect(provision).toContain(script);
  }
  for (const script of SCRIPTS) expect(provision).toContain(script);
});

test('check на пустом сервере сообщает расхождения и ничего не меняет', () => {
  const box = sandbox();
  const result = box.run('check');
  expect(result.status).toBe(1);
  expect(result.stdout).toMatch(/^нет\s+.*пользователь выкладки/m);
  expect(result.stdout).toMatch(/^нет\s+.*age/m);
  expect(result.stdout).toMatch(/^нет\s+.*hub-backup\.timer/m);
  expect(box.calls()).not.toMatch(/^(useradd|usermod|apt-get|systemctl enable|systemctl daemon-reload)/m);
  expect(existsSync(join(box.root, 'hub/backup.sh'))).toBe(false);
  expect(existsSync(join(box.root, 'sys/etc/systemd/system/hub-backup.timer'))).toBe(false);
  expect(existsSync(join(box.root, 'sys/etc/logrotate.d/smartup-hub'))).toBe(false);
  expect(existsSync(join(box.root, 'backups'))).toBe(false);
});

test('apply ставит сценарии, таймеры и настройки; повторный запуск ничего не меняет', () => {
  const box = sandbox();
  const first = box.run('apply');
  expect(first.stderr).toBe('');
  expect(first.status).toBe(0);
  expect(first.stdout).not.toMatch(/^нет/m);

  for (const script of SCRIPTS) {
    expect(readFileSync(join(box.root, 'hub', script), 'utf8')).toBe(readFileSync(join(OPS, script), 'utf8'));
    expect(box.record('mode', `hub/${script}`)).toBe('700');
    expect(box.record('own', `hub/${script}`)).toBe('0:0');
  }
  // Пути в файлах служб ведут в каталог портала этого сервера.
  const installed = box.read('sys/etc/systemd/system/hub-backup.service');
  expect(installed).toContain('/hub/backup.sh');
  expect(installed).not.toContain('/opt/smartup-hub');
  expect(box.enabled().sort()).toEqual(['hub-audit-export.timer', 'hub-backup.timer', 'hub-domain-certs.timer', 'hub-host-watch.timer']);
  expect(box.calls()).toMatch(/^systemctl daemon-reload$/m);
  expect(box.calls()).toMatch(/^useradd .*deploy$/m);
  expect(box.calls()).toMatch(/^usermod -aG docker deploy$/m);
  expect(box.calls()).toMatch(/^apt-get install -y .*age/m);

  expect(JSON.parse(box.read('sys/etc/docker/daemon.json'))).toEqual({ 'log-driver': 'json-file', 'log-opts': { 'max-size': '50m', 'max-file': '10' } });
  expect(box.read('sys/etc/logrotate.d/smartup-hub')).toContain('/var/log/hub-*.log { daily rotate 30 compress missingok notifempty }');
  expect(box.read('sys/etc/apt/apt.conf.d/20auto-upgrades')).toContain('APT::Periodic::Unattended-Upgrade "1";');

  // Каталоги: портал и секреты у пользователя выкладки, копии у root. Рекурсивной смены владельца нет.
  expect(box.record('own', 'hub')).toBe('1001:1001');
  expect(box.record('mode', 'hub')).toBe('750');
  expect(box.record('own', 'hub/secrets')).toBe('1001:1001');
  expect(box.record('mode', 'hub/secrets')).toBe('700');
  expect(box.record('own', 'backups')).toBe('0:0');
  expect(box.record('mode', 'backups')).toBe('700');
  expect(box.record('mode', 'hub/backup.env')).toBe('600');
  expect(box.record('own', 'hub/backup.env')).toBe('1001:1001');
  // Архив журнала базы без ключа --wal не готовится.
  expect(existsSync(join(box.root, 'hub/wal-archive'))).toBe(false);
  expect(first.stdout).toMatch(/^пропущено\s+.*--wal/m);

  const before = box.calls();
  const second = box.run('apply');
  expect(second.status).toBe(0);
  expect(second.stdout).not.toMatch(/^(сделано|нет)/m);
  const added = box.calls().slice(before.length);
  expect(added).not.toMatch(/^(useradd|usermod|apt-get|systemctl enable|systemctl daemon-reload|systemctl restart)/m);
  expect(box.run('check').status).toBe(0);
});

slow('apply --wal готовит каталог архива журнала базы и включает его таймеры', () => {
  const box = sandbox();
  const result = box.run('apply', '--wal');
  expect(result.status).toBe(0);
  // 999 это пользователь postgres в образе базы: сегменты пишет он.
  expect(box.record('own', 'hub/wal-archive')).toBe('999:999');
  expect(box.record('mode', 'hub/wal-archive')).toBe('700');
  expect(box.enabled().sort()).toEqual(['hub-audit-export.timer', 'hub-backup.timer', 'hub-base-backup.timer', 'hub-domain-certs.timer', 'hub-host-watch.timer', 'hub-wal-ship.timer']);
});

slow('без backup.env таймеры копий не включаются, сервер не считается готовым', () => {
  const box = sandbox({ backupEnv: false });
  const result = box.run('apply');
  expect(result.status).toBe(1);
  expect(result.stdout).toMatch(/^нет\s+.*backup\.env/m);
  expect(box.enabled().sort()).toEqual(['hub-domain-certs.timer', 'hub-host-watch.timer']);
});

slow('чужой daemon.json без ротации журналов не перезаписывается', () => {
  const custom = '{ "data-root": "/mnt/docker" }\n';
  const box = sandbox({ daemonJson: custom });
  const result = box.run('apply');
  expect(result.status).toBe(1);
  expect(result.stdout).toMatch(/^нет\s+.*daemon\.json/m);
  expect(box.read('sys/etc/docker/daemon.json')).toBe(custom);
});

slow('строки cron прежней установки названы: иначе копии пошли бы дважды', () => {
  const box = sandbox({ crontab: '30 2 * * * set -a; . /opt/smartup-hub/backup.env; set +a; /opt/smartup-hub/backup.sh >> /var/log/hub-backup.log 2>&1\n' });
  const result = box.run('apply');
  expect(result.status).toBe(1);
  expect(result.stdout).toMatch(/^нет\s+.*cron/m);
});

slow('файлы секретов не читаются и не печатаются, им только ставятся владелец и права 600', () => {
  const secret = 'BETTER_AUTH_SECRET=very-secret-value-0123456789\n';
  const box = sandbox({ env: secret });
  const result = box.run('apply');
  expect(result.status).toBe(0);
  expect(result.stdout + result.stderr).not.toContain('very-secret-value');
  expect(box.read('hub/.env')).toBe(secret);
  expect(box.record('mode', 'hub/.env')).toBe('600');
  // Владелец: пользователь выкладки, от его имени docker compose читает файл.
  expect(box.record('own', 'hub/.env')).toBe('1001:1001');
  // В самом сценарии нет чтения файлов .env портала.
  expect(readFileSync(SCRIPT, 'utf8')).not.toMatch(/(cat|source|\.) +"?\$HUB_DIR\/\.env/);
});

test('без прав root сценарий отказывается и ничего не делает', () => {
  const box = sandbox({ uid: '1000' });
  const result = box.run('apply');
  expect(result.status).toBe(2);
  expect(result.stderr).toMatch(/root/);
  expect(box.calls()).not.toMatch(/^(useradd|apt-get|systemctl)/m);
  expect(existsSync(join(box.root, 'hub/backup.sh'))).toBe(false);
});

test('неизвестный режим: подсказка и код 2', () => {
  const box = sandbox();
  const result = box.run('install');
  expect(result.status).toBe(2);
  expect(result.stderr).toMatch(/check/);
});
