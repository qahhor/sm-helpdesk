import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { broadcastDraft, confirmBroadcast, listBroadcasts, prepareBroadcast } from '@/modules/hdp/api/broadcasts';
import { BROADCAST_GIVE_UP_AFTER_H, BROADCAST_MAX_ATTEMPTS, runBroadcastJob, runBroadcastTranslationJob, setBroadcastHookForTests, stuckBroadcastCount, sweepBroadcasts } from '@/modules/hdp/api/broadcast-jobs';
import { linkTicketToProblem } from '@/modules/hdp/api/links';
import { createProblem, saveProblemTranslation, setProblemShown } from '@/modules/hdp/api/problems';
import { collectOpsAlerts } from '@/worker/ops-watch';
import { staffCtx, staffWithRole } from './helpers/auth';
import { memoryBotPerTest } from './helpers/telegram';
import { asActor, pools, system } from './helpers/db';
import { countTx } from './helpers/tx';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Рассылка обновления и закрытие известной проблемы (ТЗ FR-KP-06, 07, 11.14, FR-NT-12, 14, T23; строка M5c 16.2
// "повторный запуск рассылки не создаёт дублей"; план M5c, задача 5, решения 17-21).

let f: Fixture;
let l2: ReturnType<typeof staffCtx>;
let jobs: MemoryJobQueue;
let problem: number;
memoryBotPerTest();

beforeEach(async () => {
  f = await seedTwoOrgs();
  l2 = staffCtx(await staffWithRole('agent_l2'));
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  ({ number: problem } = await createProblem(l2, { internalTitle: 'Накладные' }));
  await saveProblemTranslation(l2, { number: problem, locale: 'ru', publicTitle: 'Не проводятся накладные', publicBody: 'Исправляем.' });
  await setProblemShown(l2, { number: problem, shown: true });
  // Получатели: новое (ru), ждёт клиента (ru) у организации А, в работе (uz) у Б. Закрытое и объединённое не получат.
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer', client_waiting_since = null where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await pools.root.query(`update hdt_tickets set status = 'in_progress', locale = 'uz', client_waiting_since = now() where ticket_id = $1`, [f.tickets.bOrg.ticketId]);
  for (const t of [f.tickets.aOrg, f.tickets.aMine, f.tickets.bOrg, f.tickets.aPrivate]) await linkTicketToProblem(l2, { ticketNumber: t.number, problemNumber: problem });
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now() where ticket_id = $1`, [f.tickets.aPrivate.ticketId]);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
  setBroadcastHookForTests(null);
});

const UPDATE = 'Нашли причину. Исправление выйдет в версии 5.12.4.';
const messages = (broadcastId: string) =>
  pools.root.query(`select ticket_id, author_id, author_type, body, is_internal from hdt_ticket_messages where broadcast_id = $1 order by ticket_id`, [broadcastId]).then((r) => r.rows);
const mails = (template: string) =>
  pools.root.query(`select ticket_id, recipient_user_id, channel, payload from hdn_outbox where template = $1 order by ticket_id, channel`, [template]).then((r) => r.rows);
const ticket = (ticketId: string) => pools.root.query(`select * from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);

async function confirmed(kind: 'update' | 'closing' = 'update', body = UPDATE): Promise<string> {
  const { broadcastId } = await prepareBroadcast(l2, { number: problem, kind, body, locale: 'ru' });
  await confirmBroadcast(l2, { broadcastId, translations: { uz: 'Sababini topdik. Tuzatish 5.12.4 versiyasida chiqadi.' }, fallbackToOriginal: false });
  return broadcastId;
}

test('подготовка: число обращений, организаций и языки получателей; подтверждение без перевода и с находкой отклоняется', async () => {
  const prepared = await prepareBroadcast(l2, { number: problem, kind: 'update', body: UPDATE, locale: 'ru' });
  expect(prepared).toMatchObject({ recipients: 3, orgs: 2, locales: ['ru', 'uz'] });
  // Машинный перевод готовит задача; до принятия сотрудником клиенту он не уходит.
  const job = jobs.sent.find((j) => j.name === 'problems.translate' && j.data.broadcastId === prepared.broadcastId);
  expect(job?.data).toMatchObject({ broadcastId: prepared.broadcastId, locale: 'uz' });
  await runBroadcastTranslationJob(system, job!.data);
  expect((await broadcastDraft(l2, prepared.broadcastId))?.machine).toEqual({ uz: UPDATE });
  await expect(confirmBroadcast(l2, { broadcastId: prepared.broadcastId, translations: {}, fallbackToOriginal: false })).rejects.toMatchObject({ code: 'translation_required' });
  await expect(confirmBroadcast(l2, { broadcastId: prepared.broadcastId, translations: { uz: 'Qo‘ng‘iroq qiling +998 90 123-45-67' }, fallbackToOriginal: false })).rejects.toMatchObject({ code: 'text_findings' });
  // Название организации получателя в тексте: отказ на подготовке (T23).
  await expect(prepareBroadcast(l2, { number: problem, kind: 'update', body: 'У Globex всё исправлено', locale: 'ru' })).rejects.toMatchObject({ code: 'text_findings' });
  // Первая линия рассылку не делает.
  await expect(prepareBroadcast(staffCtx(f.l1), { number: problem, kind: 'update', body: UPDATE, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  // Без подтверждения ничего не отправлено.
  await runBroadcastJob(system, { broadcastId: prepared.broadcastId });
  expect(await messages(prepared.broadcastId)).toEqual([]);
});

// Свой предел: под нагрузкой полного прогона 28 с при пределе набора 30 с (план AU2, И3-4).
test('больше 5000 привязанных обращений: получатели и их языки не теряются за пределом карточки (MR9, решение 0504)', async () => {
  // 5000 закрытых копий новее открытых: прежний выбор "5000 новых" оставлял рассылку без получателей.
  const { rows } = await pools.root.query(`select known_problem_id from hdt_tickets where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into hdt_tickets select (jsonb_populate_record(null::hdt_tickets, to_jsonb(t) || jsonb_build_object(
         'ticket_id', gen_random_uuid(), 'number', (select max(number) from hdt_tickets) + g, 'status', 'closed', 'closed_on', now(),
         'client_key', null, 'created_on', now() + interval '1 day'))).*
       from hdt_tickets t, generate_series(1, 5000) g where t.ticket_id = $1`,
      [f.tickets.aOrg.ticketId],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  expect(rows[0].known_problem_id).not.toBeNull();
  const broadcastId = await confirmed();
  const { rows: draft } = await pools.root.query(`select cardinality(recipient_ids) as n from hdp_broadcasts where broadcast_id = $1`, [broadcastId]);
  expect(draft[0].n).toBe(3);
  await runBroadcastJob(system, { broadcastId });
  const sent = await messages(broadcastId);
  expect(sent).toHaveLength(3);
  // Язык получателя за пределом 5000 новых берётся верно: обращение Б получает узбекский текст.
  expect(sent.find((m) => m.ticket_id === f.tickets.bOrg.ticketId)?.body).toContain('Sababini topdik');
}, 120_000);

test('рассылка: по одному сообщению и письму каждому получателю даже при повторе и двух задачах одновременно', async () => {
  // Telegram привязан у автора обращений А: ему уходит и сообщение бота (FR-NT-14).
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on) values ($1, 'telegram', '777101', '@a', 'linked', now())`, [f.aUser.userId]);
  const broadcastId = await confirmed();
  // Обращение, привязанное после подтверждения, рассылку не получает.
  await linkTicketToProblem(l2, { ticketNumber: f.tickets.bPrivate.number, problemNumber: problem });
  await Promise.all([runBroadcastJob(system, { broadcastId }), runBroadcastJob(system, { broadcastId })]);
  await runBroadcastJob(system, { broadcastId });
  const sent = await messages(broadcastId);
  expect(sent.map((m) => m.ticket_id).sort()).toEqual([f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId, f.tickets.bOrg.ticketId].sort());
  for (const m of sent) expect(m).toMatchObject({ author_id: l2.user.id, author_type: 'staff', is_internal: false });
  // Сообщение собрано только из текста рассылки на языке обращения (T23): у Б узбекский текст, без данных А.
  expect(sent.find((m) => m.ticket_id === f.tickets.bOrg.ticketId)?.body).toBe('Sababini topdik. Tuzatish 5.12.4 versiyasida chiqadi.');
  expect(sent.find((m) => m.ticket_id === f.tickets.aOrg.ticketId)?.body).toBe(UPDATE);
  for (const m of sent) expect(m.body).not.toMatch(/ACME|Globex|Отчёт А|Секрет Б/);
  const letters = (await mails('problem_update')).filter((m) => m.channel === 'email');
  // Письмо автору каждого обращения: одно на получателя и обращение.
  const keys = letters.map((m) => `${m.ticket_id}:${m.recipient_user_id}`);
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(letters.map((m) => m.ticket_id))).toEqual(new Set([f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId, f.tickets.bOrg.ticketId]));
  expect(letters[0]!.payload).toMatchObject({ template: 'problem_update', problemRef: `KP-${problem}` });
  // Сообщение бота уходит только тем, у кого Telegram привязан и включён: автору обращений А, не автору Б.
  const bot = (await mails('problem_update')).filter((m) => m.channel === 'telegram');
  expect(new Set(bot.map((m) => m.recipient_user_id))).toEqual(new Set([f.aUser.userId]));
  const [row] = await listBroadcasts(l2, problem);
  expect(row).toMatchObject({ broadcastId, kind: 'update', status: 'done', recipientsCount: 3, orgCount: 2, deliveredCount: 3 });
});

test('сбой на одном получателе: остальные получают сразу, рассылка остаётся незавершённой, повтор доставляет без дублей', async () => {
  const broadcastId = await confirmed();
  let calls = 0;
  setBroadcastHookForTests(() => {
    calls += 1;
    if (calls === 2) throw new Error('сбой посреди рассылки');
  });
  // Отказ одного обращения не отнимает сообщение у остальных (проверка качества, Q1): двое из трёх получили.
  await expect(runBroadcastJob(system, { broadcastId })).rejects.toThrow('сбой посреди рассылки');
  expect(calls).toBe(3);
  expect(await messages(broadcastId)).toHaveLength(2);
  expect((await pools.root.query(`select status from hdp_broadcasts where broadcast_id = $1`, [broadcastId])).rows[0].status).toBe('sending');
  setBroadcastHookForTests(null);
  await runBroadcastJob(system, { broadcastId });
  expect(await messages(broadcastId)).toHaveLength(3);
  expect((await pools.root.query(`select status, delivered_count from hdp_broadcasts where broadcast_id = $1`, [broadcastId])).rows[0]).toEqual({ status: 'done', delivered_count: 3 });
  const first = (await messages(broadcastId))[0]!.ticket_id;
  const firstLetters = (await mails('problem_update')).filter((m) => m.channel === 'email' && m.ticket_id === first);
  expect(new Set(firstLetters.map((m) => m.recipient_user_id)).size).toBe(firstLetters.length);
});

test('обход: подтверждённая рассылка без задачи ставится снова через 10 минут, через 30 минут идёт сигнал дежурным', async () => {
  const broadcastId = await confirmed();
  const now = new Date();
  // Свежая рассылка: её задача ещё может идти, обход не трогает.
  jobs.sent.length = 0;
  expect(await sweepBroadcasts(system, now)).toEqual({ requeued: 0 });
  expect(await stuckBroadcastCount(system, now)).toBe(0);
  // Постановка задачи потерялась (сбой между транзакцией подтверждения и очередью): рассылка висит queued.
  // Подтверждённую рассылку триггер менять не даёт: сдвигается время обхода.
  const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  expect(await sweepBroadcasts(system, later(11))).toEqual({ requeued: 1 });
  expect(jobs.sent.filter((j) => j.name === 'problems.broadcast').map((j) => j.data)).toEqual([{ broadcastId }]);
  expect(await stuckBroadcastCount(system, later(11))).toBe(0);
  expect(await stuckBroadcastCount(system, later(31))).toBe(1);
  expect((await collectOpsAlerts(system, later(31), { searchWriter: null })).filter((a) => a.code === 'broadcast_stuck')).toEqual([{ code: 'broadcast_stuck', count: 1 }]);
  // Доставленная рассылка и черновик не считаются.
  await runBroadcastJob(system, { broadcastId });
  expect(await sweepBroadcasts(system, later(31))).toEqual({ requeued: 0 });
  expect(await stuckBroadcastCount(system, later(31))).toBe(0);
});

test('получатель падает постоянно: повтор не трогает уже доставленных, обход ставит рассылку всё реже (проверка, B8)', async () => {
  const broadcastId = await confirmed();
  const bad = [f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId, f.tickets.bOrg.ticketId].sort()[1]!;
  // Одно обращение падает всегда: его строку база отклоняет (ошибка в данных).
  await pools.root.query(`alter table hdt_ticket_messages add constraint b8_block check (broadcast_id is null or ticket_id <> '${bad}') not valid`);
  try {
    await expect(runBroadcastJob(system, { broadcastId })).rejects.toThrow();
    expect(await messages(broadcastId)).toHaveLength(2);
    // Повтор: до доставки доходит только упавшее обращение, снимки получателей доставленных не читаются.
    let attempts = 0;
    setBroadcastHookForTests(() => {
      attempts += 1;
    });
    const again = await countTx(() => runBroadcastJob(system, { broadcastId }).catch(() => 'failed'));
    expect(again.result).toBe('failed');
    expect(attempts).toBe(1);
    // Снимок одного обращения: роли, привязки Telegram, учётные записи Smartup для push (план MOB1) и название организации.
    expect(again.auth).toBe(4);
    expect(await messages(broadcastId)).toHaveLength(2);
  } finally {
    await pools.root.query(`alter table hdt_ticket_messages drop constraint b8_block`);
  }
  // Обход: первый час после подтверждения каждую минуту, до суток раз в 10 минут, дальше раз в час.
  const confirmedOn = new Date((await pools.root.query(`select confirmed_on from hdp_broadcasts where broadcast_id = $1`, [broadcastId])).rows[0].confirmed_on as string);
  const requeues = async (fromMin: number, minutes: number) => {
    let n = 0;
    for (let i = 0; i < minutes; i++) n += (await sweepBroadcasts(system, new Date(confirmedOn.getTime() + (fromMin + i) * 60_000 + 5_000))).requeued;
    return n;
  };
  expect(await requeues(20, 10)).toBe(10);
  expect(await requeues(3 * 60, 30)).toBe(3);
  expect(await requeues(3 * 24 * 60, 120)).toBe(2);
  // Причина устранена: очередной запуск доставляет оставшемуся и завершает рассылку.
  setBroadcastHookForTests(null);
  await runBroadcastJob(system, { broadcastId });
  expect((await pools.root.query(`select status, delivered_count from hdp_broadcasts where broadcast_id = $1`, [broadcastId])).rows[0]).toEqual({ status: 'done', delivered_count: 3 });
});

test('предел попыток: после 24 запусков и 48 часов рассылка доставлена частично, дальше не ставится, сигнала нет (решение 0173)', async () => {
  const broadcastId = await confirmed();
  const bad = [f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId, f.tickets.bOrg.ticketId].sort()[1]!;
  const state = () => pools.root.query(`select status, delivered_count, failed_count, attempt_count, sent_on is not null as sent from hdp_broadcasts where broadcast_id = $1`, [broadcastId]).then((r) => r.rows[0]);
  const confirmedOn = new Date((await pools.root.query(`select confirmed_on from hdp_broadcasts where broadcast_id = $1`, [broadcastId])).rows[0].confirmed_on as string);
  const at = (hours: number) => new Date(confirmedOn.getTime() + hours * 3_600_000);
  await pools.root.query(`alter table hdt_ticket_messages add constraint b8_block check (broadcast_id is null or ticket_id <> '${bad}') not valid`);
  try {
    // Первый запуск только через 49 часов (обработчик стоял): одной попытки мало, рассылка остаётся sending.
    await expect(runBroadcastJob(system, { broadcastId }, at(49))).rejects.toThrow();
    expect(await state()).toMatchObject({ status: 'sending', delivered_count: 0, attempt_count: 1 });
    // Частые повторы первого часа: попыток 24, но 48 часов не прошло, рассылка остаётся sending.
    for (let i = 0; i < BROADCAST_MAX_ATTEMPTS - 1; i++) await expect(runBroadcastJob(system, { broadcastId }, at(1))).rejects.toThrow();
    expect(await state()).toMatchObject({ status: 'sending', attempt_count: BROADCAST_MAX_ATTEMPTS });
    // Оба предела пройдены: конечное состояние partial с числом доставленных и недоставленных, задача не падает.
    await expect(runBroadcastJob(system, { broadcastId }, at(BROADCAST_GIVE_UP_AFTER_H + 1))).resolves.toMatchObject({ delivered: 0, failed: 1 });
    expect(await state()).toEqual({ status: 'partial', delivered_count: 2, failed_count: 1, attempt_count: BROADCAST_MAX_ATTEMPTS + 1, sent: true });
  } finally {
    await pools.root.query(`alter table hdt_ticket_messages drop constraint b8_block`);
  }
  // Запись в журнал той же транзакцией: числа, без текста и без обращений.
  const audit = (await pools.root.query(`select object_type, diff from hdc_audit_log where action = 'problem.broadcast_partial'`)).rows;
  expect(audit).toEqual([{ object_type: 'problem', diff: { number: problem, kind: 'update', recipients: 3, delivered: 2, failed: 1, attempts: BROADCAST_MAX_ATTEMPTS + 1 } }]);
  // Причина устранена, но рассылка конечна: запуск ничего не доставляет и не меняет.
  await expect(runBroadcastJob(system, { broadcastId }, at(60))).resolves.toMatchObject({ delivered: 0 });
  expect(await messages(broadcastId)).toHaveLength(2);
  expect(await state()).toMatchObject({ status: 'partial', attempt_count: BROADCAST_MAX_ATTEMPTS + 1 });
  // Обход её не ставит, сигнал broadcast_stuck не повторяется.
  jobs.sent.length = 0;
  for (let i = 0; i < 120; i++) await sweepBroadcasts(system, new Date(at(72).getTime() + i * 60_000 + 5_000));
  expect(jobs.sent.filter((j) => j.name === 'problems.broadcast')).toEqual([]);
  expect(await stuckBroadcastCount(system, at(72))).toBe(0);
  expect((await collectOpsAlerts(system, at(72), { searchWriter: null })).filter((a) => a.code === 'broadcast_stuck')).toEqual([]);
  // Сотрудник видит состояние и число недоставленных.
  const [row] = await listBroadcasts(l2, problem);
  expect(row).toMatchObject({ broadcastId, status: 'partial', recipientsCount: 3, deliveredCount: 2, failedCount: 1 });
  // База не выпускает рассылку из конечного состояния.
  await expect(asActor(pools.app, system, (c) => c.query(`update hdp_broadcasts set status = 'sending' where broadcast_id = $1`, [broadcastId]))).rejects.toThrow();
});

test('сообщение рассылки останавливает срок первого ответа и снимает "клиент ждёт", исполнитель и статус прежние', async () => {
  const before = await ticket(f.tickets.bOrg.ticketId);
  const broadcastId = await confirmed();
  await runBroadcastJob(system, { broadcastId });
  const after = await ticket(f.tickets.bOrg.ticketId);
  expect(after.first_responded_on).not.toBeNull();
  expect(after.client_waiting_since).toBeNull();
  expect(after).toMatchObject({ status: before.status, assignee_id: before.assignee_id, queue: before.queue });
  // Обращение, закрытое во время рассылки, сообщения не получает.
  const second = await confirmed('update', 'Ещё одно обновление.');
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now() where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await runBroadcastJob(system, { broadcastId: second });
  expect((await messages(second)).map((m) => m.ticket_id)).not.toContain(f.tickets.aMine.ticketId);
});

test('закрытие: итоговое сообщение и переход в "Решено" разрешёнными переходами с журналом; закрытое и объединённое не трогаются', async () => {
  await pools.root.query(`update hdt_tickets set merged_into_id = $2 where ticket_id = $1`, [f.tickets.aMine.ticketId, f.tickets.aOrg.ticketId]);
  const { broadcastId } = await prepareBroadcast(l2, { number: problem, kind: 'closing', body: 'Исправлено в версии 5.12.4.', locale: 'ru' });
  await confirmBroadcast(l2, { broadcastId, translations: { uz: '5.12.4 versiyada tuzatildi.' }, fallbackToOriginal: false });
  // Проблема закрыта в транзакции подтверждения, сигнатуры не активны.
  expect((await pools.root.query(`select status from hdp_problems where number = $1`, [problem])).rows[0].status).toBe('closed');
  await runBroadcastJob(system, { broadcastId });
  const fresh = await ticket(f.tickets.aOrg.ticketId);
  expect(fresh).toMatchObject({ status: 'resolved', resolution_type: 'solved' });
  // "Новое" прошло через "В работе": два события статуса.
  const statusEvents = (await pools.root.query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'status' order by event_id`, [f.tickets.aOrg.ticketId])).rows.map((r) => `${r.payload.from}>${r.payload.to}`);
  expect(statusEvents).toEqual(['new>in_progress', 'in_progress>resolved']);
  // Каждый переход порождает событие предметной области (проверка качества, Q14): правила автоматизации и вебхуки
  // узнают о решении обращения рассылкой так же, как о решении сотрудником.
  const domain = (await pools.root.query(`select payload from hdc_domain_events where ticket_id = $1 and kind = 'status_changed' order by event_id`, [f.tickets.aOrg.ticketId])).rows.map((r) => `${r.payload.from}>${r.payload.to}`);
  expect(domain).toEqual(['new>in_progress', 'in_progress>resolved']);
  expect((await ticket(f.tickets.bOrg.ticketId)).status).toBe('resolved');
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'ticket.status_changed' and object_id = $1`, [f.tickets.aOrg.ticketId])).rows[0].n).toBe(2);
  // Объединённое и закрытое не получили ни сообщения, ни перехода.
  expect((await messages(broadcastId)).map((m) => m.ticket_id).sort()).toEqual([f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId].sort());
  expect((await ticket(f.tickets.aMine.ticketId)).status).toBe('waiting_customer');
  expect((await ticket(f.tickets.aPrivate.ticketId)).status).toBe('closed');
});

test('рассылки текстом на языке оригинала одним флажком; клиент не читает рассылок', async () => {
  const { broadcastId } = await prepareBroadcast(l2, { number: problem, kind: 'update', body: UPDATE, locale: 'ru' });
  await confirmBroadcast(l2, { broadcastId, translations: {}, fallbackToOriginal: true });
  await runBroadcastJob(system, { broadcastId });
  expect((await messages(broadcastId)).find((m) => m.ticket_id === f.tickets.bOrg.ticketId)?.body).toBe(UPDATE);
  for (const actor of [f.aUser.actor, f.bAdmin.actor]) expect((await asActor(pools.app, actor, (c) => c.query(`select 1 from hdp_broadcasts`))).rows).toEqual([]);
});

test('закрытие без открытых привязанных обращений закрывает проблему с журналом; обновление без получателей отклоняется', async () => {
  const { number: empty } = await createProblem(l2, { internalTitle: 'Пустая проблема' });
  const update = await prepareBroadcast(l2, { number: empty, kind: 'update', body: UPDATE, locale: 'ru' });
  expect(update.recipients).toBe(0);
  await expect(confirmBroadcast(l2, { broadcastId: update.broadcastId, translations: {}, fallbackToOriginal: false })).rejects.toMatchObject({ code: 'no_recipients' });
  const { broadcastId } = await prepareBroadcast(l2, { number: empty, kind: 'closing', body: 'Исправлено в версии 5.12.4.', locale: 'ru' });
  await expect(confirmBroadcast(l2, { broadcastId, translations: {}, fallbackToOriginal: false })).resolves.toEqual({ recipients: 0 });
  const row = (await pools.root.query(`select problem_id, status, fixed_on from hdp_problems where number = $1`, [empty])).rows[0];
  expect(row.status).toBe('closed');
  const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'problem.status_changed' and object_id = $1`, [row.problem_id])).rows;
  expect(audit.map((a) => a.diff.to)).toContain('closed');
  await runBroadcastJob(system, { broadcastId });
  expect(await messages(broadcastId)).toEqual([]);
  const [history] = await listBroadcasts(l2, empty);
  expect(history).toMatchObject({ broadcastId, kind: 'closing', status: 'done', recipientsCount: 0 });
});

// План HDP1, Д, Б1: повторное "Подготовить" того же автора, проблемы и вида правит свой черновик. Тот же текст перевод
// не ставит снова; другой текст снимает машинные переводы и ставит их заново.
test('повторная подготовка правит свой черновик; перевод ставится заново только при другом тексте', async () => {
  const first = await prepareBroadcast(l2, { number: problem, kind: 'update', body: UPDATE, locale: 'ru' });
  const translateJobs = () => jobs.sent.filter((j) => j.name === 'problems.translate' && j.data.broadcastId === first.broadcastId);
  await runBroadcastTranslationJob(system, translateJobs()[0]!.data);
  expect((await broadcastDraft(l2, first.broadcastId))?.machine).toEqual({ uz: UPDATE });

  const same = await prepareBroadcast(l2, { number: problem, kind: 'update', body: UPDATE, locale: 'ru' });
  expect(same.broadcastId).toBe(first.broadcastId);
  expect(translateJobs()).toHaveLength(1);
  expect((await broadcastDraft(l2, first.broadcastId))?.machine).toEqual({ uz: UPDATE });

  const changed = await prepareBroadcast(l2, { number: problem, kind: 'update', body: 'Исправление выйдет завтра.', locale: 'ru' });
  expect(changed.broadcastId).toBe(first.broadcastId);
  expect(translateJobs()).toHaveLength(2);
  expect(await broadcastDraft(l2, first.broadcastId)).toMatchObject({ body: 'Исправление выйдет завтра.', machine: {} });
  expect((await pools.root.query(`select count(*)::int as n from hdp_broadcasts where problem_id = (select problem_id from hdp_problems where number = $1)`, [problem])).rows[0].n).toBe(1);

  // Другой вид и другой автор: свои черновики.
  const closing = await prepareBroadcast(l2, { number: problem, kind: 'closing', body: 'Исправлено.', locale: 'ru' });
  expect(closing.broadcastId).not.toBe(first.broadcastId);
  const other = await prepareBroadcast(staffCtx(await staffWithRole('agent_l2')), { number: problem, kind: 'update', body: UPDATE, locale: 'ru' });
  expect(other.broadcastId).not.toBe(first.broadcastId);
  // Подтверждённый черновик больше не правится: новая подготовка даёт новый.
  await confirmBroadcast(l2, { broadcastId: first.broadcastId, translations: { uz: 'Ertaga.' }, fallbackToOriginal: false });
  expect((await prepareBroadcast(l2, { number: problem, kind: 'update', body: UPDATE, locale: 'ru' })).broadcastId).not.toBe(first.broadcastId);
});
