import childProcess from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';

function fingerprint(root: string, patterns: string[]) {
  const digest = createHash('sha256');
  const files = globSync(patterns, { cwd: root }).map(file => file.replaceAll('\\', '/')).sort();
  if (!files.length) throw new Error('Нет исходников для снимка SRCH1');
  for (const file of files) {
    const data = readFileSync(join(root, file));
    digest.update(JSON.stringify([file, data.length])).update(data);
  }
  return digest.digest('hex');
}

function revisionAt(root: string) {
  const revision = existsSync(join(root, '.git'))
    ? childProcess.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
    : process.env.SRCH1_REVISION;
  if (!revision && !process.env.SRCH1_SERIES_FILE) return null;
  if (!revision || !/^[a-f0-9]{40}$/.test(revision) || (process.env.SRCH1_REVISION && process.env.SRCH1_REVISION !== revision)) {
    throw new Error('Для копии без .git передайте полный хеш HEAD в SRCH1_REVISION. В репозитории он должен совпадать с HEAD');
  }
  return revision;
}

// Первый запуск сохраняет снимок, остальные только читают его. Не заменяем предыдущую серию при несовпадении.
function bind(file: string, value: string) {
  try {
    writeFileSync(file, value, { flag: 'wx' });
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return readFileSync(file, 'utf8');
  }
}

/** Для общей приёмки задаём новый SRCH1_SERIES_FILE на все процессы.
 * Профиль Vitest не использует сборку Next.js. Её привязываем при первом браузерном запуске. */
export function startSrch1Run(kind: 'perf' | 'browser' | 'http', root = process.cwd()) {
  const revision = revisionAt(root);
  const sourceHash = fingerprint(root, [
    'src/**/*.{ts,tsx,js,css}', 'messages/*.json', 'drizzle/*.sql', 'next.config.ts',
    'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'scripts/db/*.mjs',
    'public/widget/v1/*.js', 'scripts/widget-build.mjs', 'scripts/next.mjs', 'scripts/build-cli.mjs',
    'scripts/start-standalone.mjs',
  ]);
  const generatorHash = fingerprint(root, [
    'tests/perf/*.ts', 'tests/fixtures/srch1*.ts', 'tests/integration/helpers/*.ts', 'tests/integration/setup/*.ts',
    'tests/integration/isolation/fixture.ts', 'scripts/load/srch1*.mjs', 'tests/e2e/srch1*.ts',
    'tests/e2e/helpers/*.ts', 'tests/e2e/global-setup.ts', 'tests/e2e/*.setup.ts', 'vitest.config.mts', 'playwright.config.ts',
    'tests/stubs/server-only.ts', 'tests/helpers/totp.ts', 'scripts/dev-up.mjs',
    'scripts/mock-oidc.mjs', 'scripts/mock-smartup-host.mjs', 'scripts/mock-telegram.mjs',
  ]);
  // Рецепт синтетики общий для серии. Снимок фактических UUID пар хранится отдельно в suggest-pairs.
  const datasetHash = fingerprint(root, [
    'tests/fixtures/srch1*.ts', 'tests/integration/isolation/fixture.ts', 'tests/integration/helpers/bulk.ts',
    'tests/perf/pilot-seed.ts', 'tests/perf/suggest-load.ts', 'src/modules/hdk/embeddings/stub.ts',
  ]);
  const build = createHash('sha256').update(sourceHash + generatorHash + datasetHash).digest('hex').slice(0, 16);
  const version = { revision, sourceHash, generatorHash, datasetHash, build, node: process.version };
  const file = process.env.SRCH1_SERIES_FILE;
  let series: string = randomUUID();
  if (file) {
    const stored = JSON.parse(bind(file, JSON.stringify({ series, version })));
    if (!/^[a-f0-9-]{36}$/.test(stored.series) || JSON.stringify(stored.version) !== JSON.stringify(version)) {
      throw new Error('Разные версии SRCH1 в одной серии. Начните новую серию с другим SRCH1_SERIES_FILE');
    }
    series = stored.series;
  }
  let buildId = null;
  if (kind !== 'perf') {
    buildId = readFileSync(join(root, '.next/BUILD_ID'), 'utf8').trim();
    if (!/^[\w.-]{1,128}$/.test(buildId) || (file && bind(file + '.BUILD_ID', buildId) !== buildId)) {
      throw new Error('Не совпадает BUILD_ID браузера и HTTP в серии SRCH1');
    }
  }
  return { ...version, series, kind, buildId, run: randomUUID(), at: new Date().toISOString() };
}

type Role = 'postgres' | 'typesense';
type Usage = { cpuPct: number; memoryPct: number; readBytes: number; writtenBytes: number };

// Один поток stats на весь профиль. До замера сверяем метку, порт хоста и порт сервиса.
// В журнал попадают только числа. Не пишем адреса, ID, stderr и строки исключений.
function watchContainers(roles: Role[], latest: Partial<Record<Role, Usage>>) {
  const list = childProcess.execFileSync('docker', [
    'ps', '--no-trunc', '--filter', 'label=hlpdsk.group=hlpdsk_tmp_grp', '--format', '{{.ID}} {{.Ports}}',
  ], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  const selected = new Map<string, Role>();
  for (const role of roles) {
    const pg = role === 'postgres';
    const url = URL.parse((pg ? process.env.DATABASE_URL_APP : process.env.TYPESENSE_TEST_URL) ?? '');
    if (!url?.port || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) continue;
    const binding = ':' + url.port + '->' + (pg ? '5432' : '8108') + '/tcp';
    const lines = list.split(/\r?\n/).filter(line => line.includes(binding));
    const id = lines[0]?.split(' ')[0];
    if (lines.length === 1 && id && /^[a-f0-9]{64}$/.test(id)) selected.set(id, role);
  }
  if (!selected.size) return;
  const child = childProcess.spawn('docker', [
    'stats', '--no-trunc', '--format', '{{.ID}} {{.CPUPerc}} {{.MemPerc}} {{.BlockIO}}', ...selected.keys(),
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  const ignore = () => { /* Пропуски считаем по отсутствию новых данных за интервал. */ };
  child.on('error', ignore);
  lines.on('error', ignore);
  const bytes = (value: string, prefix: string) => Math.round(Number(value) * 1000 ** ' kMGTPE'.indexOf(prefix));
  lines.on('line', line => {
    const match = /^([a-f0-9]{64}) ([\d.]+)% ([\d.]+)% ([\d.]+)([kMGTPE]?)B \/ ([\d.]+)([kMGTPE]?)B$/
      .exec(stripVTControlCharacters(line).trim());
    if (!match) return;
    const [, id = '', cpu, memory, read = '', r = '', written = '', w = ''] = match;
    const role = selected.get(id);
    const usage = { cpuPct: Number(cpu), memoryPct: Number(memory), readBytes: bytes(read, r), writtenBytes: bytes(written, w) };
    if (role && Object.values(usage).every(Number.isFinite)) latest[role] = usage;
  });
  return () => {
    lines.close();
    child.kill();
  };
}

function hostCpu() {
  let total = 0, idle = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { total, idle };
}

/** Нагрузка всего хоста, процесс генератора и контейнеры могут пересекаться.
 * Отсутствие наблюдений помечаем отдельно от результатов проверки порогов. */
export function observeResources(withIndex: boolean) {
  const roles: Role[] = withIndex ? ['postgres', 'typesense'] : ['postgres'];
  const latest: Partial<Record<Role, Usage>> = {};
  let stop: (() => void) | undefined;
  try {
    stop = watchContainers(roles, latest);
  } catch { /* Docker CLI недоступен. Продолжаем измерять хост и генератор. */ }
  const intervalMs = 5000;
  const started = new Date().toISOString();
  const start = performance.now();
  let host = hostCpu(), cpu = process.cpuUsage();
  const missed = { host: 0, postgres: 0, typesense: 0 };
  const sample = (boundary: number, elapsedMs: number) => {
    const now = hostCpu(), next = process.cpuUsage();
    const total = now.total - host.total;
    const hostCpuPct = total > 0 ? 100 * (1 - (now.idle - host.idle) / total) : null;
    const generatorCpuMs = (next.user + next.system - cpu.user - cpu.system) / 1000;
    cpu = next;
    host = now;
    const row = { boundary, elapsedMs, hostCpuPct, hostFreeMiB: Math.round(os.freemem() / 2 ** 20),
      generatorCpuMs, rssMiB: Math.round(process.memoryUsage.rss() / 2 ** 20), ...latest };
    for (const role of roles) {
      if (!latest[role]) missed[role]++;
      delete latest[role];
    }
    return row;
  };
  const samples: ReturnType<typeof sample>[] = [];
  // Отсчёт от старта, а не от предыдущей доставки таймера. После длинной паузы
  // снимаем только текущее состояние. Пропущенные границы не заполняем задним числом.
  let nextBoundary = 1;
  let timer: NodeJS.Timeout;
  function schedule() {
    const delay = nextBoundary * intervalMs - (performance.now() - start);
    timer = setTimeout(() => {
      const elapsedMs = Math.floor(performance.now() - start);
      const boundary = Math.floor(elapsedMs / intervalMs);
      if (boundary >= nextBoundary) {
        samples.push(sample(boundary, elapsedMs));
        nextBoundary = boundary + 1;
      }
      schedule();
    }, Math.max(1, Math.ceil(delay)));
    timer.unref();
  }
  schedule();
  return () => {
    const durationMs = Math.floor(performance.now() - start);
    clearTimeout(timer);
    stop?.();
    missed.host = Math.max(0, Math.floor(durationMs / intervalMs) - samples.length);
    // Для сравнения допускаем наблюдение только в первую секунду после границы.
    const comparable = samples.length > 0 && samples.every(row =>
      row.hostCpuPct !== null && row.elapsedMs - row.boundary * intervalMs < 1000)
      && Object.values(missed).every(count => !count);
    return { started, absolute: true, intervalMs, durationMs, samples, missed, comparable };
  };
}

/** В итог идут только признаки завершённых замеров. Значения mode получены по ответам,
 * а не из настроек генератора. Отрицательный результат тоже остаётся в списке. */
export function completedCheck(data: object) {
  type Reading = { mode?: string };
  const { name, code, repeat, pass, single, parallel, warm, mode, offeredRps, count, locale, sqlOnly, tsOnly } =
    data as Reading & {
      name?: string; code?: string; repeat?: number; pass?: boolean; single?: Reading; parallel?: Reading;
      warm?: Reading; offeredRps?: number; count?: number; locale?: string; sqlOnly?: number; tsOnly?: number;
    };
  const key = { name, code, repeat, pass };
  if (single && parallel) return { ...key, modes: [single.mode, parallel.mode] };
  if (warm) return { ...key, warmup: true, modes: [warm.mode] };
  if (offeredRps) return { ...key, offeredRps, modes: [mode] };
  if (locale === 'all' && count && sqlOnly != null && tsOnly != null) return { ...key, pairs: count, sqlOnly, tsOnly };
}
