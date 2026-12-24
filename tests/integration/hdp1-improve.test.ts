import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { endAnnouncement, listStaffAnnouncements, requestAnnouncementTranslation, saveAnnouncement } from '@/modules/hdp/api/announcements';
import { prepareBroadcast } from '@/modules/hdp/api/broadcasts';
import { saveOutage } from '@/modules/hdp/api/outages';
import {
  acceptProblemDraft,
  addProblemSignature,
  createProblem,
  activeProblemOptions,
  listProblemsPage,
  problemCard,
  problemTickets,
  rejectProblemDraft,
  removeProblemSignature,
  requestProblemTranslation,
  saveProblemTranslation,
  setProblemShown,
} from '@/modules/hdp/api/problems';
import { createProblemDraft } from '@/modules/hdp/api/translate-jobs';
import { createProblemFromSignature } from '@/modules/hdp/api/agent-drafts';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDP1 (решение 0563): улучшение модуля hdp. Часть А: одна проверка прав, сигнатура закрытой проблемы, статус
// черновика в журнале, предел на машинный перевод.

let f: Fixture;
let l2: ReturnType<typeof staffCtx>;
let care: ReturnType<typeof staffCtx>;
let jobs: MemoryJobQueue;

const SIG = 'e'.repeat(32);
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

beforeEach(async () => {
  f = await seedTwoOrgs();
  l2 = staffCtx(await staffWithRole('agent_l2'));
  care = staffCtx(f.care);
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

const audit = (action: string) => pools.root.query(`select object_id, diff from hdc_audit_log where action = $1 order by created_on, audit_id`, [action]).then((r) => r.rows);

async function shownProblem(): Promise<number> {
  const { number } = await createProblem(l2, { internalTitle: 'Не проводятся накладные' });
  await saveProblemTranslation(l2, { number, locale: 'ru', publicTitle: 'Не проводятся накладные', publicBody: 'Исправляем ошибку.' });
  await setProblemShown(l2, { number, shown: true });
  return number;
}

test('А, К1: первая линия и product получают forbidden во всех точках записи проблем; объявления пишут только care и admin', async () => {
  const number = await shownProblem();
  for (const role of ['agent_l1', 'product'] as const) {
    const ctx = staffCtx(await staffWithRole(role));
    await expect(createProblem(ctx, { internalTitle: 'X' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addProblemSignature(ctx, { number, signature: SIG })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(prepareBroadcast(ctx, { number, kind: 'update', body: 'Текст', locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(saveOutage(ctx, { number, kind: 'outage' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(acceptProblemDraft(ctx, { number })).rejects.toMatchObject({ code: 'forbidden' });
  }
  // Вторая линия ведёт проблемы, но объявления не пишет.
  const input = { kind: 'maintenance', audience: 'all', startsOn: iso(-HOUR), endsOn: iso(HOUR), locale: 'ru', title: 'Работы', body: 'Ночью.' };
  await expect(saveAnnouncement(l2, input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveAnnouncement(care, input)).resolves.toMatchObject({ announcementId: expect.any(String) });
});

test('А, Б4: сигнатуру закрытой проблемы снять нельзя: problem_closed, сигнатура на месте', async () => {
  const { number } = await createProblem(l2, { internalTitle: 'Сбой' });
  await addProblemSignature(l2, { number, signature: SIG });
  // Закрывает проблема рассылкой о закрытии; здесь статус ставится напрямую.
  await pools.root.query(`update hdp_problems set status = 'closed' where number = $1`, [number]);
  await expect(removeProblemSignature(l2, { number, signature: SIG })).rejects.toMatchObject({ code: 'problem_closed' });
  expect((await pools.root.query(`select count(*)::int as n from hdp_problem_signatures where signature = $1`, [SIG])).rows[0].n).toBe(1);
});

test('А, Б4: принятие и отклонение черновика пишут и problem.status_changed (draft в investigating и в closed)', async () => {
  const draft = () => createProblemDraft(system, { internalTitle: 'Всплеск', description: 'Три организации за час', signature: SIG, ticketIds: [f.tickets.aOrg.ticketId] });
  const accepted = await draft();
  await acceptProblemDraft(l2, { number: accepted.number });
  await pools.root.query(`update hdp_problems set status = 'closed' where number = $1`, [accepted.number]);
  const rejected = await draft();
  await rejectProblemDraft(care, { number: rejected.number, reason: 'Ложная тревога' });
  const changes = (await audit('problem.status_changed')).map((r) => r.diff);
  expect(changes).toEqual([
    { number: accepted.number, from: 'draft', to: 'investigating' },
    { number: rejected.number, from: 'draft', to: 'closed' },
  ]);
});

test('А, Б9: второй запрос перевода той же проблемы и языка за минуту: rate_limited, задача не ставится; другой язык можно', async () => {
  const number = await shownProblem();
  await requestProblemTranslation(l2, { number, locale: 'en' });
  await expect(requestProblemTranslation(l2, { number, locale: 'en' })).rejects.toMatchObject({ code: 'rate_limited' });
  await requestProblemTranslation(l2, { number, locale: 'uz' });
  expect(jobs.sent.filter((j) => j.name === 'problems.translate').map((j) => j.data.locale)).toEqual(['en', 'uz']);
});

test('А, Б9: то же у объявления', async () => {
  const { announcementId } = await saveAnnouncement(care, { kind: 'maintenance', audience: 'all', startsOn: iso(-HOUR), endsOn: iso(HOUR), locale: 'ru', title: 'Работы', body: 'Ночью.' });
  await requestAnnouncementTranslation(care, { announcementId, locale: 'en' });
  await expect(requestAnnouncementTranslation(care, { announcementId, locale: 'en' })).rejects.toMatchObject({ code: 'rate_limited' });
  expect(jobs.sent.filter((j) => j.name === 'announcements.translate')).toHaveLength(1);
  await endAnnouncement(care, { announcementId });
});

// Часть Г, М1: карточка не читает обращения; обращения отдельно по 50 со следующей страницей; категории по всем.
async function manyTickets(problemId: string, count: number): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into hdt_tickets select (jsonb_populate_record(null::hdt_tickets, to_jsonb(t) || jsonb_build_object(
         'ticket_id', gen_random_uuid(), 'number', (select max(number) from hdt_tickets) + g, 'known_problem_id', $2::uuid,
         'client_key', null, 'created_on', now() + make_interval(secs => g)))).*
       from hdt_tickets t, generate_series(1, $3::int) g where t.ticket_id = $1`,
      [f.tickets.aOrg.ticketId, problemId, count],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

test('Г, М1: карточка без списка обращений; обращения по 50 со следующей страницей; категории по всем обращениям', async () => {
  const { number } = await createProblem(l2, { internalTitle: 'Много обращений' });
  const problemId = (await pools.root.query(`select problem_id from hdp_problems where number = $1`, [number])).rows[0].problem_id;
  // Самое старое обращение у организации Б: на первую страницу оно не попадёт, а в категориях считается.
  await pools.root.query(`update hdt_tickets set known_problem_id = $2, created_on = now() - interval '1 day' where ticket_id = $1`, [f.tickets.bOrg.ticketId, problemId]);
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  await manyTickets(problemId, 60);
  const card = await problemCard(l2, number);
  expect(card).not.toHaveProperty('tickets');
  expect(card?.categories).toEqual({ A: 1, none: 1 });
  expect(card?.broadcastCount).toBe(0);
  const first = await problemTickets(l2, { number });
  expect(first.items).toHaveLength(50);
  expect(first.next).not.toBeNull();
  const second = await problemTickets(l2, { number, after: first.next });
  expect(second.items).toHaveLength(11);
  expect(second.next).toBeNull();
  const q = 'sup-' + f.tickets.bOrg.number;
  expect((await problemTickets(l2, { number, q })).items.map((t) => t.number)).toEqual([f.tickets.bOrg.number]);
  expect((await listProblemsPage(l2, { q })).items.map((p) => p.number)).toEqual([number]);
  const all = [...first.items, ...second.items].map((t) => t.number);
  expect(new Set(all).size).toBe(61);
  // Новые сверху, самое старое (организация Б) последним; испорченный курсор даёт первую страницу.
  expect(second.items.at(-1)).toMatchObject({ number: f.tickets.bOrg.number, orgName: expect.any(String) });
  expect((await problemTickets(l2, { number, after: 'мусор' })).items[0]?.number).toBe(first.items[0]?.number);
  await expect(problemTickets(staffCtx(f.aUser as never), { number })).rejects.toMatchObject({ code: 'forbidden' });
});

// Часть Г, М2: список проблем страницами по курсору (порядок, номер) без пропусков и повторов.
test('Г, М2: список проблем отдаётся страницами по 50 со следующей страницей', async () => {
  const tag = `Страницы ${Date.now()}`;
  for (let i = 0; i < 55; i++) await createProblem(l2, { internalTitle: `${tag} ${i}` });
  const drafts = await listProblemsPage(l2, { q: tag, status: 'draft', kind: 'bug', visibility: 'hidden' });
  expect(drafts.items).toHaveLength(0);
  expect(drafts.counts.investigating).toBe(55);
  expect((await listProblemsPage(l2, { q: tag, visibility: 'shown' })).items).toHaveLength(0);
  const impact = { q: tag.split(' ').reverse().join(' '), sort: 'impact' };
  const top = await listProblemsPage(l2, impact);
  const rest = await listProblemsPage(l2, { ...impact, after: top.next });
  expect(rest.counts.investigating).toBe(55);
  expect(new Set([...top.items, ...rest.items].map((p) => p.number)).size).toBe(55);
  const first = await listProblemsPage(l2, { q: tag });
  expect(first.items).toHaveLength(50);
  expect(first.next).not.toBeNull();
  const second = await listProblemsPage(l2, { q: tag, after: first.next! });
  expect(second.items).toHaveLength(5);
  expect(second.next).toBeNull();
  expect(new Set([...first.items, ...second.items].map((p) => p.number)).size).toBe(55);
  // Новые сверху: у проблем без обращений порядок по моменту создания и номеру.
  expect(first.items[0]!.number).toBeGreaterThan(second.items[0]!.number);
  await expect(listProblemsPage(l2, { q: tag, after: 'мусор' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// Часть Г, М2: у объявлений два отбора. По умолчанию действующие и запланированные, отдельно закончившиеся страницами.
test('Г, М2: объявления: действующие и запланированные по умолчанию, закончившиеся по 50 со следующей страницей', async () => {
  const now = await saveAnnouncement(care, { kind: 'maintenance', audience: 'all', startsOn: iso(-HOUR), endsOn: iso(HOUR), locale: 'ru', title: 'Сейчас', body: 'Идут работы.' });
  const later = await saveAnnouncement(care, { kind: 'news', audience: 'all', startsOn: iso(2 * HOUR), endsOn: iso(5 * HOUR), locale: 'ru', title: 'Позже', body: 'Будут работы.' });
  // Закончившиеся напрямую в базу: через сервис конец в прошлом не задать. Штамп ставит автора и момент.
  await pools.root.query(
    `insert into hdp_announcements (author_id, kind, audience, source_locale, starts_on, ends_on)
     select $1, 'news', 'all', 'ru', now() - make_interval(days => g + 1), now() - make_interval(days => g) from generate_series(1, 51) g`,
    [f.care.userId],
  );
  const current = await listStaffAnnouncements(care);
  expect(current.items.map((a) => a.announcementId).sort()).toEqual([now.announcementId, later.announcementId].sort());
  expect(current.next).toBeNull();
  const ended = await listStaffAnnouncements(care, { scope: 'ended' });
  expect(ended.items).toHaveLength(50);
  expect(ended.items.every((a) => a.state === 'ended')).toBe(true);
  // Новые сверху: закончились позже всех выше.
  expect(ended.items[0]!.endsOn.getTime()).toBeGreaterThan(ended.items[1]!.endsOn.getTime());
  const rest = await listStaffAnnouncements(care, { scope: 'ended', after: ended.next! });
  expect(rest.items).toHaveLength(1);
  expect(rest.next).toBeNull();
  await expect(listStaffAnnouncements(l2, { scope: 'ended' })).resolves.toMatchObject({ items: expect.any(Array) });
  await expect(listStaffAnnouncements(care, { scope: 'все' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// Часть Г, М3: проблема из всплеска создаётся своей транзакцией, обращения привязываются по одному; несуществующее и
// уже привязанное пропускаются, остальные привязаны, проблема и журнал на месте.
test('Г, М3: проблема из всплеска: обращения по одному, пропуски не откатывают проблему', async () => {
  const other = await createProblem(l2, { internalTitle: 'Чужая' });
  const otherId = (await pools.root.query(`select problem_id from hdp_problems where number = $1`, [other.number])).rows[0].problem_id;
  await pools.root.query(`update hdt_tickets set known_problem_id = $2 where ticket_id = $1`, [f.tickets.bOrg.ticketId, otherId]);
  const result = await createProblemFromSignature(l2, {
    internalTitle: 'Всплеск',
    signature: SIG,
    ticketIds: [f.tickets.aOrg.ticketId, '00000000-0000-7000-8000-000000000000', f.tickets.bOrg.ticketId, f.tickets.aMine.ticketId],
  });
  expect(result.linked).toBe(2);
  const linked = await pools.root.query(`select ticket_id from hdt_tickets where known_problem_id = $1 order by ticket_id`, [result.problemId]);
  expect(linked.rows.map((r) => r.ticket_id).sort()).toEqual([f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId].sort());
  expect((await audit('problem.created')).filter((r) => r.object_id === result.problemId)).toHaveLength(1);
  // Та же сигнатура второй раз: signature_taken, лишней проблемы нет.
  await expect(createProblemFromSignature(l2, { internalTitle: 'Повтор', signature: SIG, ticketIds: [] })).rejects.toMatchObject({ code: 'signature_taken' });
  expect((await pools.root.query(`select count(*)::int as n from hdp_problems where internal_title = 'Повтор'`)).rows[0].n).toBe(0);
});

// Часть Г, М5: подсказка привязки в обращении: только номер и название действующих, проблемы модуля обращения первыми.
test('Г, М5: лёгкий список действующих проблем, модуль обращения первым', async () => {
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('stock5', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id;
  const plain = await createProblem(l2, { internalTitle: 'Без модуля' });
  const own = await createProblem(l2, { internalTitle: 'Склад', moduleId });
  const fixed = await createProblem(l2, { internalTitle: 'Исправлена', moduleId });
  await pools.root.query(`update hdp_problems set status = 'fixed' where number = $1`, [fixed.number]);
  const rows = await activeProblemOptions(l2, { moduleId });
  expect(rows[0]).toEqual({ number: own.number, internalTitle: 'Склад' });
  expect(rows.map((r) => r.number)).toContain(plain.number);
  expect(rows.map((r) => r.number)).not.toContain(fixed.number);
  expect((await activeProblemOptions(l2, {})).map((r) => r.number).sort()).toEqual([plain.number, own.number].sort());
});

// Часть Е, Б2: действующее объявление правится (текст оригинала и период), закончившееся нет.
test('Е, Б2: правка действующего объявления; закончившееся не правится', async () => {
  const base = { kind: 'maintenance', audience: 'all', locale: 'ru', title: 'Работы', body: 'Ночью.' } as const;
  const { announcementId } = await saveAnnouncement(care, { ...base, startsOn: iso(-HOUR), endsOn: iso(HOUR) });
  await saveAnnouncement(care, { ...base, announcementId, startsOn: iso(-HOUR), endsOn: iso(3 * HOUR), title: 'Работы продлены' });
  const [row] = (await listStaffAnnouncements(care)).items;
  expect(row).toMatchObject({ announcementId, state: 'active' });
  expect(row!.texts.find((t) => t.locale === 'ru')?.title).toBe('Работы продлены');
  await endAnnouncement(care, { announcementId });
  await expect(saveAnnouncement(care, { ...base, announcementId, startsOn: iso(-HOUR), endsOn: iso(HOUR), title: 'Снова' })).rejects.toMatchObject({ code: 'invalid_input' });
  const [ended] = (await listStaffAnnouncements(care, { scope: 'ended' })).items;
  expect(ended!.texts.find((t) => t.locale === 'ru')?.title).toBe('Работы продлены');
});

// Часть Е, Б7 (ответ владельца на вопрос 1): объявление всем клиентам только при свежем входе. Сервер и модуль без него.
test('Е, Б7: объявление "все клиенты" при входе старше 15 минут: stale_session, ничего не сохранено', async () => {
  const stale = { ...care, freshAuthAt: new Date(Date.now() - 16 * 60_000) };
  const input = { kind: 'news', audience: 'all', startsOn: iso(-HOUR), endsOn: iso(HOUR), locale: 'ru', title: 'Для всех', body: 'Новость.' } as const;
  await expect(saveAnnouncement(stale, input)).rejects.toMatchObject({ code: 'stale_session' });
  expect((await pools.root.query(`select count(*)::int as n from hdp_announcements`)).rows[0].n).toBe(0);
  // Свой сервер: свежий вход не нужен. Смена аудитории на "все": нужен.
  const { announcementId } = await saveAnnouncement(stale, { ...input, audience: 'server', serverId: f.server.serverId });
  await expect(saveAnnouncement(stale, { ...input, announcementId })).rejects.toMatchObject({ code: 'stale_session' });
  // Правка объявления, которое уже для всех, свежего входа не требует.
  const all = await saveAnnouncement(care, input);
  await expect(saveAnnouncement(stale, { ...input, announcementId: all.announcementId, title: 'Для всех, уточнение' })).resolves.toMatchObject({ announcementId: all.announcementId });
});
