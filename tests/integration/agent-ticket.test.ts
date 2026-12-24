import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadTicketPage } from '@/app/[locale]/(agent)/agent/tickets/[number]/loader';
import { MemoryStorage, setStorageForTests } from '@/modules/hdc/testing';
import { listModuleOptions, listTags, listTemplates, saveTemplate } from '@/modules/hdr/api';
import { attachmentRedirect, getAgentTicket, markTicketRead, staffAttachmentRedirect } from '@/modules/hdt/api';
import * as history from '@/modules/hdt/core/timeline';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Обращение у сотрудника (FR-AG-04, FR-AG-05, UX-A-14, UX-A-15, раздел 8.4; план M3, задача 6).

beforeEach(() => setStorageForTests(new MemoryStorage()));
afterEach(() => setStorageForTests(null));

test('SRCH1-R4: смена канала между чтением обращения и истории видна вместе с новой версией', async () => {
  const f = await seedTwoOrgs();
  const ticket = f.tickets.aOrg;
  const params = [f.orgA.orgId, ticket.ticketId, f.aUser.userId];
  await pools.root.query(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source)
     values ($1, $2, $3, 'client', 'Первый канал', 'telegram')`,
    params,
  );
  // Вторая сессия фиксирует новые сообщения после чтения обращения, до запроса истории.
  // При равном времени выбирается больший идентификатор, независимо от порядка вставки.
  const read = history.agentTimelineTx;
  const spy = vi.spyOn(history, 'agentTimelineTx').mockImplementationOnce(async (...args) => {
    await pools.root.query(
      `insert into hdt_ticket_messages (message_id, org_id, ticket_id, author_id, author_type, body, source)
       values ('01a20ab0-3c68-79e2-a4ae-1a2ec7e60c12', $1, $2, $3, 'client', 'С портала', 'portal'),
              ('01a20ab0-3c68-79e2-a4ae-1a2ec7e60c11', $1, $2, $3, 'client', 'Из канала', 'telegram')`,
      params,
    );
    return read(...args);
  });
  try {
    const view = await getAgentTicket(staffCtx(f.l1), ticket.number);
    expect(spy).toHaveBeenCalledOnce();
    const last = view?.timeline.at(-1);
    expect(last).toMatchObject({ type: 'message', source: 'portal', body: 'С портала' });
    expect(view?.version).toBe(last?.createdOn.toISOString());
    expect(view?.lastClientFromChannel).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

test('SRCH1: первое открытие обращения из разбора с аудитом и чтением идентичности укладывается в 25 SQL', async () => {
  const f = await seedTwoOrgs();
  const ticket = f.tickets.aOrg;
  await pools.root.query('update hdt_tickets set assignee_id = $2 where ticket_id = $1', [ticket.ticketId, f.l1.userId]);
  const { result, queries } = await captureQueries(
    () => loadTicketPage(staffCtx(f.l1), String(ticket.number), { triage: '1', queue: 'mine' }, 'ru'),
    { identity: true },
  );
  expect(result?.canWrite).toBe(true);
  expect(result?.triage?.queue).toBe('mine');
  expect(queries.length).toBeLessThanOrEqual(25);
});

test('SRCH1-R4: разбор считает только выбранную очередь, отбор действует на переход к следующему', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const { aOrg, aMine, aPrivate, bOrg } = f.tickets;
  for (const [i, t] of [aOrg, bOrg, aPrivate, aMine].entries()) {
    await pools.root.query(
      `update hdt_tickets set assignee_id = $2, first_response_due_on = now() + make_interval(hours => $3)
        where ticket_id = $1`,
      [t.ticketId, f.l1.userId, i + 1],
    );
  }
  const load = (queue: string, number = aOrg.number, org?: string) => {
    const search = { triage: '1', queue, sort: 'sla', org };
    return loadTicketPage(ctx, String(number), search, 'ru');
  };
  // Первый просмотр оставляет аудит. Повторное открытие считаем с чтением идентичности.
  expect((await load('mine'))?.triage).toEqual({ queue: 'mine', next: bOrg.number, remaining: 4 });
  const { result, queries } = await captureQueries(() => load('mine', aOrg.number, f.orgA.orgId), { identity: true });
  expect(result?.triage).toEqual({ queue: 'mine', next: aPrivate.number, remaining: 4 });
  expect.soft(queries.length).toBeLessThanOrEqual(25);
  expect.soft(queries.some(q => q.text.includes('hdt_saved_filters'))).toBe(false);
  expect((await load('mine', aMine.number))?.triage).toEqual({ queue: 'mine', next: null, remaining: 4 });
  expect((await load('sales'))?.triage).toEqual({ queue: 'sales', next: null, remaining: 0 });
  for (const key of ['all', 'ai_waiting']) {
    const page = await captureQueries(() => load(key));
    expect(page.result?.triage?.remaining).toBeNull();
    expect(page.queries.some(q => /count\(\*\).*from "hdt_tickets"/i.test(q.text))).toBe(false);
  }
});

test('SRCH1: первое и повторное открытие карточки с ответом и событиями укладываются в 25 SQL обоих пулов', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const ticket = f.tickets.aOrg;
  await pools.root.query(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal)
     values ($1, $2, $3, 'staff', 'Ответ', false)`,
    [f.orgA.orgId, ticket.ticketId, f.l1.userId],
  );
  const load = () => loadTicketPage(ctx, String(ticket.number), {}, 'ru');
  const first = await captureQueries(load, { identity: true });
  const again = await captureQueries(load, { identity: true });
  for (const { result } of [first, again]) {
    expect(result?.canWrite).toBe(true);
    expect(result?.ticket.timeline.some(e => e.type === 'event')).toBe(true);
    expect(result?.ticket.timeline.some(e => e.type === 'message' && e.body === 'Ответ')).toBe(true);
    expect(result?.directory.length).toBeGreaterThan(0);
  }
  expect.soft(first.queries.length).toBeLessThanOrEqual(25);
  expect(again.queries.length).toBeLessThanOrEqual(25);
});

test('SRCH1: в карточке те же справочники ответа, что по отдельности, только при праве вести обращение', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('stock', '{"ru":"Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`update hdt_tickets set module_id = $1 where ticket_id = $2`, [moduleId, f.tickets.aOrg.ticketId]);
  await pools.root.query(`insert into hdr_tags (name) values ('Склад'), ('База')`);
  for (const shortcut of ['stock', 'all', 'hidden']) {
    await saveTemplate(staffCtx(f.adminStaff), {
      shortcut, title: 'Ответ', body: { ru: 'Проверили' }, moduleId: shortcut === 'all' ? null : moduleId, isEnabled: shortcut !== 'hidden',
    });
  }
  const number = String(f.tickets.aOrg.number);
  const page = await loadTicketPage(ctx, number, {}, 'uz');
  expect(page?.modules).toEqual(await listModuleOptions(ctx.actor, 'uz', [moduleId]));
  expect(page?.templates).toEqual(await listTemplates(ctx, { moduleId }));
  expect(page?.knownTags).toEqual(await listTags(ctx));
  const readOnly = await loadTicketPage(staffCtx(await staffWithRole('product')), number, {}, 'uz');
  expect(readOnly).toMatchObject({ canWrite: false, modules: [], templates: [], knownTags: [], directory: [], draft: null });
});

test('модуль обращения, скрытый в справочнике, остаётся в карточке с пометкой, другой скрытый не виден (план HDR2, 0.2)', async () => {
  const f = await seedTwoOrgs();
  const rows = (await pools.root.query(`insert into hdr_product_modules (code, name, state) values ('old', '{"ru":"Старый"}', 'passive'), ('sales', '{"ru":"Продажи"}', 'active'), ('stock', '{"ru":"Склад"}', 'passive') returning code, module_id`)).rows;
  const id = (code: string) => rows.find((row) => row.code === code).module_id as string;
  await pools.root.query(`update hdt_tickets set module_id = $1 where ticket_id = $2`, [id('stock'), f.tickets.aOrg.ticketId]);
  const page = await loadTicketPage(staffCtx(f.l1), String(f.tickets.aOrg.number), {}, 'ru');
  expect(page?.modules).toEqual([
    { moduleId: id('sales'), code: 'sales', name: 'Продажи', passive: false },
    { moduleId: id('stock'), code: 'stock', name: 'Склад', passive: true },
  ]);
});

/** Вложение в заданном состоянии проверки. */
async function file(f: Awaited<ReturnType<typeof seedTwoOrgs>>, opts: { name: string; mime: string; status: string; internal?: boolean }): Promise<string> {
  const id = randomUUID();
  await pools.root.query(
    `insert into hdt_attachments (attachment_id, org_id, ticket_id, uploader_id, storage_key, file_name, mime, size, scan_status, is_internal)
     values ($1, $2, $3, $4, $5, $6, $7, 10, $8, $9)`,
    [id, f.orgA.orgId, f.tickets.aOrg.ticketId, f.aUser.userId, opts.status === 'clean' ? `files/${f.orgA.orgId}/${id}` : `quarantine/${id}`, opts.name, opts.mime, opts.status, opts.internal ?? false],
  );
  return id;
}

test('сотрудник видит заметки, внутренние события и файлы всех состояний, скачивает только чистые', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(
    `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, payload, is_internal) values ($1, $2, 'priority', 'staff', $3, '{"from":"p2","to":"p1"}', true)`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId, f.l1.userId],
  );
  const clean = await file(f, { name: 'shot.png', mime: 'image/png', status: 'clean' });
  const infected = await file(f, { name: 'virus.txt', mime: 'text/plain', status: 'infected' });
  const view = await getAgentTicket(staffCtx(f.l1), `SUP-${f.tickets.aOrg.number}`);
  expect(view).not.toBeNull();
  const messages = view?.timeline.filter((e) => e.type === 'message') ?? [];
  expect(messages.map((m) => (m.type === 'message' ? [m.body, m.isInternal] : null))).toEqual([
    ['Публичное сообщение', false],
    ['Внутренняя заметка', true],
  ]);
  expect(view?.timeline.some((e) => e.type === 'event' && e.kind === 'priority' && e.isInternal)).toBe(true);
  const files = view?.attachments.map((a) => [a.fileName, a.scanStatus]).sort();
  expect(files).toEqual(expect.arrayContaining([['shot.png', 'clean'], ['virus.txt', 'infected']]));
  const staff = staffCtx(f.l1);
  expect(await staffAttachmentRedirect(staff, clean, { inline: false })).toMatch(/^https:\/\/storage\.test\//);
  expect(await staffAttachmentRedirect(staff, infected, { inline: false })).toBeNull();
  // Обращение другой организации сотрудник тоже видит: у него полный доступ (5.3).
  expect(await getAgentTicket(staff, String(f.tickets.bPrivate.number))).not.toBeNull();
  expect(await getAgentTicket(staff, 'SUP-999999999')).toBeNull();
});

test('картинку и PDF открывают в браузере сотрудник и клиент (CR-8, решение 0525), прочее клиент скачивает', async () => {
  const f = await seedTwoOrgs();
  const pdf = await file(f, { name: 'отчёт.pdf', mime: 'application/pdf', status: 'clean' });
  const png = await file(f, { name: 'shot.png', mime: 'image/png', status: 'clean' });
  const heic = await file(f, { name: 'фото.heic', mime: 'image/heic', status: 'clean' });
  const disposition = (url: string | null) => new URL(url ?? 'https://x.test').searchParams.get('disposition') ?? '';
  const staff = staffCtx(f.l1);
  expect(disposition(await staffAttachmentRedirect(staff, pdf, { inline: true }))).toMatch(/^inline; /);
  expect(disposition(await staffAttachmentRedirect(staff, png, { inline: true }))).toMatch(/^inline; /);
  const client = await clientCtx(f.aUser);
  expect(disposition(await attachmentRedirect(client, pdf, { inline: true }))).toMatch(/^inline; /);
  expect(disposition(await attachmentRedirect(client, heic, { inline: true }))).toMatch(/^attachment; /);
  expect(disposition(await attachmentRedirect(client, pdf, { inline: false }))).toMatch(/^attachment; /);
});

test('голосовое сотрудник слушает на странице, клиент скачивает (VC1-1)', async () => {
  const f = await seedTwoOrgs();
  const disposition = (url: string | null) => new URL(url ?? 'https://x.test').searchParams.get('disposition') ?? '';
  const staff = staffCtx(f.l1);
  for (const mime of ['audio/ogg', 'audio/webm', 'audio/mp4']) {
    const voice = await file(f, { name: 'voice.ogg', mime, status: 'clean' });
    expect(disposition(await staffAttachmentRedirect(staff, voice, { inline: true }))).toMatch(/^inline; /);
    expect(disposition(await attachmentRedirect(await clientCtx(f.aUser), voice, { inline: true }))).toMatch(/^attachment; /);
  }
});

test('новое с прошлого визита отмечено, свой визит обновляет отметку', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const number = String(f.tickets.aOrg.number);
  expect((await getAgentTicket(staff, number))?.changedSince).toBeNull();
  await markTicketRead(staff, f.tickets.aOrg.ticketId);
  const seen = (await getAgentTicket(staff, number))?.changedSince;
  expect(seen).toBeInstanceOf(Date);
  // Отметка у каждого сотрудника своя.
  expect((await getAgentTicket(staffCtx(f.care), number))?.changedSince).toBeNull();
  // product тоже отмечает свои просмотры, хотя обращения не меняет.
  const product = await staffWithRole('product');
  await markTicketRead(staffCtx(product), f.tickets.aOrg.ticketId);
  expect((await getAgentTicket(staffCtx(product), number))?.changedSince).toBeInstanceOf(Date);
});

test('карточка клиента: организация, ИНН, сервер, категория, автор; исполнитель и линия', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdu_organizations set inn = '305001122', category = 'B' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`update auth."user" set email = 'alisher@acme.example', "emailVerified" = true where id = $1`, [f.aUser.userId]);
  await pools.root.query(`update hdt_tickets set assignee_id = $2, queue = 'l2' where ticket_id = $1`, [f.tickets.aOrg.ticketId, f.l1.userId]);
  const view = await getAgentTicket(staffCtx(f.care), String(f.tickets.aOrg.number));
  expect(view?.org).toEqual({ orgId: f.orgA.orgId, name: f.orgA.name, inn: '305001122', category: 'B', serverName: 'Облако', smartupVersion: null });
  expect(view?.author).toEqual({ id: f.aUser.userId, name: f.aUser.name, email: 'alisher@acme.example' });
  expect(view?.assignee).toEqual({ id: f.l1.userId, name: f.l1.name });
  expect(view?.line).toBe('l2');
});
