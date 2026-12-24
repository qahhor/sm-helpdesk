import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, onTestFinished, test } from 'vitest';
import { PgBoss } from 'pg-boss';
import { bossOptions, createPgBossQueue, JOB_NAMES } from '@/modules/hdc/api';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { completeUpload, createTicket, presignUpload, SWEEP_BATCH, sweepAttachments } from '@/modules/hdt/api';
import { SCHEDULES, startWorker } from '@/worker/main';
import { installPgBoss, QUEUES } from '../../scripts/db/pgboss.mjs';
import { clientCtx } from './helpers/auth';
import { appUrl, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Фоновый процесс на pg-boss (раздел 11.10, решение 0028; план M2, задача 7).

let storage: MemoryStorage;
beforeEach(async () => {
  // Таблицы pg-boss не предметные: общая очистка их не трогает, задачи прошлых тестов убираются здесь.
  await pools.owner.query('delete from pgboss.job');
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(24).fill(1)]);
const statusOf = (id: string) => pools.root.query(`select scan_status from hdt_attachments where attachment_id = $1`, [id]).then((r) => r.rows[0]?.scan_status as string | undefined);

/** Сдвигает время создания вложения в прошлое: служебные колонки защищены триггером, поэтому без триггеров. */
async function age(id: string, interval: string): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update hdt_attachments set created_on = now() - $2::interval where attachment_id = $1`, [id, interval]);
    await client.query('commit');
  } finally {
    client.release();
  }
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('не дождались');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test('migrate ставит схему pgboss от hub_owner, hub_app ставит и берёт задачи, но не создаёт схемы', async () => {
  expect((await pools.root.query(`select nspowner::regrole::text as owner from pg_namespace where nspname = 'pgboss'`)).rows).toEqual([{ owner: 'hub_owner' }]);
  expect((await pools.root.query(`select distinct tableowner from pg_tables where schemaname = 'pgboss'`)).rows).toEqual([{ tableowner: 'hub_owner' }]);
  await expect(pools.app.query('create schema intruder')).rejects.toThrow(/permission denied/);
  await expect(pools.app.query('create table pgboss.intruder (id int)')).rejects.toThrow(/permission denied/);
  // Очереди создал скрипт миграций, их состав совпадает с перечнем портала.
  expect(Object.keys(QUEUES).sort()).toEqual([...JOB_NAMES].sort());
  const boss = new PgBoss(bossOptions(appUrl, 'sender'));
  boss.on('error', () => {});
  await boss.start();
  try {
    expect((await boss.getQueues()).map((q) => q.name).sort()).toEqual([...JOB_NAMES].sort());
    expect(await boss.getQueue('attachment.scan')).toMatchObject({ policy: 'exclusive', retryLimit: 5 });
    const queue = createPgBossQueue(boss);
    const attachmentId = '0192d2a4-0000-7000-8000-000000000001';
    // Вторая задача для того же файла, пока первая не выполнена, не ставится.
    await queue.send('attachment.scan', { attachmentId });
    await queue.send('attachment.scan', { attachmentId });
    const jobs = await boss.fetch('attachment.scan', { batchSize: 10 });
    expect(jobs.map((job) => job.data)).toEqual([{ attachmentId }]);
    await boss.complete('attachment.scan', jobs.map((job) => job.id));
  } finally {
    await boss.stop({ graceful: false });
  }
});

test('kb.index: задача, поставленная, пока задача того же решения выполняется, не теряется (0057, I2c)', async () => {
  const boss = new PgBoss(bossOptions(appUrl, 'sender'));
  boss.on('error', () => {});
  await boss.start();
  try {
    expect(await boss.getQueue('kb.index')).toMatchObject({ policy: 'stately' });
    const queue = createPgBossQueue(boss);
    const articleId = '0192d2a4-0000-7000-8000-0000000000a1';
    await queue.send('kb.index', { articleId });
    const [active] = await boss.fetch('kb.index');
    expect(active?.data).toEqual({ articleId });
    // Публикация, пока первая задача в работе: вторая встаёт в очередь; третья к ждущей не добавляется.
    await queue.send('kb.index', { articleId });
    await queue.send('kb.index', { articleId });
    await boss.complete('kb.index', active!.id);
    const next = await boss.fetch('kb.index', { batchSize: 10 });
    expect(next.map((job) => job.data)).toEqual([{ articleId }]);
    await boss.complete('kb.index', next.map((job) => job.id));
  } finally {
    await boss.stop({ graceful: false });
  }
});

test.each(['tickets.minute', 'outbox.dispatch', 'automation.process', 'webhooks.dispatch'] as const)(
  '%s: одна выполняемая и одна ждущая задача, второй фоновый процесс не берёт ту же минуту (план AU2, И4-4; аудит, P9)',
  async (name) => {
    const boss = new PgBoss(bossOptions(appUrl, 'sender'));
    boss.on('error', () => {});
    await boss.start();
    try {
      expect(await boss.getQueue(name)).toMatchObject({ policy: 'stately' });
      const queue = createPgBossQueue(boss);
      await queue.send(name, {});
      const [active] = await boss.fetch(name);
      expect(active).toBeDefined();
      // Пока запуск идёт, следующие встают одной ждущей задачей, и второй процесс её не берёт.
      await queue.send(name, {});
      await queue.send(name, {});
      expect(await boss.fetch(name, { batchSize: 10 })).toEqual([]);
      await boss.complete(name, active!.id);
      const next = await boss.fetch(name, { batchSize: 10 });
      expect(next).toHaveLength(1);
      await boss.complete(name, next.map((job) => job.id));
    } finally {
      await boss.stop({ graceful: false });
    }
  },
);

test('kb.links: проверка по кнопке одна ждущая на версию, разные версии не мешают друг другу (разбор hdk, MR2, пункт В)', async () => {
  const boss = new PgBoss(bossOptions(appUrl, 'sender'));
  boss.on('error', () => {});
  await boss.start();
  try {
    expect(await boss.getQueue('kb.links')).toMatchObject({ policy: 'short' });
    const queue = createPgBossQueue(boss);
    const first = '0192d2a4-0000-7000-8000-0000000000b1';
    const second = '0192d2a4-0000-7000-8000-0000000000b2';
    await queue.send('kb.links', { versionId: first });
    await queue.send('kb.links', { versionId: second });
    await queue.send('kb.links', { versionId: first });
    const jobs = await boss.fetch('kb.links', { batchSize: 10 });
    expect(jobs.map((job) => (job.data as { versionId: string }).versionId).sort()).toEqual([first, second]);
    await boss.complete('kb.links', jobs.map((job) => job.id));
  } finally {
    await boss.stop({ graceful: false });
  }
});

test('миграции пересоздают очередь, у которой сменилась политика (kb.index: exclusive -> stately)', async () => {
  const ownerUrl = process.env.DATABASE_URL_OWNER!;
  const owner = new PgBoss({ connectionString: ownerUrl, schema: 'pgboss', migrate: false, supervise: false, schedule: false, registerInstance: false, max: 1 });
  owner.on('error', () => {});
  await owner.start();
  try {
    await owner.deleteQueue('kb.index');
    await owner.createQueue('kb.index', { policy: 'exclusive' });
  } finally {
    await owner.stop({ graceful: false });
  }
  await installPgBoss(ownerUrl);
  const check = new PgBoss(bossOptions(appUrl, 'sender'));
  check.on('error', () => {});
  await check.start();
  try {
    expect(await check.getQueue('kb.index')).toMatchObject({ policy: 'stately', retryLimit: 5 });
  } finally {
    await check.stop({ graceful: false });
  }
});

test('задача проверки доходит до scanAttachment и не содержит ничего, кроме идентификатора', async () => {
  const f = await seedTwoOrgs();
  const worker = await startWorker({ connectionString: appUrl, pollingIntervalSeconds: 0.5, schedules: false });
  try {
    const ctx = await clientCtx(f.aUser);
    const { attachmentId } = await presignUpload(ctx, { fileName: 'Секретный отчёт клиента.png', size: PNG.byteLength, mime: 'image/png' });
    storage.seed(`quarantine/${attachmentId}`, PNG);
    expect(await completeUpload(ctx, attachmentId)).toEqual({ status: 'pending' });
    await waitFor(async () => (await statusOf(attachmentId)) === 'clean');
    const stored = await pools.root.query(`select data from pgboss.job where name = 'attachment.scan'`);
    expect(stored.rows).toEqual([{ data: { attachmentId } }]);
  } finally {
    await worker.stop();
  }
});

test('отправка очереди писем раз в минуту в расписании и очередь outbox.dispatch создана (веха M4, задача 3)', () => {
  expect(SCHEDULES).toContainEqual({ name: 'outbox.dispatch', cron: '* * * * *', tz: 'UTC' });
  expect(JOB_NAMES).toContain('outbox.dispatch');
  expect(QUEUES).toHaveProperty('outbox.dispatch');
});

test('задача обращений раз в минуту в расписании и выполняется фоновым процессом (план M3, задача 13)', async () => {
  expect(SCHEDULES).toContainEqual({ name: 'tickets.minute', cron: '* * * * *', tz: 'UTC' });
  const f = await seedTwoOrgs();
  await pools.root.query(`insert into hdt_ticket_presence (ticket_id, user_id, mode, expires_on) values ($1, $2, 'viewing', now() - interval '1 minute')`, [
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  const worker = await startWorker({ connectionString: appUrl, pollingIntervalSeconds: 0.5, schedules: false });
  try {
    const boss = new PgBoss(bossOptions(appUrl, 'sender'));
    boss.on('error', () => {});
    await boss.start();
    try {
      await createPgBossQueue(boss).send('tickets.minute', {});
    } finally {
      await boss.stop({ graceful: false });
    }
    await waitFor(async () => (await pools.root.query(`select count(*)::int as n from hdt_ticket_presence`)).rows[0].n === 0);
  } finally {
    await worker.stop();
  }
});

test('CC1. Обработчик contact.process удаляет просроченные части при отключённом обзвоне', async () => {
  expect(SCHEDULES).toContainEqual({ name: 'contact.process', cron: '* * * * *', tz: 'UTC' });
  const f = await seedTwoOrgs();
  await pools.root.query(
    `insert into hdt_contact_jobs (job_id, owner_id, part, kind, status, total, amount, digest, payload, expires_on)
     values (uuidv7(), $1, 0, 'import', 'queued', 1, 1, 'test', '{}', now()-interval '1 minute')`,
    [f.adminStaff.userId],
  );
  const worker = await startWorker({ connectionString: appUrl, pollingIntervalSeconds: 0.5, schedules: false });
  try {
    const boss = new PgBoss(bossOptions(appUrl, 'sender'));
    boss.on('error', () => {});
    await boss.start();
    try {
      await createPgBossQueue(boss).send('contact.process', {});
      await waitFor(async () => (await pools.root.query('select 1 from hdt_contact_jobs where owner_id=$1', [f.adminStaff.userId])).rowCount === 0);
    } finally {
      await boss.stop({ graceful: false });
    }
  } finally {
    await worker.stop();
  }
});

test('очереди ещё нет (процесс стартовал раньше миграций): процесс ждёт её, а не падает', async () => {
  const owner = new PgBoss({ connectionString: process.env.DATABASE_URL_OWNER, schema: 'pgboss', supervise: false, schedule: false, migrate: false });
  owner.on('error', () => {});
  await owner.start();
  try {
    await owner.deleteQueue('tickets.minute');
    const starting = startWorker({ connectionString: appUrl, pollingIntervalSeconds: 0.5, startAttempts: 5 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await owner.createQueue('tickets.minute', QUEUES['tickets.minute']);
    const worker = await starting;
    await worker.stop();
  } finally {
    if (!(await owner.getQueue('tickets.minute'))) await owner.createQueue('tickets.minute', QUEUES['tickets.minute']);
    await owner.stop({ graceful: false });
  }
});

test('файл pending старше двух минут без задачи снова ставится на проверку (на что смотреть, 2)', async () => {
  const f = await seedTwoOrgs();
  const jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  const ctx = await clientCtx(f.aUser);
  const presign = async (withObject: boolean) => {
    const { attachmentId } = await presignUpload(ctx, { fileName: 'shot.png', size: PNG.byteLength, mime: 'image/png' });
    if (withObject) storage.seed(`quarantine/${attachmentId}`, PNG);
    return attachmentId;
  };
  const stale = await presign(true);
  await age(stale, '3 minutes');
  const fresh = await presign(true);
  await age(fresh, '1 minute');
  // Файла ещё нет: браузер, возможно, продолжает загрузку. Через час ссылка точно не загрузит ничего.
  const uploading = await presign(false);
  await age(uploading, '3 minutes');
  const abandoned = await presign(false);
  await age(abandoned, '2 hours');
  const result = await sweepAttachments({ type: 'system', job: 'attachment.sweep' });
  expect(result.requeued).toBe(2);
  expect(jobs.sent.map((job) => job.data.attachmentId).sort()).toEqual([stale, abandoned].sort());
  expect(jobs.sent.every((job) => job.name === 'attachment.scan' && Object.keys(job.data).length === 1)).toBe(true);
});

test('проверка, которая не проходит больше суток, заканчивается: rejected с отметкой scan_failed, файл удалён', async () => {
  const f = await seedTwoOrgs();
  const jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  const ctx = await clientCtx(f.aUser);
  const { attachmentId } = await presignUpload(ctx, { fileName: 'archive.zip', size: PNG.byteLength, mime: 'application/zip' });
  storage.seed(`quarantine/${attachmentId}`, PNG);
  // Файл уже прикреплён к обращению: обход загрузок его не удалит, а проверка всё время срывается.
  await createTicket(ctx, { description: 'С архивом', type: 'bug', impact: 'minor', locale: 'ru', attachmentIds: [attachmentId] });
  // Создание обращения будит отправку письма с номером (веха M4): здесь важны только задачи проверки файла.
  jobs.sent.length = 0;
  await age(attachmentId, '25 hours');
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.join(' '));
  try {
    const result = await sweepAttachments({ type: 'system', job: 'attachment.sweep' });
    expect(result.failed).toBe(1);
  } finally {
    console.error = original;
  }
  const [row] = (await pools.root.query(`select scan_status, scan_signature from hdt_attachments where attachment_id = $1`, [attachmentId])).rows;
  expect(row).toEqual({ scan_status: 'rejected', scan_signature: 'scan_failed' });
  expect(storage.has(`quarantine/${attachmentId}`)).toBe(false);
  expect(jobs.sent).toEqual([]);
  // В журнале процесса идентификатор, без имени файла: по нему оператор находит зависшую проверку.
  expect(errors.join('\n')).toContain(attachmentId);
  expect(errors.join('\n')).not.toContain('archive.zip');
});

test('зависших проверок много: обход берёт их пачками, а не все одной транзакцией (вторая проверка M2)', async () => {
  const f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  // Антивирус лежал несколько дней: зависших файлов больше, чем берёт один проход.
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into hdt_attachments (attachment_id, org_id, ticket_id, uploader_id, storage_key, file_name, mime, size, created_on)
       select id, $1, $2, $3, 'quarantine/' || id, 'a.png', 'image/png', 10, now() - interval '25 hours'
         from (select uuidv7() as id from generate_series(1, $4::int)) as generated`,
      [f.orgA.orgId, f.tickets.aOrg.ticketId, f.aUser.userId, SWEEP_BATCH + 1],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  const original = console.error;
  console.error = () => {};
  try {
    expect((await sweepAttachments({ type: 'system', job: 'attachment.sweep' })).failed).toBe(SWEEP_BATCH);
    expect((await sweepAttachments({ type: 'system', job: 'attachment.sweep' })).failed).toBe(1);
  } finally {
    console.error = original;
  }
  const left = await pools.root.query(
    `select count(*)::int as n from hdt_attachments where scan_status = 'pending' and ticket_id = $1 and created_on < now() - interval '1 day'`,
    [f.tickets.aOrg.ticketId],
  );
  expect(left.rows[0].n).toBe(0);
});

test('неприкреплённая загрузка старше суток удаляется вместе с объектом в хранилище', async () => {
  const f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  const ctx = await clientCtx(f.aUser);
  const upload = async () => {
    const { attachmentId } = await presignUpload(ctx, { fileName: 'shot.png', size: PNG.byteLength, mime: 'image/png' });
    storage.seed(`quarantine/${attachmentId}`, PNG);
    return attachmentId;
  };
  const old = await upload();
  const recent = await upload();
  const attached = await upload();
  await createTicket(ctx, { description: 'С файлом', type: 'bug', impact: 'minor', locale: 'ru', attachmentIds: [attached] });
  // Проверенный неприкреплённый файл лежит уже в папке организации.
  const cleanOld = await upload();
  await storage.move(`quarantine/${cleanOld}`, `files/${f.orgA.orgId}/${cleanOld}`, { contentType: 'image/png' });
  await pools.root.query(`update hdt_attachments set scan_status = 'clean', storage_key = $2 where attachment_id = $1`, [cleanOld, `files/${f.orgA.orgId}/${cleanOld}`]);
  for (const id of [old, attached, cleanOld]) await age(id, '25 hours');
  await age(recent, '23 hours');
  const result = await sweepAttachments({ type: 'system', job: 'attachment.sweep' });
  expect(result.removed).toBe(2);
  expect(await statusOf(old)).toBeUndefined();
  expect(await statusOf(cleanOld)).toBeUndefined();
  expect(storage.has(`quarantine/${old}`)).toBe(false);
  expect(storage.has(`files/${f.orgA.orgId}/${cleanOld}`)).toBe(false);
  expect(await statusOf(recent)).toBe('pending');
  // Прикреплённый файл не удаляется, но его проверка не прошла за сутки: он не принят.
  expect(await statusOf(attached)).toBe('rejected');
  expect(storage.has(`quarantine/${recent}`)).toBe(true);
});

// На Windows SIGTERM завершает процесс без кода выхода: проверка остановки идёт только на CI (план AU2, И3-3).
test.skipIf(process.platform === 'win32')('собранный worker.mjs запускается без каталога node_modules и останавливается по SIGTERM', async () => {
  execFileSync(process.execPath, ['scripts/build-cli.mjs'], { stdio: 'pipe' });
  const dir = mkdtempSync(join(tmpdir(), 'hub-worker-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  cpSync('dist/worker.mjs', join(dir, 'worker.mjs'));
  // Без окружения процесс не стартует и называет причину.
  const refused = spawnSync(process.execPath, ['worker.mjs'], { cwd: dir, env: { PATH: process.env.PATH ?? '' } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
  expect(refused.status).toBe(1);
  expect(refused.stderr).toMatch(/Фоновый процесс не запущен: Неверные переменные окружения/);
  const child = spawn(process.execPath, ['worker.mjs'], { cwd: dir, env: { ...process.env, FILE_STORAGE_DIR: join(dir, 'storage') } });
  let output = '';
  child.stdout.on('data', (piece) => (output += String(piece)));
  child.stderr.on('data', (piece) => (output += String(piece)));
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null && child.kill('SIGKILL')) await exited;
  });
  await waitFor(async () => output.includes('Фоновый процесс запущен'), 30_000);
  // Расписания записаны в pg-boss.
  expect((await pools.root.query(`select name, cron, timezone from pgboss.schedule order by name`)).rows).toEqual([
    // AI первой линии (веха M5b): пределы расходов раз в 10 минут, сторожевая проверка помощника раз в минуту.
    // Всплеск сигнатуры для AI-сотрудника (веха M8b, задача 8): раз в 5 минут.
    // Ночная очистка журнала вызовов, событий и токенов запуска; отправка событий раз в минуту (задача 9).
    { name: 'agent.cleanup', cron: '40 3 * * *', timezone: 'Asia/Tashkent' },
    { name: 'agent.events_dispatch', cron: '* * * * *', timezone: 'UTC' },
    { name: 'agent.spikes', cron: '*/5 * * * *', timezone: 'UTC' },
    { name: 'ai.budget', cron: '*/10 * * * *', timezone: 'UTC' },
    // Кандидаты в решения (веха M5c, задача 9): досчёт векторов ночью, обход раз в 15 минут.
    { name: 'ai.candidates_embed', cron: '20 4 * * *', timezone: 'Asia/Tashkent' },
    { name: 'ai.candidates_sweep', cron: '*/15 * * * *', timezone: 'UTC' },
    // Ночная доля принятых предложений разбора (план M5b, задача 7).
    { name: 'ai.triage_review', cron: '45 3 * * *', timezone: 'Asia/Tashkent' },
    { name: 'ai.watchdog', cron: '* * * * *', timezone: 'UTC' },
    { name: 'attachment.sweep', cron: '* * * * *', timezone: 'UTC' },
    { name: 'automation.process', cron: '* * * * *', timezone: 'UTC' },
    // Лицензия из биллинга Smartup (план INT1-2, решение 0433): 04:30 по Ташкенту.
    { name: 'billing.sync', cron: '30 4 * * *', timezone: 'Asia/Tashkent' },
    { name: 'care.due', cron: '*/5 * * * *', timezone: 'Asia/Tashkent' },
    { name: 'care.evaluate', cron: '50 * * * *', timezone: 'Asia/Tashkent' },
    // Ежедневная проверка бота Telegram (веха CA, CH-55; решение 0312): 09:05 по Ташкенту.
    { name: 'channel.telegram_check', cron: '5 9 * * *', timezone: 'Asia/Tashkent' },
    // Признаки клиентов, которым нужно внимание (план ST1, Б3): 08:40 по Ташкенту, до начала смены Customer Care.
    { name: 'clients.attention', cron: '40 8 * * *', timezone: 'Asia/Tashkent' },
    { name: 'contact.process', cron: '* * * * *', timezone: 'UTC' },
    { name: 'devtasks.sync', cron: '*/15 * * * *', timezone: 'UTC' },
    // HRM Verifix (план INT1-6, решение 0436): дни в 05:10, KPI 1-го числа в 06:00 по Ташкенту.
    { name: 'hrm.kpi_export', cron: '0 6 1 * *', timezone: 'Asia/Tashkent' },
    { name: 'hrm.sync', cron: '10 5 * * *', timezone: 'Asia/Tashkent' },
    // Сводка модерации идей роли product (план M7, задача 8).
    // Отбор месяца 1-го числа в 09:00 по Ташкенту (план M7, задача 9).
    { name: 'ideas.cycle', cron: '0 9 1 * *', timezone: 'Asia/Tashkent' },
    { name: 'ideas.moderation_digest', cron: '30 9 * * *', timezone: 'Asia/Tashkent' },
    // Публикация и архив по дате, актуальность статей (веха K2, задачи 4 и 5).
    { name: 'kb.ai_pending', cron: '*/10 * * * *', timezone: 'UTC' },
    { name: 'kb.archive_due', cron: '* * * * *', timezone: 'UTC' },
    // Сброс кеша Cloudflare для открытой справки (веха K3, задача Г1): очередь раз в минуту.
    { name: 'kb.cdn_purge', cron: '* * * * *', timezone: 'UTC' },
    { name: 'kb.export', cron: '* * * * *', timezone: 'UTC' },
    // Оценки статей (веха K3, задача В1): учёт оценок и порог "требует проверки" раз в минуту.
    { name: 'kb.feedback_apply', cron: '* * * * *', timezone: 'UTC' },
    { name: 'kb.freshness', cron: '12 7 * * *', timezone: 'Asia/Tashkent' },
    { name: 'kb.gaps', cron: '50 4 * * *', timezone: 'Asia/Tashkent' },
    // Ночной обход ссылок опубликованных статей (веха K5, задача 12).
    { name: 'kb.links', cron: '25 2 * * *', timezone: 'Asia/Tashkent' },
    { name: 'kb.metrics_daily', cron: '20 0 * * *', timezone: 'UTC' },
    { name: 'kb.publish_due', cron: '* * * * *', timezone: 'UTC' },
    { name: 'kb.reconcile', cron: '30 3 * * *', timezone: 'Asia/Tashkent' },
    { name: 'maintenance.cleanup', cron: '0 3 * * *', timezone: 'Asia/Tashkent' },
    // Сводка действий администратора (план HDC2, 0.2; решение 0656).
    { name: 'ops.admin_digest', cron: '10 9 * * 1', timezone: 'Asia/Tashkent' },
    // Отметка фонового процесса для /api/ready/worker (план подготовки M9, задача 3).
    { name: 'ops.heartbeat', cron: '* * * * *', timezone: 'UTC' },
    { name: 'ops.watch', cron: '*/5 * * * *', timezone: 'UTC' },
    { name: 'outbox.dispatch', cron: '* * * * *', timezone: 'UTC' },
    // Сроки хранения данных клиентов (волна 7, T2): после ночной очистки; выключена настройкой.
    { name: 'retention.client_data', cron: '15 3 * * *', timezone: 'Asia/Tashkent' },
    // Индекс поиска (план W6): сверка в 04:10 по Ташкенту, разбор очереди раз в минуту.
    { name: 'search.reconcile', cron: '10 4 * * *', timezone: 'Asia/Tashkent' },
    { name: 'search.sync', cron: '* * * * *', timezone: 'UTC' },
    { name: 'tickets.minute', cron: '* * * * *', timezone: 'UTC' },
    { name: 'webhooks.dispatch', cron: '* * * * *', timezone: 'UTC' },
  ]);
  expect(child.kill('SIGTERM')).toBe(true);
  expect(await exited).toBe(0);
  expect(output).not.toMatch(/permission denied|Фоновый процесс: /);
}, 120_000);

test('M7 (решение 0244): неверное KB_LINK_CHECK останавливает запуск фонового процесса и называет переменную', async () => {
  const before = process.env.KB_LINK_CHECK;
  process.env.KB_LINK_CHECK = 'External';
  try {
    const outcome = await startWorker({ connectionString: appUrl, pollingIntervalSeconds: 0.5, schedules: false }).then(
      async (worker) => {
        await worker.stop();
        return 'запущен';
      },
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(outcome).toMatch(/KB_LINK_CHECK/);
  } finally {
    if (before === undefined) delete process.env.KB_LINK_CHECK;
    else process.env.KB_LINK_CHECK = before;
  }
});
