import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { GET as streamGet } from '@/app/api/stream/route';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests, setListenFactoryForTests } from '@/modules/hdc/testing';
import { VISITOR_NO_IP_KEY, visitorHandoff, visitorMessage, visitorRate, visitorView, visitorVoice, startVisitorSession } from '@/modules/hdh/api/visitor';
import { handleVisitorHandoff, handleVisitorMessages, handleVisitorSession, handleVisitorVoice } from '@/modules/hdh/api/visitor-http';
import { createSiteChatAccountTx } from '@/modules/hdh/core/accounts';
import { markSpamTx, visitorIpHash } from '@/modules/hdh/core/visitor';
import { type AnswerDeps, offeredParts } from '@/modules/hdk/api/answer';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { chatMinute } from '@/modules/hdt/api/chat';
import { bindTicket, listUnidentified, markNotClient } from '@/modules/hdt/api/unidentified';
import { siteVisitors } from '@/modules/hdh/api/visitor-staff';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { setBotCheckForTests } from '@/security/bot-check';
import { staffCtx } from './helpers/auth';
import { appUrl, pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, type ReaderStaff, readerStaff } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C4, потоки А и Б (ТЗ 19.9 "Сайт", 19.16, CH-05, CH-14, CH-43, CH-44, CH-54, C-I2, C-T9, C-T14; план C4,
// решения 1-10; решение 0269): чат на сайте для посетителя без входа. Сессия с проверкой "не робот" и пределом,
// чат-бот справки только по публичным статьям, передача сотруднику с историей и резюме, изоляция посетителей.

const HUB = process.env.HUB_URL as string;
let f: Fixture;
let staff: ReaderStaff;
let jobs: MemoryJobQueue;

beforeEach(async () => {
  f = await seedTwoOrgs();
  staff = await readerStaff();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  setListenFactoryForTests(() => new Client({ connectionString: appUrl }));
  await pools.root.query(`delete from hdh_accounts where kind = 'webchat_site'`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb)`);
  await createSiteChatAccountTx(f.adminStaff.actor, 'Сайт Smartup');
});
afterEach(() => {
  setBotCheckForTests(null);
  setAiClientForTests();
  setJobQueueForTests(null);
  setListenFactoryForTests(null);
});

/** Отдельный адрес на каждую сессию: пределы адреса не мешают соседним проверкам. */
const guard = () => {
  const key = randomUUID();
  return { ip: null, ipHash: visitorIpHash(key), rateKey: `visitor-session:test:${key}` };
};
const start = async (name = 'Алишер', g = guard()) => (await startVisitorSession({ name, phone: '+998 90 123-45-67', locale: 'ru' }, g)).token;
const ask = (token: string, text: string, deps?: AnswerDeps) => visitorMessage(token, { text }, { rateKey: `kb-answer:test:${randomUUID()}`, ...(deps ? { answerDeps: deps } : {}) });

const blocksOf = async (articleId: string) => (await pools.root.query(`select doc from hdk_published where article_id = $1 and locale = 'ru'`, [articleId])).rows[0]?.doc.blocks as { attrs: { id: string } }[];
/** Поиск по частям посевом: статьи одной частью; текст читается от имени спрашивающего (посетителя). */
const found = (...articles: Draft[]): AnswerDeps => ({
  findParts: async (reader) => {
    const refs = [];
    for (const a of articles) refs.push({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: ((await blocksOf(a.articleId)) ?? []).map((b) => b.attrs.id) });
    return { parts: await offeredParts(reader, refs) };
  },
});

const sessionRow = async (token: string) => (await pools.root.query(`select * from hdh_visitor_sessions where token_hash = encode(sha256($1::bytea), 'hex')`, [token])).rows[0];

test('начало чата: канал выключен, проверка "не робот", предел адреса, телефон, в базе только хеш токена', async () => {
  await expect(startVisitorSession({ name: 'А', phone: '901234567', locale: 'ru' }, guard())).rejects.toMatchObject({ code: 'invalid_input' });
  const token = await start();
  const row = await sessionRow(token);
  expect(row).toMatchObject({ name: 'Алишер', phone: '+998901234567', locale: 'ru', guest_user_id: null, ticket_id: null });
  expect(JSON.stringify(row)).not.toContain(token);

  setBotCheckForTests({ enabled: true, verify: async (t) => (t === 'ok' ? 'passed' : 'failed') });
  await expect(startVisitorSession({ name: 'Б', phone: '+998901234568', locale: 'ru' }, guard())).rejects.toMatchObject({ code: 'bot_check' });
  setBotCheckForTests({ enabled: true, verify: async () => 'unavailable' });
  await expect(startVisitorSession({ name: 'Б', phone: '+998901234568', locale: 'ru', botToken: 'x' }, guard())).rejects.toMatchObject({ code: 'bot_check' });
  setBotCheckForTests(null);

  const one = guard();
  for (let i = 0; i < 3; i++) await start(`Гость ${i}`, one);
  await expect(start('Гость 4', one)).rejects.toMatchObject({ code: 'rate_limited' });

  const open = await start('Открытый чат');
  await pools.root.query(`update hdh_accounts set status = 'disabled' where kind = 'webchat_site'`);
  await expect(start()).rejects.toMatchObject({ code: 'site_chat_off' });
  // Открытая сессия после выключения канала не спрашивает бота и не создаёт обращений (проверка C4).
  await expect(ask(open, 'Вопрос после выключения')).rejects.toMatchObject({ code: 'site_chat_off' });
  await expect(visitorHandoff(open)).rejects.toMatchObject({ code: 'site_chat_off' });
  // Адрес неизвестен: предел адреса не применяется, сессии создаются, но действует общий предел сессий без адреса
  // (план MR4, решение 0500): 30 в час на всех; посетители с адресом его не расходуют.
  await pools.root.query(`update hdh_accounts set status = 'active' where kind = 'webchat_site'`);
  await pools.root.query(`delete from hdc_rate_limits where code = $1`, [VISITOR_NO_IP_KEY]);
  const noIp = () => startVisitorSession({ name: 'Без адреса', phone: '+998901234569', locale: 'ru' }, { ip: null, ipHash: null, rateKey: 'visitor-session:ip:unknown' });
  for (let i = 0; i < 30; i++) await noIp();
  await expect(noIp()).rejects.toMatchObject({ code: 'rate_limited' });
  await start('С адресом после предела без адреса');
});

test('чат-бот: только публичные статьи, кнопки-варианты, оценка; чужой и истёкший токен не найден', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const secret = await article(staff, { title: 'Клиентская настройка', audience: 'clients', doc: docWith({ text: 'Только для клиентов' }) });
  const token = await start();
  const answered = await ask(token, 'Как закрыть смену?', found(shift, secret));
  expect(answered.bot).toMatchObject({ kind: 'bot', status: 'pending' });
  // Клиентская статья посетителю не попадает: части читаются от имени public.
  const offered = (await pools.root.query(`select article_ids from hdk_answers where answer_id = $1`, [answered.bot!.answerId])).rows[0].article_ids as string[] | null;
  expect(offered ?? []).not.toContain(secret.articleId);

  const none = await ask(token, 'Что-то совсем другое', { findParts: async () => ({ parts: [], articles: [] }) });
  expect(none.bot).toMatchObject({ status: 'no_answer', articles: [] });

  await visitorRate(token, { answerId: answered.bot!.answerId, helped: false });
  await visitorRate(token, { answerId: answered.bot!.answerId, helped: true });
  const view = await visitorView(token, {});
  expect(view.state).toBe('bot');
  expect(view.turns.map((t) => t.kind)).toEqual(['visitor', 'bot', 'visitor', 'bot', 'rating']);

  await expect(visitorView('x'.repeat(43), {})).rejects.toMatchObject({ code: 'not_found' });
  await pools.root.query(`update hdh_visitor_sessions set expires_on = now() - interval '1 minute' where token_hash = encode(sha256($1::bytea), 'hex')`, [token]);
  await expect(visitorView(token, {})).rejects.toMatchObject({ code: 'not_found' });
});

test('передача: гость, "Неопознанные", личное, живой режим, история и резюме, без AI; повтор не создаёт второе', async () => {
  const token = await start();
  await ask(token, 'Не могу добавить товар в заказ', { findParts: async () => ({ parts: [], articles: [] }) });
  const { number } = await visitorHandoff(token);
  expect((await visitorHandoff(token)).number).toBe(number);
  const t = (
    await pools.root.query(`select ticket_id, org_id, visibility, source, mode, ai_state, title, description, author_id from hdt_tickets where number = $1`, [number])
  ).rows[0];
  expect(t).toMatchObject({ org_id: SERVICE_ORG_ID, visibility: 'private', source: 'chat', mode: 'live', title: 'Не могу добавить товар в заказ' });
  expect(t.ai_state).not.toBe('active');
  expect(t.description).toContain('Не могу добавить товар в заказ');
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where org_id = $1 and source = 'chat'`, [SERVICE_ORG_ID])).rows[0].n).toBe(1);
  const note = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and is_internal`, [t.ticket_id])).rows[0].body as string;
  expect(note).toContain('Алишер');
  expect(note).toContain('+998901234567');
  expect(note).toContain('Не могу добавить товар в заказ');
  expect(note).toContain('попросил сотрудника');
  const audit = await pools.root.query(`select action from hdc_audit_log where object_id = $1 and action = 'ticket.mode_changed'`, [t.ticket_id]);
  expect(audit.rowCount).toBe(1);
  expect(jobs.sent.filter((j) => j.name === 'ai.first_line')).toHaveLength(0);
  const row = await sessionRow(token);
  expect(row).toMatchObject({ ticket_id: t.ticket_id, guest_user_id: t.author_id });
  expect(row.handed_off_on).not.toBeNull();
  // Посетитель видит номер и переписку без внутренней заметки.
  const view = await visitorView(token, {});
  expect(view).toMatchObject({ state: 'staff', number });
  expect(JSON.stringify(view.chat)).not.toContain('+998901234567');
});

test('C-I2 и C-T14: посетитель видит только своё обращение, поток чужого обращения не открывается', async () => {
  const a = await start('Первый');
  const b = await start('Второй');
  const { number: na } = await visitorHandoff(a);
  const { number: nb } = await visitorHandoff(b);
  const care = staffCtx(f.care);
  await postStaffMessage(care, { number: na, body: 'Ответ первому', internal: false, seenVersion: (await getAgentTicket(care, na))!.version });
  expect(JSON.stringify(await visitorView(b, {}))).not.toContain('Ответ первому');
  expect(JSON.stringify(await visitorView(a, {}))).toContain('Ответ первому');
  const stream = (number: number, token: string) => streamGet(new Request(`${HUB}/api/stream?topic=ticket&ticket=${number}&since=${new Date().toISOString()}&check=1`, { headers: { authorization: `Visitor ${token}` } }));
  expect((await stream(na, b)).status).toBe(404);
  expect((await stream(nb, b)).status).toBe(200);
  // До передачи потока нет вовсе.
  expect((await stream(na, await start('Третий'))).status).toBe(401);
});

test('чат посетителя не зависит от настройки "чат включён" (решение 0304): у "Неопознанных" она выключена, чат живой', async () => {
  const token = await start();
  const { number } = await visitorHandoff(token);
  await chatMinute({ type: 'system', job: 'chat.tick' });
  const row = (await pools.root.query(`select mode from hdt_tickets where number = $1`, [number])).rows[0];
  expect(row.mode).toBe('live');
  expect(await ask(token, 'Я ещё здесь')).toEqual({ bot: null });
  expect(await visitorView(token, {})).toMatchObject({ state: 'staff', number });
});

test('после передачи: сообщение сотруднику без ответа бота; привязка и "не клиент" завершают разговор', async () => {
  const token = await start();
  const { number } = await visitorHandoff(token);
  expect(await ask(token, 'Я ещё здесь')).toEqual({ bot: null });
  const messages = await pools.root.query(
    `select m.author_type, m.source, m.body from hdt_ticket_messages m join hdt_tickets t using (ticket_id) where t.number = $1 and not m.is_internal order by m.created_on`,
    [number],
  );
  expect(messages.rows).toContainEqual({ author_type: 'client', source: 'chat', body: 'Я ещё здесь' });
  await bindTicket(staffCtx(f.care), { number, orgId: f.orgA.orgId });
  expect((await visitorView(token, {})).state).toBe('closed');
  await expect(ask(token, 'Ещё вопрос')).rejects.toMatchObject({ code: 'session_closed' });
  // Гость сайта не получил членства в организации клиента: адреса почты для приглашения нет.
  const member = await pools.root.query(`select 1 from hdu_memberships m join hdt_tickets t on t.author_id = m.user_id where t.number = $1 and m.org_id = $2`, [number, f.orgA.orgId]);
  expect(member.rowCount).toBe(0);

  const other = await start('Другой');
  const second = await visitorHandoff(other);
  await markNotClient(staffCtx(f.care), second.number);
  expect((await visitorView(other, {})).state).toBe('closed');
});

test('"Спам" закрывает новые сессии с того же адреса', async () => {
  const g = guard();
  const token = await start('Спамер', g);
  const { number } = await visitorHandoff(token);
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  expect(await markSpamTx({ type: 'system', job: 'test' }, ticketId, f.care.userId)).toBe(true);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'channel.visitor_blocked' and object_id = $1`, [ticketId])).rows[0].n).toBe(1);
  await expect(start('Спамер снова', { ...g, rateKey: `visitor-session:test:${randomUUID()}` })).rejects.toMatchObject({ code: 'visitor_blocked' });
  await expect(start('Другой адрес')).resolves.toBeTruthy();
});

test('"Спам" закрывает и уже открытые, ещё не переданные сессии того же адреса', async () => {
  const g = guard();
  const first = await start('Спамер', g);
  const second = await start('Спамер во второй вкладке', { ...g, rateKey: `visitor-session:test:${randomUUID()}` });
  const other = await start('Другой адрес');
  const { number } = await visitorHandoff(first);
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  expect(await markSpamTx({ type: 'system', job: 'test' }, ticketId, f.care.userId)).toBe(true);
  const before = (await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n;
  await expect(visitorHandoff(second)).rejects.toMatchObject({ code: expect.stringMatching(/^(not_found|visitor_blocked)$/) });
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n).toBe(before);
  expect((await sessionRow(second)).expires_on.getTime()).toBeLessThanOrEqual(Date.now());
  // Срок сессии продлён вопросом, который был в пути во время отметки: передача всё равно отказывает по адресу.
  await pools.root.query(`update hdh_visitor_sessions set expires_on = now() + interval '1 hour' where session_id = $1`, [(await sessionRow(second)).session_id]);
  await expect(visitorHandoff(second)).rejects.toMatchObject({ code: 'visitor_blocked' });
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n).toBe(before);
  // Сессия с другого адреса не задета.
  await expect(visitorHandoff(other)).resolves.toMatchObject({ number: expect.any(Number) });
});

test('сообщение посетителя не переоткрывает обращение, закрытое как "не клиент", даже одновременно с закрытием', async () => {
  const statusOf = async (number: number) => (await pools.root.query(`select status from hdt_tickets where number = $1`, [number])).rows[0].status as string;
  const reopened = async (number: number) =>
    (await pools.root.query(`select count(*)::int as n from hdt_ticket_events e join hdt_tickets t using (ticket_id) where t.number = $1 and e.kind = 'status' and e.payload->>'to' = 'in_progress'`, [number])).rows[0].n as number;
  const token = await start();
  const { number } = await visitorHandoff(token);
  await markNotClient(staffCtx(f.care), number);
  await expect(ask(token, 'Вы ещё здесь?')).rejects.toMatchObject({ code: 'session_closed' });
  expect(await statusOf(number)).toBe('closed');
  expect(await reopened(number)).toBe(0);

  // Закрытие ещё не зафиксировано, когда приходит сообщение: проверка идёт в транзакции записи под блокировкой строки.
  const racing = await start('Второй');
  const second = await visitorHandoff(racing);
  const closing = await pools.root.connect();
  let sent: Promise<unknown>;
  try {
    await closing.query('begin');
    await closing.query(`update hdt_tickets set status = 'closed' where number = $1`, [second.number]);
    sent = ask(racing, 'Успею написать').then(
      () => 'written',
      (error: { code?: string }) => error.code ?? 'error',
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await closing.query('commit');
  } finally {
    closing.release();
  }
  expect(await sent).toBe('session_closed');
  expect(await statusOf(second.number)).toBe('closed');
  expect(await reopened(second.number)).toBe(0);
  const written = await pools.root.query(`select 1 from hdt_ticket_messages m join hdt_tickets t using (ticket_id) where t.number = $1 and m.body = 'Успею написать'`, [second.number]);
  expect(written.rowCount).toBe(0);
});

test('точки входа: токен только в заголовке Visitor, своё происхождение, коды ошибок', async () => {
  const post = (path: string, body: unknown, token?: string) =>
    new Request(`${HUB}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: HUB, 'sec-fetch-site': 'same-origin', ...(token ? { authorization: `Visitor ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const created = await handleVisitorSession(post('/api/chat/visitor-session', { name: 'Посетитель', phone: '+998901112233', locale: 'ru' }));
  expect(created.status).toBe(201);
  const { token } = (await created.json()) as { token: string };
  expect(created.headers.get('cache-control')).toBe('no-store');
  const foreign = new Request(`${HUB}/api/chat/visitor-session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  expect((await handleVisitorSession(foreign)).status).toBe(403);
  const view = await handleVisitorMessages(new Request(`${HUB}/api/chat/messages`, { headers: { authorization: `Visitor ${token}` } }));
  expect(view.status).toBe(200);
  expect(((await view.json()) as { state: string }).state).toBe('bot');
  expect((await handleVisitorMessages(new Request(`${HUB}/api/chat/messages`, { headers: { authorization: 'Visitor nope' } }))).status).toBe(404);
  const handed = await handleVisitorHandoff(post('/api/chat/visitor-handoff', {}, token));
  expect(handed.status).toBe(200);
  expect(((await handed.json()) as { number: number }).number).toBeGreaterThan(0);
});

test('"Неопознанные": имя, телефон и подсказка по телефону без прав; срок привязки; сроки клиента от привязки', async () => {
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901234567', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const token = await start();
  const { number } = await visitorHandoff(token);
  const care = staffCtx(f.care);
  const { items } = await listUnidentified(care, {});
  const item = items.find((i) => i.number === number)!;
  expect(item.bindDueOn.getTime()).toBeGreaterThan(Date.now() - 60_000);
  const visitors = await siteVisitors(care, [item.authorId]);
  expect(visitors.get(item.authorId)).toMatchObject({ name: 'Алишер', phone: '+998901234567', hint: { orgName: f.orgA.name } });
  // Подсказка не даёт прав: обращение остаётся у гостя в служебной организации.
  expect((await pools.root.query(`select org_id from hdt_tickets where number = $1`, [number])).rows[0].org_id).toBe(SERVICE_ORG_ID);

  await pools.root.query(`update hdt_tickets set created_on = now() - interval '30 days' where number = $1`, [number]);
  await pools.root.query(`update hdt_tickets set first_response_breached_on = now(), resolution_breached_on = now() where number = $1`, [number]);
  await bindTicket(care, { number, orgId: f.orgA.orgId });
  const bound = (await pools.root.query(`select bound_on, first_response_due_on, resolution_due_on, first_response_breached_on, resolution_breached_on from hdt_tickets where number = $1`, [number])).rows[0];
  // Нарушения, отмеченные до привязки, сняты (проверка C4).
  expect(bound).toMatchObject({ first_response_breached_on: null, resolution_breached_on: null });
  expect(bound.bound_on).not.toBeNull();
  expect(new Date(bound.resolution_due_on).getTime()).toBeGreaterThan(new Date(bound.bound_on).getTime());
  await expect(siteVisitors({ ...care, actor: { type: 'client' } } as never, [item.authorId])).rejects.toMatchObject({ code: 'forbidden' });
});

// --- VC1-4 (решение 0444): голосовое посетителя после передачи сотруднику ---

/** Начало файла WebM (EBML), Ogg и MP4 (ftyp): проверка типа по содержимому. */
const webm = () => Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, ...new Array(2_000).fill(7)]);
const ogg = () => Uint8Array.from([...Buffer.from('OggS'), ...new Array(2_000).fill(7)]);
const mp4 = () => Uint8Array.from([0, 0, 0, 0x20, ...Buffer.from('ftypM4A '), ...new Array(2_000).fill(7)]);

test('VC1-4: голосовое посетителя только после передачи, в карантин и на проверку, тип по содержимому', async () => {
  const token = await start();
  // До передачи голос не принимается: AI-помощник звук не получает (19.17).
  await expect(visitorVoice(token, { mime: 'audio/webm', data: webm() })).rejects.toMatchObject({ code: 'invalid_input' });
  const { number } = await visitorHandoff(token);
  await visitorVoice(token, { mime: 'audio/webm;codecs=opus', data: webm() });
  await visitorVoice(token, { mime: 'audio/ogg', data: ogg() });
  await visitorVoice(token, { mime: 'audio/mp4', data: mp4() });
  const rows = (
    await pools.root.query(
      `select a.mime, a.scan_status, a.storage_key like 'quarantine/%' as quarantined, m.source, m.author_type, a.file_name
         from hdt_attachments a join hdt_ticket_messages m using (message_id) join hdt_tickets t on t.ticket_id = m.ticket_id where t.number = $1 order by a.created_on`,
      [number],
    )
  ).rows;
  expect(rows.map((r) => [r.mime, r.scan_status, r.quarantined, r.source, r.author_type])).toEqual([
    ['audio/webm', 'pending', true, 'chat', 'client'],
    ['audio/ogg', 'pending', true, 'chat', 'client'],
    ['audio/mp4', 'pending', true, 'chat', 'client'],
  ]);
  expect(rows.map((r) => r.file_name)).toEqual([expect.stringMatching(/^voice-.+\.webm$/), expect.stringMatching(/^voice-.+\.ogg$/), expect.stringMatching(/^voice-.+\.m4a$/)]);
  expect(jobs.sent.filter((job) => job.name === 'attachment.scan')).toHaveLength(3);
  // Не тот тип, не звук по содержимому, пусто, больше предела: отказ без записи.
  await expect(visitorVoice(token, { mime: 'audio/mpeg', data: webm() })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(visitorVoice(token, { mime: 'audio/webm', data: ogg() })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(visitorVoice(token, { mime: 'audio/webm', data: Uint8Array.from(Buffer.from('<html><script>alert(1)</script>')) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(visitorVoice(token, { mime: 'audio/webm', data: new Uint8Array(0) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(visitorVoice(token, { mime: 'audio/webm', data: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, ...new Array(1_500_001).fill(1)]) })).rejects.toMatchObject({ code: 'too_large' });
  expect(jobs.sent.filter((job) => job.name === 'attachment.scan')).toHaveLength(3);
  // Обращение привязали: разговор завершён, голос не принимается.
  await bindTicket(staffCtx(f.care), { number, orgId: f.orgA.orgId });
  await expect(visitorVoice(token, { mime: 'audio/webm', data: webm() })).rejects.toMatchObject({ code: 'session_closed' });
});

test('VC1-4: точка входа голосового: токен Visitor, своё происхождение, тип звука в заголовке, предел тела', async () => {
  const token = await start();
  await visitorHandoff(token);
  const post = (body: Uint8Array, headers: Record<string, string>) => handleVisitorVoice(new Request(`${HUB}/api/chat/visitor-voice`, { method: 'POST', headers, body: new Blob([new Uint8Array(body)]) }));
  const own = { origin: HUB, 'sec-fetch-site': 'same-origin', 'content-type': 'audio/webm;codecs=opus', authorization: `Visitor ${token}` };
  expect((await post(webm(), own)).status).toBe(204);
  expect((await post(webm(), { ...own, authorization: '' })).status).toBe(401);
  expect((await post(webm(), { ...own, origin: 'https://evil.example' })).status).toBe(403);
  expect((await post(webm(), { ...own, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  expect((await post(webm(), { ...own, 'content-type': 'application/json' })).status).toBe(400);
  expect((await post(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, ...new Array(1_500_001).fill(1)]), own)).status).toBe(413);
  expect((await post(webm(), { ...own, authorization: 'Visitor nope' })).status).toBe(404);
});

test('одновременный повтор вопроса с тем же ключом: одна реплика посетителя и один ответ в ленте (HDH1, Б12)', async () => {
  const token = await start();
  const key = randomUUID();
  const send = () => visitorMessage(token, { text: 'Как выгрузить заказы?', clientKey: key }, { rateKey: `kb-answer:test:${randomUUID()}` });
  const [a, b] = await Promise.all([send(), send()]);
  expect(a.bot?.status).toBeDefined();
  expect(b.bot?.status).toBe(a.bot?.status);
  const turns = (await pools.root.query(`select turns from hdh_visitor_sessions order by created_on desc limit 1`)).rows[0].turns as { kind: string; key?: string }[];
  expect(turns.filter((t) => t.kind === 'visitor' && t.key === key)).toHaveLength(1);
  expect(turns.filter((t) => t.kind === 'bot')).toHaveLength(1);
});
