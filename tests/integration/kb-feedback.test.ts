import { beforeEach, afterEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { recordSolutionFeedback } from '@/modules/hdk/api/client';
import { feedbackApply, handlePublicFeedback, recordClientFeedback, visitorHash } from '@/modules/hdk/api/feedback';
import { confirmVerified } from '@/modules/hdk/api/freshness';
import { publicFeedback } from '@/modules/hdk/api/public';
import { myTasks } from '@/modules/hdk/api/tasks';
import { addFeedbackTx, applyFeedbackTx } from '@/modules/hdk/core/feedback';
import { clientCtx, staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { audit, draft, type Draft, editPublished, type Member, member, publish } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Веха K3, задача В1 (KB-03 "Оценка статьи читателем: полезно или не полезно с причиной"; KB-62 "Владелец статьи
// получает задачу. Три плохие оценки за 30 дней ставят пометку"; ТЗ 18.8 kb_feedback "П и К: только добавление.
// Чтение: С"; решения 8 и 9 плана K3, решение 0232). Строку оценки добавляет читатель под своим актором, счётчики и
// порог считает система.

const SYSTEM = { type: 'system', job: 'kb.feedback_apply' } as const;
const VISITOR = { type: 'public' } as const;
const DAY = 24 * 60 * 60_000;
const hash = (n: number) => n.toString(16).padStart(64, '0');

let f: Fixture;
let moduleId: string;
let owner: Member;
let publisher: Member;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse-fb', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`delete from hdc_rate_limits`);
  owner = await member('agent_l1');
  publisher = await member('agent_l2');
});
afterEach(() => setJobQueueForTests(null));

/** Опубликованная статья: клиентская, публичная (аудиторию ставит суперпользователь, решения 0190 и 0199) или внутренняя. */
async function article(audience: 'clients' | 'public' | 'internal', title = 'Остаток не списывается'): Promise<Draft> {
  const d = await draft(owner, moduleId, audience === 'internal' ? 'internal' : 'clients', title);
  await publish(publisher, d, d.versionId);
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
  return d;
}

const rows = (articleId: string) =>
  pools.root
    .query(`select user_id, visitor_hash, helpful, reason, comment, version_id, locale, article_number::int as number, applied_on is not null as applied from hdk_feedback where article_id = $1 order by created_on`, [articleId])
    .then((r) => r.rows);
const counts = (articleId: string) => pools.root.query(`select helped_count, not_helped_count, needs_review_reason from hdk_articles where article_id = $1`, [articleId]).then((r) => r.rows[0]);
const notices = (kind: string) => pools.root.query(`select user_id, payload from hdn_notifications where kind = $1 order by created_on`, [kind]).then((r) => r.rows);
const bad = (number: number, n: number) => publicFeedback({ number, locale: 'ru', helpful: false, reason: 'outdated' }, { hash: hash(n), reader: hash(n) });

test('visitor adds a row only for a visible public copy', async () => {
  const d = await article('public');
  expect(await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) })).toEqual({ counted: true });
  expect(await rows(d.articleId)).toEqual([
    { user_id: null, visitor_hash: hash(1), helpful: true, reason: null, comment: null, version_id: d.versionId, locale: 'ru', number: d.number, applied: false },
  ]);
  // Копии на этом языке нет: голосовать не за что.
  await expect(publicFeedback({ number: d.number, locale: 'en', helpful: true }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'not_found' });
  await expect(publicFeedback({ number: 999_999, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'not_found' });
});

test('visitor cannot vote for a client article by number', async () => {
  const closed = await article('clients');
  const inner = await article('internal', 'Только для сотрудников');
  for (const d of [closed, inner]) {
    await expect(publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'not_found' });
    expect(await rows(d.articleId)).toEqual([]);
  }
  // Дверь посетителя в базе не открывается другому актору и не принимает чужого читателя.
  for (const actor of [f.aUser.actor, f.l1.actor, SYSTEM])
    await expect(asActor(pools.app, actor, (c) => c.query(`select app.kb_feedback_add_public($1, 'ru', true, null, $2)`, [closed.number, hash(2)]))).rejects.toThrow(/42501|только посетитель/);
  // Прямой вставки у посетителя нет, клиент не подставляет чужого пользователя и закрытую статью.
  const insert = (actor: Parameters<typeof asActor>[1], userId: string | null, d: Draft, visitor: string | null = null) =>
    asActor(pools.app, actor, (c) =>
      c.query(`insert into hdk_feedback (article_id, version_id, article_number, locale, user_id, visitor_hash, helpful) values ($1, $2, $3, 'ru', $4, $5, true)`, [d.articleId, d.versionId, d.number, userId, visitor]),
    );
  await expect(insert(VISITOR, null, closed, hash(3))).rejects.toThrow(/row-level security/);
  await expect(insert(f.aUser.actor, f.bUser.userId, closed)).rejects.toThrow(/row-level security/);
  await expect(insert(f.aUser.actor, f.aUser.userId, inner)).rejects.toThrow(/row-level security/);
  await expect(insert(f.aUser.actor, null, closed, hash(3))).rejects.toThrow(/row-level security/);
});

test('visitor and client cannot read feedback', async () => {
  const d = await article('public');
  await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) });
  await recordClientFeedback(await clientCtx(f.aUser), { number: d.number, locale: 'ru', helpful: false, reason: 'unclear', comment: 'Шаг 2 непонятен' });
  const read = (actor: Parameters<typeof asActor>[1]) => asActor(pools.app, actor, (c) => c.query(`select feedback_id from hdk_feedback`)).then((r) => r.rowCount);
  expect(await read(VISITOR)).toBe(0);
  expect(await read(f.aUser.actor)).toBe(0);
  expect(await read(f.bUser.actor)).toBe(0);
  // Сотрудник читает оценки статей пространств, где у него уровень 1; без уровня в пространстве ничего.
  expect(await read(owner.actor)).toBe(2);
  await pools.root.query(`delete from hdk_space_members where role = 'agent_l1'`);
  expect(await read(owner.actor)).toBe(0);
  // Строка не меняется и не удаляется никем, кроме отметки системы.
  for (const actor of [VISITOR, f.aUser.actor, publisher.actor]) {
    await expect(asActor(pools.app, actor, (c) => c.query(`update hdk_feedback set helpful = true`))).rejects.toThrow(/permission denied/);
    // Удаляет только ночная очистка системой (решение 0330): остальным политика не отдаёт ни одной строки.
    expect((await asActor(pools.app, actor, (c) => c.query(`delete from hdk_feedback`))).rowCount).toBe(0);
    expect((await asActor(pools.app, actor, (c) => c.query(`update hdk_feedback set applied_on = now()`))).rowCount).toBe(0);
  }
});

test('second vote for the same version is not counted', async () => {
  const d = await article('public');
  const client = await clientCtx(f.aUser);
  expect(await recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: true })).toEqual({ counted: true });
  expect(await recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: false, reason: 'unclear' })).toEqual({ counted: false });
  expect(await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) })).toEqual({ counted: true });
  expect(await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) })).toEqual({ counted: false });
  expect(await rows(d.articleId)).toHaveLength(2);
  // Другой читатель голосует сам за себя; новая версия статьи принимает голос того же читателя заново.
  expect(await recordClientFeedback(await clientCtx(f.bUser), { number: d.number, locale: 'ru', helpful: true })).toEqual({ counted: true });
  const c = await article('clients', 'Чек не печатается');
  expect(await recordClientFeedback(client, { number: c.number, locale: 'ru', helpful: true })).toEqual({ counted: true });
  await publish(publisher, c, await editPublished(publisher, c, 'Чек не печатается: шаги'));
  expect(await recordClientFeedback(client, { number: c.number, locale: 'ru', helpful: true })).toEqual({ counted: true });
  expect(await recordClientFeedback(client, { number: c.number, locale: 'ru', helpful: true })).toEqual({ counted: false });
  expect((await counts(c.articleId)).helped_count).toBe(2);
});

test('reason is required for a bad rating and refused for a good one', async () => {
  const d = await article('public');
  const client = await clientCtx(f.aUser);
  await expect(publicFeedback({ number: d.number, locale: 'ru', helpful: false }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(publicFeedback({ number: d.number, locale: 'ru', helpful: true, reason: 'outdated' }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(publicFeedback({ number: d.number, locale: 'ru', helpful: false, reason: 'boring' }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: false })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: true, reason: 'unclear' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await rows(d.articleId)).toEqual([]);
  // То же держит база: строка без причины и строка с причиной у хорошей оценки не вставляются и суперпользователем.
  const raw = (helpful: boolean, reason: string | null) =>
    pools.root.query(`insert into hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason) values ($1, $2, $3, 'ru', $4, $5, $6)`, [d.articleId, d.versionId, d.number, hash(9), helpful, reason]);
  await expect(raw(false, null)).rejects.toThrow(/hdk_feedback_c2/);
  await expect(raw(true, 'outdated')).rejects.toThrow(/hdk_feedback_c2/);
  await expect(raw(false, 'boring')).rejects.toThrow(/hdk_feedback_c2/);
  // Кнопка "Не помогло" этапа 1 причины не спрашивает: записывается причина "не помогло".
  await recordSolutionFeedback(client, { number: d.number, outcome: 'not_helped' });
  expect((await rows(d.articleId)).map((r) => [r.helpful, r.reason])).toEqual([[false, 'did_not_help']]);
});

test('comment from a visitor is refused', async () => {
  const d = await article('public');
  await expect(publicFeedback({ number: d.number, locale: 'ru', helpful: false, reason: 'unclear', comment: 'текст' }, { hash: hash(1), reader: hash(1) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(withActor(VISITOR, (tx) => addFeedbackTx(tx, { articleNumber: d.number, locale: 'ru', helpful: false, reason: 'unclear', comment: 'текст', visitorHash: hash(1) }))).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(
    pools.root.query(`insert into hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason, comment) values ($1, $2, $3, 'ru', $4, false, 'unclear', 'текст')`, [d.articleId, d.versionId, d.number, hash(1)]),
  ).rejects.toThrow(/hdk_feedback_c3/);
  // Клиент пишет до 500 знаков.
  const client = await clientCtx(f.aUser);
  await expect(recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: false, reason: 'unclear', comment: 'я'.repeat(501) })).rejects.toMatchObject({ code: 'invalid_input' });
  await recordClientFeedback(client, { number: d.number, locale: 'ru', helpful: false, reason: 'unclear', comment: 'я'.repeat(500) });
  expect((await rows(d.articleId)).map((r) => [r.user_id, r.comment?.length])).toEqual([[f.aUser.userId, 500]]);
});

test('three bad ratings from different readers in 30 days mark needs review, write audit and notify the owner in one transaction', async () => {
  const d = await article('public');
  await bad(d.number, 1);
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 1, marked: 0 });
  // Оценку клиента система учитывает сразу после неё.
  await recordClientFeedback(await clientCtx(f.aUser), { number: d.number, locale: 'ru', helpful: false, reason: 'unclear' });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 0, marked: 0 });
  expect(await counts(d.articleId)).toEqual({ helped_count: 0, not_helped_count: 2, needs_review_reason: null });
  // Плохая оценка до порога: владелец узнаёт причину.
  expect((await notices('kb_feedback_bad')).map((n) => [n.user_id, n.payload])).toEqual([
    [owner.userId, { number: d.number, reason: 'outdated', count: 1 }],
    [owner.userId, { number: d.number, reason: 'unclear', count: 1 }],
  ]);
  // Сбой после пометки откатывает всё: счётчик, отметку строки, пометку, журнал и уведомление.
  await bad(d.number, 2);
  await expect(
    withActor(SYSTEM, async (tx) => {
      expect(await applyFeedbackTx(tx, new Date())).toEqual({ applied: 1, marked: 1 });
      throw new Error('сбой после пометки');
    }),
  ).rejects.toThrow('сбой после пометки');
  expect(await counts(d.articleId)).toEqual({ helped_count: 0, not_helped_count: 2, needs_review_reason: null });
  expect(await audit('kb.needs_review_marked')).toEqual([]);
  expect(await notices('kb_verify_due')).toEqual([]);
  expect((await rows(d.articleId)).filter((r) => !r.applied)).toHaveLength(1);

  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 1, marked: 1 });
  expect(await counts(d.articleId)).toEqual({ helped_count: 0, not_helped_count: 3, needs_review_reason: 'feedback' });
  expect((await audit('kb.needs_review_marked')).map((r) => r.diff)).toEqual([{ number: d.number, reason: 'feedback' }]);
  expect((await notices('kb_verify_due')).map((n) => [n.user_id, n.payload])).toEqual([[owner.userId, { number: d.number }]]);
  expect(await notices('kb_feedback_bad')).toHaveLength(2);
  // Задача владельца в "Мои задачи".
  const tasks = await myTasks(staffCtx(owner));
  expect(tasks.verification.map((t) => [t.number, t.reason])).toEqual([[d.number, 'feedback']]);
  // Владелец подтвердил: учтённые в пометке оценки новую пометку не ставят, нужны три новые.
  await confirmVerified(staffCtx(owner), { number: d.number });
  await bad(d.number, 3);
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 1, marked: 0 });
  expect((await counts(d.articleId)).needs_review_reason).toBeNull();
});

test('one address with three browsers is one reader for the threshold, IPv6 counted by its /64 network', async () => {
  // Проход исправлений K3 и K4, находка B-I2 (решение 0239): строку браузера посетитель задаёт сам, поэтому порог
  // "три разных читателя" различает посетителей только по адресу (IPv6 по сети /64) с суточной солью.
  const d = await article('public');
  const post = (ua: string, ip: string) =>
    handlePublicFeedback(
      new Request('http://localhost/api/kb/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': ua },
        body: JSON.stringify({ number: d.number, locale: 'ru', helpful: false, reason: 'outdated' }),
      }),
    );
  for (const [ua, ip] of [
    ['Probe/1', '203.0.113.7'],
    ['Probe/2', '203.0.113.7'],
    ['Probe/3', '203.0.113.7'],
  ] as const)
    expect(await (await post(ua, ip)).json()).toEqual({ counted: true });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 3, marked: 0 });
  expect((await counts(d.articleId)).needs_review_reason).toBeNull();
  expect(await notices('kb_verify_due')).toEqual([]);
  // Другой адрес в той же сети /64 тот же читатель; отдельный адрес IPv4 второй читатель.
  expect(await (await post('Probe/4', '2001:db8:1:2::7')).json()).toEqual({ counted: true });
  expect(await (await post('Probe/5', '2001:db8:1:2::8')).json()).toEqual({ counted: true });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 2, marked: 0 });
  expect((await counts(d.articleId)).needs_review_reason).toBeNull();
  // Третий адрес: три разных читателя, пометка ставится.
  expect(await (await post('Probe/1', '198.51.100.20')).json()).toEqual({ counted: true });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 1, marked: 1 });
  expect((await counts(d.articleId)).needs_review_reason).toBe('feedback');
  // Отпечаток читателя не содержит адреса и меняется по суткам, как отпечаток повторного голоса.
  const readers = (await pools.root.query(`select distinct reader_hash from hdk_feedback where article_id = $1`, [d.articleId])).rows.map((r) => r.reader_hash as string);
  expect(readers).toHaveLength(3);
  for (const reader of readers) expect(reader).toMatch(/^[0-9a-f]{64}$/);
});

test('two bad and one old rating do not mark', async () => {
  const d = await article('public');
  await bad(d.number, 1);
  await pools.root.query(`update hdk_feedback set created_on = now() - interval '31 days' where article_id = $1`, [d.articleId]);
  await bad(d.number, 2);
  await bad(d.number, 3);
  // Хорошая оценка в счёт не идёт.
  await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(4), reader: hash(4) });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 4, marked: 0 });
  expect(await counts(d.articleId)).toEqual({ helped_count: 1, not_helped_count: 3, needs_review_reason: null });
  expect(await audit('kb.needs_review_marked')).toEqual([]);
  // Через 31 сутки оставшиеся две оценки тоже старые.
  await bad(d.number, 5);
  expect(await feedbackApply(SYSTEM, new Date(Date.now() + 31 * DAY))).toEqual({ applied: 1, marked: 0 });
});

test('apply is idempotent', async () => {
  const d = await article('public');
  await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(1), reader: hash(1) });
  await bad(d.number, 2);
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 2, marked: 0 });
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 0, marked: 0 });
  expect(await counts(d.articleId)).toEqual({ helped_count: 1, not_helped_count: 1, needs_review_reason: null });
  expect(await notices('kb_feedback_bad')).toHaveLength(1);
  // Порции: каждая в своей транзакции, итог тот же.
  for (let n = 10; n < 15; n += 1) await publicFeedback({ number: d.number, locale: 'ru', helpful: true }, { hash: hash(n), reader: hash(n) });
  expect(await feedbackApply(SYSTEM, new Date(), { batch: 2 })).toEqual({ applied: 5, marked: 0 });
  expect((await counts(d.articleId)).helped_count).toBe(6);
  // Оценка клиента учитывается сразу, как на этапе 1; задача её второй раз не считает.
  await recordClientFeedback(await clientCtx(f.aUser), { number: d.number, locale: 'ru', helpful: true });
  expect((await counts(d.articleId)).helped_count).toBe(7);
  expect(await feedbackApply(SYSTEM)).toEqual({ applied: 0, marked: 0 });
});

test('POST /api/kb/feedback: visitor hash from the address and the browser, rate limit by address, no session', async () => {
  const d = await article('public');
  const post = (body: unknown, ip = '203.0.113.7', extra: Record<string, string> = {}) =>
    handlePublicFeedback(new Request('http://localhost/api/kb/feedback', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Probe/1.0', ...extra }, body: JSON.stringify(body) }));
  const first = await post({ number: d.number, locale: 'ru', helpful: true });
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ counted: true });
  expect(first.headers.get('cache-control')).toContain('no-store');
  expect(first.headers.get('set-cookie')).toBeNull();
  // Кука сотрудника ничего не меняет: строка от посетителя, повтор не засчитан.
  const again = await post({ number: d.number, locale: 'ru', helpful: true }, '203.0.113.7', { cookie: 'hub.session_token=abc' });
  expect(await again.json()).toEqual({ counted: false });
  const [row] = await rows(d.articleId);
  expect(row).toMatchObject({ user_id: null, helpful: true });
  expect(row!.visitor_hash).toMatch(/^[0-9a-f]{64}$/);
  // В строке нет адреса, отпечаток другой у другого адреса, браузера и дня.
  expect(JSON.stringify(row)).not.toContain('203.0.113.7');
  const req = (ip: string, ua: string) => new Request('http://localhost/', { headers: { 'x-forwarded-for': ip, 'user-agent': ua } });
  const now = new Date('2026-12-01T10:00:00Z');
  const base = visitorHash(req('203.0.113.7', 'A'), now);
  expect(visitorHash(req('203.0.113.7', 'A'), new Date('2026-12-01T23:00:00Z'))).toBe(base);
  expect(visitorHash(req('203.0.113.8', 'A'), now)).not.toBe(base);
  expect(visitorHash(req('203.0.113.7', 'B'), now)).not.toBe(base);
  expect(visitorHash(req('203.0.113.7', 'A'), new Date('2026-12-02T10:00:00Z'))).not.toBe(base);
  // Плохой запрос, закрытая статья, лишнее поле, не JSON.
  expect((await post({ number: d.number, locale: 'ru', helpful: false })).status).toBe(400);
  expect((await post({ number: d.number, locale: 'ru', helpful: true, userId: f.aUser.userId })).status).toBe(400);
  expect((await post({ number: (await article('clients', 'Закрытая')).number, locale: 'ru', helpful: true })).status).toBe(404);
  expect((await handlePublicFeedback(new Request('http://localhost/api/kb/feedback', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }, body: '{' }))).status).toBe(400);
  expect((await handlePublicFeedback(new Request('http://localhost/api/kb/feedback', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }))).status).toBe(415);
  expect((await handlePublicFeedback(new Request('http://localhost/api/kb/feedback'))).status).toBe(405);
  // Предел частоты по адресу: 20 оценок в час.
  let limited = 0;
  for (let i = 0; i < 25; i += 1) if ((await post({ number: d.number, locale: 'ru', helpful: true }, '198.51.100.9')).status === 429) limited += 1;
  expect(limited).toBe(5);
});
