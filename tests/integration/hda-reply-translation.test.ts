import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { cleanupReplyTranslations, replyTranslationResult, requestReplyTranslation, runReplyTranslationJob } from '@/modules/hda/api/reply-translate';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { getAgentTicket, getTicket, messageOriginals, postStaffMessage } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Перевод ответа сотрудника на язык клиента (веха CMP1-1, часть В; решение 0350, поправка 14.3 ТЗ). В модель уходит
// только текст ответа после очистки; перевод возвращается сотруднику, клиенту уходит только проверенный перевод с
// пометкой о машинном переводе, оригинал виден только сотрудникам. Модель вызывает только фоновый процесс (ТЗ 13.5:
// ключ Claude только у него; решение 0361): кнопка ставит строку "готовится" и задание ai.reply_translation, поле
// спрашивает итог, пока он не придёт.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.reply_translation' };

let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`update hdt_tickets set locale = 'uz', status = 'in_progress' where ticket_id = $1`, [ticket().ticketId]);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const ticket = () => f.tickets.aOrg;
const versionOf = async () => (await getAgentTicket(staffCtx(f.l1), ticket().number))?.version ?? '';
const MARK = 'Avtomatik tarjima, xodim tekşirgan.';

/** Кнопка "Перевести": запрос, задание фонового процесса, итог для того же сотрудника. */
async function translateAgentReply(ctx: ReturnType<typeof staffCtx>, input: unknown) {
  const { translationId } = await requestReplyTranslation(ctx, input);
  await runReplyTranslationJob(SYSTEM, jobs.sent.at(-1)!.data);
  return replyTranslationResult(ctx, { translationId });
}

test('перевод: в модель уходит только текст ответа после очистки, перевод возвращается сотруднику', async () => {
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0];
  const result = await translateAgentReply(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: `${author.name}, перезапустите кассу. Пишите на ${author.email}.` });
  expect(result).toMatchObject({ status: 'ok', locale: 'uz' });
  const sent = stub.calls[0]!;
  expect(sent.data).toMatch(/^Перевод с русский на узбекский/);
  expect(sent.data).toContain('перезапустите кассу');
  for (const forbidden of [author.name, author.email, ticket().title, f.orgA.name]) expect(sent.data, forbidden).not.toContain(forbidden);
  expect(sent.model).toBe('claude-haiku-5-5');
  expect((await pools.root.query(`select purpose, user_id from hda_runs`)).rows).toEqual([{ purpose: 'reply_translation', user_id: f.l1.userId }]);
  // Перевод ничего не отправил: в переписке нет нового сообщения.
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and body like '%кассу%'`, [ticket().ticketId])).rows[0].n).toBe(0);
});

test('перевод: язык обращения совпал, product, клиент, выключенная AI-обработка и длинный текст отклоняются', async () => {
  await expect(requestReplyTranslation(staffCtx(f.l1), { number: ticket().number, from: 'uz', text: 'Salom' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(requestReplyTranslation(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: 'х'.repeat(3001) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(requestReplyTranslation(staffCtx(f.l1), { number: 999_999_999, from: 'ru', text: 'Привет' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(requestReplyTranslation(staffCtx(await staffWithRole('product')), { number: ticket().number, from: 'ru', text: 'Привет' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestReplyTranslation({ actor: f.aUser.actor } as never, { number: ticket().number, from: 'ru', text: 'Привет' })).rejects.toMatchObject({ code: 'forbidden' });
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  await expect(requestReplyTranslation(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: 'Привет' })).rejects.toMatchObject({ code: 'ai_disabled' });
  expect(stub.calls).toHaveLength(0);
  expect(jobs.sent).toHaveLength(0);
});

test('ответ с переводом: клиент получает перевод с пометкой, оригинал видят только сотрудники', async () => {
  const original = 'Перезапустите кассу и попробуйте снова.';
  const translated = 'Kassani qayta işga tuşiring va yana urinib kõring.';
  expect(
    await postStaffMessage(staffCtx(f.l1), {
      number: ticket().number,
      body: translated,
      internal: false,
      seenVersion: await versionOf(),
      translation: { original, locale: 'uz', mark: MARK, reviewed: true },
    }),
  ).toEqual({ ok: true });
  const [message] = (await pools.root.query(`select message_id, body from hdt_ticket_messages where ticket_id = $1 and body like 'Kassani%'`, [ticket().ticketId])).rows;
  expect(message.body).toBe(`${translated}\n\n${MARK}`);

  // Клиент видит перевод с пометкой и не видит оригинала ни в обращении, ни в таблице.
  const view = JSON.stringify(await getTicket(await clientCtx(f.aUser), ticket().number));
  expect(view).toContain(MARK);
  expect(view).not.toContain(original);
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select * from hdt_message_originals`))).rowCount).toBe(0);
  // Сотрудник видит оригинал у сообщения.
  expect((await messageOriginals(staffCtx(f.l1), { ticketId: ticket().ticketId })).get(message.message_id)).toEqual({ body: original, translatedTo: 'uz' });
  await expect(messageOriginals({ actor: f.aUser.actor } as never, { ticketId: ticket().ticketId })).rejects.toMatchObject({ code: 'forbidden' });
});

test('ответ с переводом: без отметки "Проверил", на чужой язык и в заметке не уходит', async () => {
  const base = { number: ticket().number, body: 'Salom', internal: false };
  await expect(postStaffMessage(staffCtx(f.l1), { ...base, seenVersion: await versionOf(), translation: { original: 'Привет', locale: 'uz', mark: MARK, reviewed: false } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(postStaffMessage(staffCtx(f.l1), { ...base, seenVersion: await versionOf(), translation: { original: 'Привет', locale: 'en', mark: 'Machine translation', reviewed: true } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(postStaffMessage(staffCtx(f.l1), { ...base, internal: true, seenVersion: await versionOf(), translation: { original: 'Привет', locale: 'uz', mark: MARK, reviewed: true } })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await pools.root.query(`select count(*)::int as n from hdt_message_originals where ticket_id = $1`, [ticket().ticketId])).rows[0].n).toBe(0);
  // Прямая вставка оригинала к чужому сообщению запрещена политикой: только автор своего публичного ответа.
  const [client] = (await pools.root.query(`select message_id from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' limit 1`, [ticket().ticketId])).rows;
  if (client)
    await expect(
      asActor(pools.app, f.l1.actor, (c) => c.query(`insert into hdt_message_originals (message_id, org_id, ticket_id, body, translated_to, reviewed_by) values ($1, $2, $3, 'x', 'uz', $4)`, [client.message_id, f.orgA.orgId, ticket().ticketId, f.l1.userId])),
    ).rejects.toThrow(/row-level security/);
});

test('решение 0361: портал модель не вызывает; итог видит только тот, кто просил; сбой и выключенная AI-обработка дают "нет перевода"', async () => {
  const { translationId } = await requestReplyTranslation(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: 'Перезапустите кассу.' });
  // До задания фонового процесса модель не вызывалась, поле ждёт.
  expect(stub.calls).toHaveLength(0);
  expect(jobs.sent).toEqual([{ name: 'ai.reply_translation', data: { translationId }, opts: undefined }]);
  expect(await replyTranslationResult(staffCtx(f.l1), { translationId })).toEqual({ status: 'pending' });
  // Чужой сотрудник и клиент итога не видят: строки для них нет.
  const other = await staffWithRole('agent_l2');
  await expect(replyTranslationResult(staffCtx(other), { translationId })).rejects.toMatchObject({ code: 'not_found' });
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select * from hda_reply_translations`))).rowCount).toBe(0);
  await expect(replyTranslationResult(staffCtx(f.l1), { translationId: 'nope' })).rejects.toMatchObject({ code: 'invalid_input' });

  // AI-обработку выключили, пока задание ждало: модель не вызывается, итог "нет перевода".
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect(await runReplyTranslationJob(SYSTEM, { translationId })).toBe('failed');
  expect(stub.calls).toHaveLength(0);
  expect(await replyTranslationResult(staffCtx(f.l1), { translationId })).toEqual({ status: 'unavailable' });
  // Готовая строка повторно не переводится.
  expect(await runReplyTranslationJob(SYSTEM, { translationId })).toBe('skipped');

  // Строки старше часа удаляет фоновый процесс.
  // Метку времени ставит триггер, поэтому старая дата пишется в обход него.
  await pools.root.query(`begin; set local session_replication_role = replica; update hda_reply_translations set created_on = now() - interval '2 hours'; commit;`);
  expect(await cleanupReplyTranslations(SYSTEM)).toBe(1);
});

// HDA1, часть В (решение 0564): вырезанное в переводе стоит пронумерованной меткой [[n]], код возвращает исходные слова
// после модели. Сотрудник получает перевод с именем и адресом, а не "Клиент" и "[email]". Метка потеряна, лишняя или
// чужая: перевод не получился, сотрудник пишет сам.
test('перевод: имена и адреса уходят в модель метками [[n]] и возвращаются в перевод', async () => {
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0] as { email: string; name: string };
  const text = `${author.name}, перезапустите кассу. Пишите на ${author.email}.`;
  const result = await translateAgentReply(staffCtx(f.l1), { number: ticket().number, from: 'ru', text });
  const sent = stub.calls[0]!.data;
  expect(sent).toContain('[[1]], перезапустите кассу. Пишите на [[2]].');
  for (const forbidden of [author.name, author.email]) expect(sent, forbidden).not.toContain(forbidden);
  expect(stub.calls[0]!.system).toContain('[[n]]');
  // Заглушка возвращает текст с меткой языка: метки на месте, слова вернулись.
  expect(result).toEqual({ status: 'ok', locale: 'uz', text: `[узбекский] ${text}` });
});

test.each([
  ['метка потеряна', (data: string) => data.replace('[[2]]', '')],
  ['метка повторена', (data: string) => `${data} [[1]]`],
  ['чужая метка', (data: string) => `${data} [[7]]`],
])('перевод: %s, перевод не получился', async (_, broken) => {
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0] as { email: string; name: string };
  stub.respond = (call) => ({ text: broken(/<agent_reply>\n([\s\S]*?)\n<\/agent_reply>/.exec(call.data)![1]!) });
  const result = await translateAgentReply(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: `${author.name}, пишите на ${author.email}.` });
  expect(result).toEqual({ status: 'unavailable' });
});

test('перевод: текст сотрудника уже содержит [[n]], метки не ставятся, вырезанное остаётся метками', async () => {
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0] as { email: string; name: string };
  const result = await translateAgentReply(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: `Шаблон [[1]] для ${author.email}` });
  expect(stub.calls[0]!.data).toContain('Шаблон [[1]] для [email]');
  expect(result).toEqual({ status: 'ok', locale: 'uz', text: '[узбекский] Шаблон [[1]] для [email]' });
});

// HDA2, часть Г, М13 (решение 0568): поле ждёт перевод 40 с; строка старше 45 с не переводится и вызова модели нет.
test('HDA2 М13: строка перевода старше 45 секунд: failed без вызова модели и без строки журнала', async () => {
  const { translationId } = await requestReplyTranslation(staffCtx(f.l1), { number: ticket().number, from: 'ru', text: 'Перезапустите кассу.' });
  await pools.root.query(`begin; set local session_replication_role = replica; update hda_reply_translations set created_on = now() - interval '46 seconds' where translation_id = '${translationId}'; commit`);
  expect(await runReplyTranslationJob(SYSTEM, { translationId })).toBe('failed');
  expect(stub.calls).toHaveLength(0);
  expect((await pools.root.query(`select count(*)::int as n from hda_runs where purpose = 'reply_translation'`)).rows[0].n).toBe(0);
  expect(await replyTranslationResult(staffCtx(f.l1), { translationId })).toEqual({ status: 'unavailable' });
});
