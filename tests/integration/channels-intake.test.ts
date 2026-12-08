import { expect, test } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { putTestChannelFile, TEST_CHANNEL_SECRET } from '@/modules/hdh/testing';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { ensureOrg, verifiedClientFixture } from './helpers/auth';
import { ageTickets, CHANNEL_SYSTEM, channelsPerTest, deliver, event, linkTestIdentity, outboxOf, post, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';

// Веха C0, поток А: приём событий каналов (ТЗ 19.6, CH-10, CH-12, CH-13, CH-14, CH-18, CH-20; C-T1, C-T2, C-T7, C-T9,
// C-T17; строки изоляции C-I3, C-I4). Канал: заглушка test.

const box = channelsPerTest();

const inboundRows = (accountId: string) => pools.root.query(`select inbound_id, result, processed_on from hdh_inbound where account_id = $1`, [accountId]).then((r) => r.rows);
const messagesOf = (ticketId: string) =>
  pools.root.query(`select body, source, author_type from hdt_ticket_messages where ticket_id = $1 order by created_on`, [ticketId]).then((r) => r.rows);
const notices = async (accountId: string, chat: string) => (await outboxOf(accountId, chat)).filter((o) => o.template === 'channel_notice').map((o) => o.payload.notice);

async function linkedClient(): Promise<{ userId: string; orgId: string; chat: string }> {
  const orgId = await ensureOrg('Клиент канала');
  const user = await verifiedClientFixture(`${uid('ch')}@example.uz`, { orgId });
  const chat = uid('chat');
  await linkTestIdentity(user.userId, chat);
  return { userId: user.userId, orgId, chat };
}

test('вебхук без секрета, с чужим секретом, с неизвестным ключом, с большим телом или не событием отвечает 404 и ничего не пишет (C-T1)', async () => {
  const account = await testAccount();
  const raw = event({ chat: uid('chat'), text: 'привет' });
  const answers = [
    await post(account.key, raw, {}),
    await post(account.key, raw, { 'x-hub-test-secret': `${TEST_CHANNEL_SECRET}x` }),
    await post('x'.repeat(43), raw),
    await post(account.key, 'не json'),
    await post(account.key, { what: 'ever' }),
    await post(account.key, { ...raw, text: 'я'.repeat(140_000) }),
  ];
  expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404]);
  expect(await Promise.all(answers.map((r) => r.text()))).toEqual(['', '', '', '', '', '']);
  expect(await inboundRows(account.accountId)).toEqual([]);
  expect(box.jobs.sent.filter((j) => j.name === 'channel.inbound')).toEqual([]);
});

test('двойная доставка и повтор задачи дают одну строку события и одно обращение (CH-13, C-T2)', async () => {
  const account = await testAccount();
  const chat = uid('chat');
  const raw = event({ chat, text: 'Не печатается чек' });
  expect((await post(account.key, raw)).status).toBe(200);
  expect((await post(account.key, raw)).status).toBe(200);
  const rows = await inboundRows(account.accountId);
  expect(rows).toHaveLength(1);
  // Повтор ещё не разобранного события ставит задачу снова (ключ задачи один на событие), строка одна.
  expect(new Set(box.jobs.sent.filter((j) => j.name === 'channel.inbound').map((j) => j.data.inboundId))).toEqual(new Set([rows[0].inbound_id]));
  expect(await processInbound(CHANNEL_SYSTEM, rows[0].inbound_id)).toBe('message');
  expect(await processInbound(CHANNEL_SYSTEM, rows[0].inbound_id)).toBe('message');
  expect(await ticketsOfThread(account.accountId, chat)).toHaveLength(1);
});

test('событие старше суток не разбирается (C-T2)', async () => {
  const account = await testAccount();
  const chat = uid('chat');
  const { result } = await deliver(account, { chat, text: 'старое', at: new Date(Date.now() - 25 * 3600_000) });
  expect(result).toBe('stale');
  expect(await ticketsOfThread(account.accountId, chat)).toEqual([]);
});

test('неопознанный отправитель: обращение в "Неопознанных", личное, ему только номер без ссылки, AI не запускается (CH-14)', async () => {
  const account = await testAccount();
  const chat = uid('chat');
  expect((await deliver(account, { chat, name: 'Дилшод', text: 'Не печатается чек после обновления' })).result).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, chat);
  expect(ticket).toMatchObject({ org_id: SERVICE_ORG_ID, visibility: 'private', source: 'test' });
  const identity = (await pools.root.query(`select verified, kind from hdu_contact_identities where user_id = $1`, [ticket.author_id])).rows;
  expect(identity).toEqual([{ verified: 'none', kind: 'test' }]);
  const [ack] = await outboxOf(account.accountId, chat);
  expect(ack?.payload).toEqual({ template: 'channel_notice', notice: 'created_guest', number: ticket.number });
  expect(box.jobs.sent.some((j) => j.name === 'ai.first_line')).toBe(false);
});

test('привязанный клиент: обращение в его организации с видимостью "организация", сроки SLA и общий путь создания (CH-10)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Отчёт по складу пустой' });
  const [ticket] = await ticketsOfThread(account.accountId, client.chat);
  expect(ticket).toMatchObject({ org_id: client.orgId, visibility: 'org', source: 'test', author_id: client.userId, sender_unconfirmed: false });
  expect(ticket.first_response_due_on).not.toBeNull();
  const created = (await pools.root.query(`select kind, payload from hdc_domain_events where ticket_id = $1 and kind = 'ticket_created'`, [ticket.ticket_id])).rows;
  expect(created).toEqual([{ kind: 'ticket_created', payload: expect.objectContaining({ source: 'test' }) }]);
  expect((await outboxOf(account.accountId, client.chat))[0]?.payload).toMatchObject({ notice: 'created', number: ticket.number });
});

test('выбор обращения: одно открытое с активностью за сутки получает сообщение, ответ на сообщение обращения идёт в него (CH-12, правила 1 и 3)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Первое сообщение', messageId: 'm-1' });
  await deliver(account, { chat: client.chat, text: 'Уточнение к первому' });
  const tickets = await ticketsOfThread(account.accountId, client.chat);
  expect(tickets).toHaveLength(1);
  expect((await messagesOf(tickets[0].ticket_id)).map((m) => [m.body, m.source, m.author_type])).toEqual([['Уточнение к первому', 'test', 'client']]);
  // Ответ на исходное сообщение обращения находит обращение, даже если обращений в диалоге уже два.
  await ageTickets([tickets[0].ticket_id]);
  await deliver(account, { chat: client.chat, text: 'Ответ на первое', replyTo: 'm-1' });
  expect((await messagesOf(tickets[0].ticket_id)).map((m) => m.body)).toEqual(['Уточнение к первому', 'Ответ на первое']);
});

test('19.20 нарушенный порядок: ответ клиента на сообщение, которого портал не видел, не теряется и идёт по правилам выбора обращения', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  // Ответ пришёл раньше исходного сообщения (или исходное не дошло вовсе): обращения ещё нет, создаётся новое.
  const early = await deliver(account, { chat: client.chat, text: 'Ответ на сообщение, которого нет', replyTo: 'm-never-seen' });
  expect(early.result).toBe('message');
  const [ticket, ...rest] = await ticketsOfThread(account.accountId, client.chat);
  expect(rest).toEqual([]);
  expect(ticket).toMatchObject({ org_id: client.orgId, author_id: client.userId });
  expect((await pools.root.query(`select description from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].description).toBe('Ответ на сообщение, которого нет');
  // Исходное сообщение доходит позже: одно открытое обращение с активностью за сутки получает его (правило 1).
  expect((await deliver(account, { chat: client.chat, text: 'Исходное сообщение', messageId: 'm-never-seen' })).result).toBe('message');
  expect(await ticketsOfThread(account.accountId, client.chat)).toHaveLength(1);
  expect((await messagesOf(ticket.ticket_id)).map((m) => m.body)).toEqual(['Исходное сообщение']);
  // Ещё один ответ на неизвестное сообщение при открытом обращении без активности: бот спрашивает (правило 3а), сообщение ждёт выбора.
  await ageTickets([ticket.ticket_id]);
  expect((await deliver(account, { chat: client.chat, text: 'Ответ на другое неизвестное', replyTo: 'm-other' })).result).toBe('awaiting_choice');
  expect((await deliver(account, { chat: client.chat, button: `t:${ticket.number}` })).result).toBe('button');
  expect((await messagesOf(ticket.ticket_id)).map((m) => m.body)).toEqual(['Исходное сообщение', 'Ответ на другое неизвестное']);
});

test('выбор обращения: несколько открытых, бот спрашивает кнопками, нажатие кладёт сообщение в выбранное, "Новый вопрос" создаёт новое (CH-12, правило 5)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Вопрос про склад' });
  const [first] = await ticketsOfThread(account.accountId, client.chat);
  await ageTickets([first.ticket_id]);
  // Одно открытое без активности дольше суток: вопрос "это по обращению?" (правило 3а).
  const asked = await deliver(account, { chat: client.chat, text: 'А ещё вопрос' });
  expect(asked.result).toBe('awaiting_choice');
  const ask = (await outboxOf(account.accountId, client.chat)).at(-1);
  expect(ask?.payload).toMatchObject({ notice: 'ask', tickets: [{ number: first.number, title: 'Вопрос про склад' }] });
  expect((await deliver(account, { chat: client.chat, button: 't:new' })).result).toBe('button');
  const tickets = await ticketsOfThread(account.accountId, client.chat);
  expect(tickets).toHaveLength(2);
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [asked.inboundId])).rows[0].result).toBe('message');
  // Два открытых: следующее сообщение снова спрашивает, кнопка с номером кладёт его в первое.
  await ageTickets(tickets.map((t) => t.ticket_id));
  expect((await deliver(account, { chat: client.chat, text: 'К первому' })).result).toBe('awaiting_choice');
  expect((await deliver(account, { chat: client.chat, button: `t:${first.number}` })).result).toBe('button');
  expect((await messagesOf(first.ticket_id)).map((m) => m.body)).toEqual(['К первому']);
  // Кнопка без ожидающего сообщения: "выбор устарел", ничего не создаётся.
  expect((await deliver(account, { chat: client.chat, button: `t:${first.number}` })).result).toBe('button');
  expect(await notices(account.accountId, client.chat)).toContain('choice_expired');
});

test('кнопкой нельзя выбрать чужое обращение (C-I4)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  const other = await linkedClient();
  await deliver(account, { chat: other.chat, text: 'Чужое обращение' });
  const [foreign] = await ticketsOfThread(account.accountId, other.chat);
  await deliver(account, { chat: client.chat, text: 'Своё' });
  const [own] = await ticketsOfThread(account.accountId, client.chat);
  await ageTickets([own.ticket_id]);
  expect((await deliver(account, { chat: client.chat, text: 'Подкинуть в чужое' })).result).toBe('awaiting_choice');
  expect((await deliver(account, { chat: client.chat, button: `t:${foreign.number}` })).result).toBe('button');
  expect(await messagesOf(foreign.ticket_id)).toEqual([]);
});

test('команды: "мои обращения" показывает только свои, опознанный по номеру не видит обращений коллег (C-I3)', async () => {
  const account = await testAccount();
  const orgId = await ensureOrg('Организация с коллегами');
  const colleague = await verifiedClientFixture(`${uid('col')}@example.uz`, { orgId });
  const byPhone = await verifiedClientFixture(`${uid('ph')}@example.uz`, { orgId });
  const colleagueChat = uid('chat');
  const phoneChat = uid('chat');
  await linkTestIdentity(colleague.userId, colleagueChat);
  await linkTestIdentity(byPhone.userId, phoneChat, 'phone_match');
  await deliver(account, { chat: colleagueChat, text: 'Обращение коллеги' });
  const [colleagueTicket] = await ticketsOfThread(account.accountId, colleagueChat);
  await deliver(account, { chat: phoneChat, text: 'Моё обращение' });
  const [own] = await ticketsOfThread(account.accountId, phoneChat);
  expect(own).toMatchObject({ org_id: orgId, visibility: 'private', sender_unconfirmed: true });
  expect((await deliver(account, { chat: phoneChat, command: { name: 'my' } })).result).toBe('command');
  const my = (await outboxOf(account.accountId, phoneChat)).at(-1)?.payload;
  expect(my).toMatchObject({ notice: 'my', tickets: [{ number: own.number }] });
  await deliver(account, { chat: phoneChat, command: { name: 'status', arg: `SUP-${colleagueTicket.number}` } });
  expect((await outboxOf(account.accountId, phoneChat)).at(-1)?.payload).toEqual({ template: 'channel_notice', notice: 'not_found' });
});

test('команда "статус" от гостя с чужим номером отвечает так же, как несуществующий номер (C-I4)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Обращение клиента' });
  const [foreign] = await ticketsOfThread(account.accountId, client.chat);
  const guestChat = uid('chat');
  await deliver(account, { chat: guestChat, command: { name: 'status', arg: String(foreign.number) } });
  await deliver(account, { chat: guestChat, command: { name: 'status', arg: '999999999' } });
  const answers = (await outboxOf(account.accountId, guestChat)).map((o) => o.payload);
  expect(answers).toEqual([
    { template: 'channel_notice', notice: 'not_found' },
    { template: 'channel_notice', notice: 'not_found' },
  ]);
});

test('файл идёт в карантин и на проверку антивирусом, тип не из списка не принимается, файл больше предела канала получает ссылку на портал (CH-18, C-T17)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  putTestChannelFile('f-ok', new TextEncoder().encode('%PDF-1.4 тест'), 'application/pdf');
  await deliver(account, { chat: client.chat, text: 'Скан счёта', file: { id: 'f-ok', name: 'счёт.pdf', size: 20, mime: 'application/pdf' } });
  const [ticket] = await ticketsOfThread(account.accountId, client.chat);
  const files = (await pools.root.query(`select file_name, scan_status, storage_key from hdt_attachments where ticket_id = $1`, [ticket.ticket_id])).rows;
  expect(files).toEqual([{ file_name: 'счёт.pdf', scan_status: 'pending', storage_key: expect.stringMatching(/^quarantine\//) }]);
  expect(box.jobs.sent.filter((j) => j.name === 'attachment.scan')).toHaveLength(1);
  await deliver(account, { chat: client.chat, text: 'Ещё файл', file: { id: 'f-big', name: 'видео.pdf', size: 5 * 1024 * 1024, mime: 'application/pdf' } });
  await deliver(account, { chat: client.chat, file: { id: 'f-exe', name: 'setup.exe', size: 10, mime: 'application/x-msdownload' } });
  expect(await notices(account.accountId, client.chat)).toEqual(['created', 'file_too_large', 'file_rejected']);
  expect((await messagesOf(ticket.ticket_id)).map((m) => m.body)).toEqual(['Ещё файл']);
});

test('выключенный канал записывает событие, отвечает ссылкой на портал не чаще раза в час и не создаёт обращения (CH-20)', async () => {
  const account = await testAccount('disabled');
  const chat = uid('chat');
  expect((await deliver(account, { chat, text: 'Есть кто?' })).result).toBe('disabled');
  expect((await deliver(account, { chat, text: 'Ау' })).result).toBe('disabled');
  expect(await ticketsOfThread(account.accountId, chat)).toEqual([]);
  expect(await notices(account.accountId, chat)).toEqual(['disabled']);
});

test('сообщения сверх предела в минуту от одного отправителя не создают обращений (C-T9)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  const results: (string | null)[] = [];
  for (let i = 0; i < 31; i++) results.push((await deliver(account, { chat: client.chat, text: `Сообщение ${i}` })).result);
  expect(results.slice(0, 30).every((r) => r === 'message')).toBe(true);
  expect(results[30]).toBe('rate_limited');
});

test('группа без явного действия не обрабатывается (CH-25, до вехи C2)', async () => {
  const account = await testAccount();
  const chat = uid('group');
  expect((await deliver(account, { chat, kind: 'group', from: uid('member'), text: 'Обсуждаем в группе' })).result).toBe('ignored');
  expect(await ticketsOfThread(account.accountId, chat)).toEqual([]);
});

test('ночная очистка удаляет сырые события старше 30 дней (C-T7)', async () => {
  const { cleanupInbound } = await import('@/modules/hdh/api/jobs');
  const account = await testAccount();
  const { inboundId } = await deliver(account, { chat: uid('chat'), text: 'старое событие' });
  await pools.root.query(`update hdh_inbound set received_on = now() - interval '31 days' where inbound_id = $1`, [inboundId]);
  expect(await cleanupInbound(CHANNEL_SYSTEM, new Date())).toBeGreaterThanOrEqual(1);
  expect((await pools.root.query(`select 1 from hdh_inbound where inbound_id = $1`, [inboundId])).rows).toEqual([]);
});

test('одна кнопка разбирает все ждущие сообщения диалога по порядку, кнопка чужого вопроса не применяется (проверка C0)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Первое обращение' });
  await deliver(account, { chat: client.chat, text: 'Второе обращение', at: new Date() });
  const created = await ticketsOfThread(account.accountId, client.chat);
  expect(created).toHaveLength(1);
  await ageTickets(created.map((t) => t.ticket_id));
  const first = await deliver(account, { chat: client.chat, text: 'Раз' });
  await deliver(account, { chat: client.chat, text: 'Два' });
  await deliver(account, { chat: client.chat, text: 'Три' });
  // Вопрос задан один раз, следующие сообщения присоединились к ожиданию.
  expect(await notices(account.accountId, client.chat)).toEqual(['created', 'ask']);
  const ask = (await outboxOf(account.accountId, client.chat)).at(-1)?.payload as { anchor: string };
  expect(ask.anchor).toBe(first.inboundId);
  expect((await deliver(account, { chat: client.chat, button: `t:new:00000000-0000-7000-8000-00000000abcd` })).result).toBe('button');
  expect((await notices(account.accountId, client.chat)).at(-1)).toBe('choice_expired');
  expect((await deliver(account, { chat: client.chat, button: `t:new:${ask.anchor}` })).result).toBe('button');
  const tickets = await ticketsOfThread(account.accountId, client.chat);
  expect(tickets).toHaveLength(2);
  const fresh = tickets[1]!;
  expect((await messagesOf(fresh.ticket_id)).map((m) => m.body)).toEqual(['Два', 'Три']);
  const description = (await pools.root.query(`select description from hdt_tickets where ticket_id = $1`, [fresh.ticket_id])).rows[0].description;
  expect(description).toBe('Раз');
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound where account_id = $1 and result = 'awaiting_choice'`, [account.accountId])).rows[0].n).toBe(0);
});

test('ожидание без ответа дольше суток становится новым обращением, а не пропадает (проверка C0)', async () => {
  const { resolveStalePending } = await import('@/modules/hdh/api/jobs');
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Старое обращение' });
  await ageTickets((await ticketsOfThread(account.accountId, client.chat)).map((t) => t.ticket_id));
  const waiting = await deliver(account, { chat: client.chat, text: 'Без ответа на вопрос' });
  expect(waiting.result).toBe('awaiting_choice');
  await pools.root.query(`update hdh_inbound set received_on = now() - interval '25 hours' where inbound_id = $1`, [waiting.inboundId]);
  expect(await resolveStalePending(CHANNEL_SYSTEM, new Date())).toBe(1);
  const tickets = await ticketsOfThread(account.accountId, client.chat);
  expect(tickets).toHaveLength(2);
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [waiting.inboundId])).rows[0].result).toBe('message');
});

test('исключённый из организации не дописывает в её обращение через канал (проверка C0, изоляция)', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  const otherOrg = await ensureOrg('Вторая организация');
  await pools.root.query(`insert into hdu_memberships (org_id, user_id, role, source) values ($1, $2, 'client_user', 'invite')`, [otherOrg, client.userId]);
  await deliver(account, { chat: client.chat, text: 'Обращение в первой организации', messageId: 'm-old' });
  const [old] = await ticketsOfThread(account.accountId, client.chat);
  expect(old.org_id).toBe(client.orgId);
  await pools.root.query(`update hdu_memberships set state = 'passive' where org_id = $1 and user_id = $2`, [client.orgId, client.userId]);
  await deliver(account, { chat: client.chat, text: 'Дописываю после исключения', replyTo: 'm-old' });
  expect(await messagesOf(old.ticket_id)).toEqual([]);
});

test('повтор неразобранного события снова ставит задачу, обход ставит зависшие (проверка C0)', async () => {
  const { requeueStaleInbound } = await import('@/modules/hdh/api/jobs');
  const account = await testAccount();
  const raw = event({ chat: uid('chat'), text: 'Задача потерялась' });
  expect((await post(account.key, raw)).status).toBe(200);
  expect((await post(account.key, raw)).status).toBe(200);
  expect(box.jobs.sent.filter((j) => j.name === 'channel.inbound')).toHaveLength(2);
  const [row] = await inboundRows(account.accountId);
  await pools.root.query(`update hdh_inbound set received_on = now() - interval '10 minutes' where inbound_id = $1`, [row.inbound_id]);
  expect(await requeueStaleInbound(CHANNEL_SYSTEM, new Date())).toBeGreaterThanOrEqual(1);
  expect(box.jobs.sent.filter((j) => j.name === 'channel.inbound' && j.data.inboundId === row.inbound_id).length).toBeGreaterThanOrEqual(3);
});
