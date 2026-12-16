import { expect, test } from 'vitest';
import { saveAnnouncement } from '@/modules/hdp/api/announcements';
import { outageMetrics, outageOf, saveOutage } from '@/modules/hdp/api/outages';
import { createProblem, listProblems } from '@/modules/hdp/api/problems';
import { linkTicketToProblem } from '@/modules/hdp/api/links';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Сбой сервиса как вид известной проблемы (план SQ1, шаг SQ1-3, решение 0423, миграции 0372-0373).

const HOUR = 3_600_000;
const iso = (date: Date) => date.toISOString();
const empty = { severity: null, serverIds: [], startedOn: null, detectedOn: null, restoredOn: null, postmortem: '' };

test('сбой ведёт вторая линия: поля, журнал без текста разбора, отметка в списке; клиенту поля не видны', async () => {
  const f = await seedTwoOrgs();
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const { number } = await createProblem(l2, { internalTitle: 'Не открывается Smartup на сервере 1' });
  const started = new Date(Date.now() - 2 * HOUR);
  await saveOutage(l2, {
    number,
    kind: 'outage',
    severity: 'sev1',
    serverIds: [f.server.serverId, f.server.serverId],
    startedOn: iso(started),
    detectedOn: iso(new Date(started.getTime() + 10 * 60_000)),
    restoredOn: null,
    postmortem: 'Закончилось место на диске базы',
  });
  const outage = await outageOf(l2, number);
  expect(outage).toMatchObject({ kind: 'outage', severity: 'sev1', serverIds: [f.server.serverId], restoredOn: null, postmortem: 'Закончилось место на диске базы' });
  expect((await listProblems(l2, {})).find((row) => row.number === number)?.kind).toBe('outage');
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'problem.outage_saved' order by created_on desc limit 1`);
  expect(audit.rows[0].diff).toMatchObject({ number, kind: 'outage', severity: 'sev1', servers: 1, postmortem: true });
  expect(JSON.stringify(audit.rows[0].diff)).not.toContain('диске');
  // Первая линия читает, но не меняет; клиент таблицу проблем не читает вовсе, в публичном виде полей сбоя нет.
  await expect(saveOutage(staffCtx(f.l1), { number, kind: 'bug', ...empty })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select * from hdp_problems`))).rowCount).toBe(0);
  const view = await pools.root.query(`select column_name from information_schema.columns where table_name = 'hdp_problems_public'`);
  expect(view.rows.map((r) => r.column_name)).not.toContain('postmortem');
  // Вид "ошибка" при заполненных полях сбоя (план HDP1, В, Б5): без подтверждения отказ, поля на месте; с
  // подтверждением поля сняты, журнал пишет fieldsCleared.
  await expect(saveOutage(l2, { number, kind: 'bug', ...empty })).rejects.toMatchObject({ code: 'outage_fields_filled' });
  expect(await outageOf(l2, number)).toMatchObject({ kind: 'outage', severity: 'sev1', postmortem: 'Закончилось место на диске базы' });
  await saveOutage(l2, { number, kind: 'bug', ...empty, clearFields: true });
  expect(await outageOf(l2, number)).toMatchObject({ kind: 'bug', severity: null, serverIds: [], startedOn: null, postmortem: null });
  const cleared = await pools.root.query(`select diff from hdc_audit_log where action = 'problem.outage_saved' order by created_on desc limit 1`);
  expect(cleared.rows[0].diff).toMatchObject({ number, kind: 'bug', fieldsCleared: true });
  // Ошибка без полей сбоя: подтверждение не нужно.
  await saveOutage(l2, { number, kind: 'bug', ...empty });
});

test('неверные поля сбоя отклоняются схемой и базой', async () => {
  const f = await seedTwoOrgs();
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const { number } = await createProblem(l2, { internalTitle: 'Проверка полей сбоя' });
  const now = new Date();
  const bad = [
    { kind: 'bug', ...empty, severity: 'sev1' },
    { kind: 'outage', ...empty, restoredOn: iso(now) },
    { kind: 'outage', ...empty, startedOn: iso(now), detectedOn: iso(new Date(now.getTime() - HOUR)) },
    { kind: 'outage', ...empty, serverIds: ['00000000-0000-7000-8000-000000000000'] },
    { kind: 'incident', ...empty },
  ];
  for (const input of bad) await expect(saveOutage(l2, { number, ...input })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(pools.root.query(`update hdp_problems set severity = 'sev2' where number = $1`, [number])).rejects.toThrow(/check constraint/);
  await expect(pools.root.query(`update hdp_problems set kind = 'outage', restored_on = now() where number = $1`, [number])).rejects.toThrow(/check constraint/);
  void f;
});

test('объявление о сбое привязано к проблеме и заканчивается, когда care отмечает восстановление; у второй линии остаётся', async () => {
  const f = await seedTwoOrgs();
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const care = staffCtx(f.care);
  const started = new Date(Date.now() - HOUR);
  const announce = (number: number) =>
    saveAnnouncement(care, {
      kind: 'outage',
      audience: 'server',
      serverId: f.server.serverId,
      moduleId: null,
      startsOn: iso(started),
      endsOn: iso(new Date(Date.now() + 24 * HOUR)),
      locale: 'ru',
      title: 'Сбой в работе Smartup',
      body: 'Мы знаем о сбое и уже работаем над восстановлением.',
      problemNumber: number,
    });

  const first = await createProblem(l2, { internalTitle: 'Сбой сервера 1' });
  // Объявление сбоя только у проблемы вида "сбой".
  await expect(announce(first.number)).rejects.toMatchObject({ code: 'invalid_input' });
  await saveOutage(l2, { number: first.number, kind: 'outage', ...empty, severity: 'sev2', startedOn: iso(started) });
  await announce(first.number);
  expect((await outageOf(care, first.number))?.announcements).toMatchObject([{ serverId: f.server.serverId, title: 'Сбой в работе Smartup', active: true }]);
  // Клиент сервера видит объявление.
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select 1 from hdp_announcements where starts_on <= now() and ends_on > now()`))).rowCount).toBeGreaterThan(0);
  const result = await saveOutage(care, { number: first.number, kind: 'outage', ...empty, severity: 'sev2', startedOn: iso(started), restoredOn: iso(new Date()) });
  expect(result).toEqual({ endedAnnouncements: 1, activeAnnouncements: 0 });
  expect((await outageOf(care, first.number))?.announcements[0]?.active).toBe(false);

  const second = await createProblem(l2, { internalTitle: 'Сбой сервера 1, второй' });
  await saveOutage(l2, { number: second.number, kind: 'outage', ...empty, startedOn: iso(started) });
  await announce(second.number);
  expect(await saveOutage(l2, { number: second.number, kind: 'outage', ...empty, startedOn: iso(started), restoredOn: iso(new Date()) })).toEqual({ endedAnnouncements: 0, activeAnnouncements: 1 });
});

test('показатели сбоев периода: число по важности, простой, время до обнаружения и восстановления', async () => {
  await seedTwoOrgs();
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const base = new Date(Date.now() - 10 * HOUR);
  const from = new Date(base.getTime() - HOUR);
  const to = new Date();
  const before = await outageMetrics(l2, { from, to });
  const a = await createProblem(l2, { internalTitle: 'Сбой А' });
  await saveOutage(l2, { number: a.number, kind: 'outage', ...empty, severity: 'sev1', startedOn: iso(base), detectedOn: iso(new Date(base.getTime() + 10 * 60_000)), restoredOn: iso(new Date(base.getTime() + 60 * 60_000)) });
  const b = await createProblem(l2, { internalTitle: 'Сбой Б' });
  await saveOutage(l2, { number: b.number, kind: 'outage', ...empty, severity: 'sev3', startedOn: iso(new Date(base.getTime() + HOUR)) });
  const after = await outageMetrics(l2, { from, to });
  expect(after.count - before.count).toBe(2);
  expect(after.bySeverity.sev1 - before.bySeverity.sev1).toBe(1);
  expect(after.bySeverity.sev3 - before.bySeverity.sev3).toBe(1);
  expect(after.open - before.open).toBe(1);
  expect(after.downtimeMinutes - before.downtimeMinutes).toBe(60);
  expect(after.rows.find((row) => row.number === a.number)).toMatchObject({ severity: 'sev1', minutes: 60 });
  expect(after.rows.find((row) => row.number === b.number)).toMatchObject({ minutes: null });
});

// План HDP1, З, Б6: организация, чьи обращения в двух сбоях периода, считается один раз.
test('показатели сбоев: организация в двух сбоях периода считается один раз', async () => {
  const f = await seedTwoOrgs();
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const base = new Date(Date.now() - 5 * HOUR);
  const from = new Date(base.getTime() - HOUR);
  const to = new Date();
  const before = await outageMetrics(l2, { from, to });
  const a = await createProblem(l2, { internalTitle: 'Сбой склада' });
  const b = await createProblem(l2, { internalTitle: 'Сбой отчётов' });
  for (const p of [a, b]) await saveOutage(l2, { number: p.number, kind: 'outage', ...empty, startedOn: iso(base) });
  await linkTicketToProblem(l2, { ticketNumber: f.tickets.aOrg.number, problemNumber: a.number });
  await linkTicketToProblem(l2, { ticketNumber: f.tickets.aMine.number, problemNumber: b.number });
  await linkTicketToProblem(l2, { ticketNumber: f.tickets.bOrg.number, problemNumber: b.number });
  const after = await outageMetrics(l2, { from, to });
  expect(after.ticketCount - before.ticketCount).toBe(3);
  // Организация А в обоих сбоях, Б в одном: две разные организации, а не три.
  expect(after.orgCount - before.orgCount).toBe(2);
});
