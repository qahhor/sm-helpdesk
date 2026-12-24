import { afterEach, beforeEach, expect, test } from 'vitest';
import { afterCommit, withActor } from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import { writeAudit } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/jobs';
import { readOncall, saveOncall } from '@/modules/hdn/api/mail-settings';
import { setOncallBotFactoryForTests } from '@/modules/hdn/api/oncall';
import { createMemoryEmailProvider, type MemoryEmailProvider } from '@/modules/hdn/testing';
import { changeStaffRole } from '@/modules/hdu/api/staff-manage';
import { runAdminActionJob, runAdminDigest } from '@/worker/admin-alerts';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Сигналы о действиях администратора (план HDC2, 0.2; решение 0656): ставятся после фиксации транзакции с записью журнала,
// уходят отдельному списку получателей и в чат дежурных. Данных клиентов и секретов в них нет.

const SYSTEM = { type: 'system', job: 'ops.admin_action' } as const;
let queue: MemoryJobQueue;
let mail: MemoryEmailProvider;
let chats: { chatId: string; text: string }[];
beforeEach(() => {
  queue = new MemoryJobQueue();
  setJobQueueForTests(queue);
  mail = createMemoryEmailProvider();
  chats = [];
  setOncallBotFactoryForTests(() => ({ send: async (chatId, text) => void chats.push({ chatId, text }) }));
});
afterEach(() => {
  setJobQueueForTests(null);
  setOncallBotFactoryForTests(null);
});

const alerts = () => queue.sent.filter((job) => job.name === 'ops.admin_action').map((job) => job.data);
const setting = (code: string, value: unknown) =>
  pools.root.query(`insert into hdc_settings (code, value) values ($1, $2::jsonb) on conflict (code) do update set value = excluded.value`, [code, JSON.stringify(value)]);
const run = (data: unknown, id = 'job-1') => runAdminActionJob(SYSTEM, { id, data }, { provider: mail });

test('afterCommit выполняется после фиксации и не выполняется при откате', async () => {
  const seen: string[] = [];
  const admin = await staffWithRole('admin');
  await withActor(admin.actor, async () => {
    afterCommit((actor) => void seen.push(actor.type));
    expect(seen).toEqual([]);
  });
  expect(seen).toEqual(['staff']);
  await expect(
    withActor(admin.actor, async () => {
      afterCommit(() => void seen.push('откат'));
      throw new Error('отмена');
    }),
  ).rejects.toThrow('отмена');
  expect(seen).toEqual(['staff']);
});

test('выдача роли администратора ставит сигнал с автором, адресом и значениями; обычная смена роли нет', async () => {
  const admin = await staffWithRole('admin');
  const target = await staffWithRole('care');
  const ctx = { ...staffCtx(admin), actor: { ...admin.actor, ip: '203.0.113.40' } };
  await changeStaffRole(ctx, { userId: target.userId, role: 'product', isLead: false });
  expect(alerts()).toEqual([]);
  await changeStaffRole(ctx, { userId: target.userId, role: 'admin', isLead: false });
  expect(alerts()).toEqual([
    expect.objectContaining({ action: 'staff.role_changed', objectType: 'staff', objectId: target.userId, actorId: admin.userId, ip: '203.0.113.40', from: 'product', to: 'admin' }),
  ]);
});

test('откат действия не оставляет ни записи журнала, ни сигнала', async () => {
  const admin = await staffWithRole('admin');
  await expect(
    withActor(admin.actor, async (tx) => {
      await writeAudit(tx, { action: 'audit.exported', objectType: 'audit_log', diff: { rows: 1 } });
      throw new Error('отмена');
    }),
  ).rejects.toThrow('отмена');
  expect(alerts()).toEqual([]);
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'audit.exported'`)).rowCount).toBe(0);
});

test('сбой очереди не ломает само действие', async () => {
  const admin = await staffWithRole('admin');
  const lines: string[] = [];
  setLogSinkForTests((_level, line) => void lines.push(line));
  setJobQueueForTests({ send: async () => Promise.reject(new Error('нет очереди')) });
  try {
    await withActor(admin.actor, (tx) => writeAudit(tx, { action: 'audit.exported', objectType: 'audit_log', diff: { rows: 1 } }));
  } finally {
    setLogSinkForTests(null);
  }
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'audit.exported'`)).rowCount).toBe(1);
  expect(lines.join('\n')).toContain('job.enqueue_failed');
});

test('сигнал уходит получателям из списка и в чат: действие, имя автора, объект, роли словами', async () => {
  await setting('notify.admin_watch_emails', ['owner@smartup24.com']);
  await setting('notify.oncall_emails', ['duty@smartup24.com']);
  await setting('notify.oncall_chat_id', '-100500');
  await setting('notify.oncall_bot', 'own');
  const admin = await staffWithRole('admin');
  await (await import('@/modules/hdn/api/oncall')).saveOncallBotToken(admin.actor, '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw');
  const target = await staffWithRole('care');
  await pools.root.query(`update auth."user" set name = 'Камила Тест' where id = $1`, [target.userId]);
  await run({ action: 'staff.role_changed', objectType: 'staff', objectId: target.userId, name: null, actorId: admin.userId, job: null, ip: '203.0.113.40', at: '2026-12-25T06:30:00.000Z', from: 'care', to: 'admin', previousEmails: null, previousChat: null });
  expect(mail.sent.map((item) => item.message.to)).toEqual(['owner@smartup24.com']);
  expect(chats.map((item) => item.chatId)).toEqual(['-100500']);
  for (const text of [chats[0]!.text, mail.sent[0]!.message.text]) {
    expect(text).toContain('Роль сотрудника изменена');
    expect(text).toContain('Камила Тест');
    expect(text).toContain('Администратор портала');
    expect(text).toContain('203.0.113.40');
    expect(text).toContain('11:30');
    expect(text).toContain('/ru/agent/settings/audit');
  }
});

test('список получателей пуст: сигнал идёт на адреса дежурных', async () => {
  await setting('notify.oncall_emails', ['duty@smartup24.com']);
  await run({ action: 'audit.exported', objectType: 'audit_log', objectId: null, name: null, actorId: null, job: 'cli', ip: null, at: '2026-12-25T06:30:00.000Z', from: null, to: null, previousEmails: null, previousChat: null });
  expect(mail.sent.map((item) => item.message.to)).toEqual(['duty@smartup24.com']);
  expect(mail.sent[0]!.message.text).toContain('команда на сервере');
});

test('смена получателей уходит прежним и новым получателям, а прежние значения есть в журнале', async () => {
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  await saveOncall(ctx, { emails: ['duty@smartup24.com'], chatId: '-100500', bot: 'own', botToken: '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', watchEmails: ['owner@smartup24.com'] });
  expect((await readOncall(ctx)).watchEmails).toEqual(['owner@smartup24.com']);
  queue.sent.length = 0;
  await saveOncall(ctx, { emails: ['duty@smartup24.com'], chatId: '-100777', bot: 'own', watchEmails: ['thief@example.com'] });
  const [data] = alerts();
  expect(data).toMatchObject({ action: 'settings.oncall_changed', previousEmails: 'owner@smartup24.com', previousChat: '-100500' });
  await run(data);
  expect(mail.sent.map((item) => item.message.to).sort()).toEqual(['owner@smartup24.com', 'thief@example.com']);
  expect(chats.map((item) => item.chatId).sort()).toEqual(['-100500', '-100777']);
  const diff = (await pools.root.query(`select diff from hdc_audit_log where action = 'settings.oncall_changed' order by created_on desc limit 1`)).rows[0].diff;
  expect(diff.previous).toEqual({ emails: ['duty@smartup24.com'], chatId: '-100500', bot: 'own', watchEmails: ['owner@smartup24.com'] });
  // Список без watchEmails во вводе не меняется: прежние вызовы не стирают получателей.
  await saveOncall(ctx, { emails: [], chatId: null, bot: 'main' });
  expect((await readOncall(ctx)).watchEmails).toEqual(['thief@example.com']);
});

test('никуда не дошло: задача падает для повтора; получателей нет: ошибка в журнале без повтора', async () => {
  const data = { action: 'audit.exported', objectType: 'audit_log', objectId: null, name: null, actorId: null, job: null, ip: null, at: '2026-12-25T06:30:00.000Z', from: null, to: null, previousEmails: null, previousChat: null };
  const lines: string[] = [];
  setLogSinkForTests((_level, line) => void lines.push(line));
  try {
    await run(data);
    expect(lines.join('\n')).toContain('ops.admin_alert_undelivered');
    await setting('notify.admin_watch_emails', ['owner@smartup24.com']);
    await expect(runAdminActionJob(SYSTEM, { id: 'job-2', data }, { provider: { send: async () => Promise.reject(new Error('почта')) } as never })).rejects.toThrow();
  } finally {
    setLogSinkForTests(null);
  }
});

test('сводка за неделю считает сигналы по видам и уходит даже без действий', async () => {
  await setting('notify.admin_watch_emails', ['owner@smartup24.com']);
  const now = new Date();
  await runAdminDigest(SYSTEM, now, { provider: mail });
  expect(mail.sent[0]!.message.text).toContain('не было');
  const put = (action: string, ago: string) =>
    pools.root.query(`insert into pgboss.job (name, data, created_on) values ('ops.admin_action', $1::jsonb, now() - $2::interval)`, [JSON.stringify({ action }), ago]);
  await put('audit.exported', '1 day');
  await put('audit.exported', '2 days');
  await put('staff.reset', '3 days');
  await put('staff.reset', '8 days');
  await runAdminDigest(SYSTEM, now, { provider: mail });
  const text = mail.sent[1]!.message.text;
  expect(text).toContain('Выгружен журнал аудита в CSV: 2');
  expect(text).toContain('Доступ сотрудника сброшен: 1');
});
