import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { postAiMessage } from '@/modules/hdt/api/ai';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { unlinkTelegram } from '@/modules/hdu/api/telegram';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, noticeKinds, telegramAccountRow, tgButton, tgMessage } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C1, поток Б (план C1, задачи 6-9; решения 7-9; CH-23, CH-30, SC1): новое обращение в диалоге с подсказкой
// решения и вопросом о влиянии, ответ AI-помощника в диалог с кнопками, файлы и голосовые.

const box = channelsPerTest();
const tg = memoryBotPerTest();
const KB: SystemActor = { type: 'system', job: 'kb.index' };
const AI: SystemActor = { type: 'system', job: 'ai.first_line' };
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
let f: Fixture;
let nextId = 770_000;
let serial = 0;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setEmbedderForTests(createStubEmbedder());
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setEmbedderForTests(null);
  setAiClientForTests();
});

const newId = () => `tgd${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

/** Опубликованное решение для клиентов, найденное поиском. */
async function solution(title: string, what: string, todo: string): Promise<number> {
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса"}') returning module_id`, [newId()])).rows[0].module_id as string;
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: 'clients', moduleId, doc: { version: 1, blocks: [p(what), step(todo)] } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const outcome = await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(KB, { articleId: created.articleId });
  return created.number;
}

async function linked() {
  const account = await telegramAccountRow();
  const from = { id: ++nextId, first_name: 'Алишер' };
  await linkTelegramFixture(f.aUser, from.id);
  return { account, from };
}

const lastNotice = async (accountId: string, chat: number) => (await botNotices(accountId, chat)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as Record<string, unknown>;

test.each(['ok', 'unlinked', 'revoked', 'role', 'moved', 'internal', 'renamed', 'legacy'])('SRCH1-R7 подсказка решения проверяет клиента и публикацию при отправке (%s)', async (mode) => {
  const number = await solution('Чек не печатается после обновления', 'После обновления не печатается чек на кассе', 'Перезапустите службу печати');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'После обновления не печатается чек'));
  const suggest = await lastNotice(account.accountId, from.id);
  expect(suggest).toMatchObject({ notice: 'suggest', number });
  if (mode === 'unlinked') await unlinkTelegram(await clientCtx(f.aUser));
  if (mode === 'revoked') await pools.root.query("update hdu_memberships set state = 'passive' where user_id = $1", [f.aUser.userId]);
  if (mode === 'role') await pools.root.query("update hdu_memberships set role = 'client_admin' where user_id = $1", [f.aUser.userId]);
  if (mode === 'moved') await pools.root.query('update hdh_threads set user_id = $3 where account_id = $1 and external_id = $2', [account.accountId, String(from.id), f.bUser.userId]);
  if (mode === 'internal') await pools.root.query("update hdk_articles set audience = 'internal' where number = $1", [number]);
  if (mode === 'renamed') await pools.root.query(`update hdn_outbox set payload = jsonb_set(payload, '{title}', '"Старый заголовок"') where payload->>'notice' = 'suggest'`);
  if (mode === 'legacy') await pools.root.query("update hdn_outbox set payload = payload - 'recipient' where payload->>'notice' = 'suggest'");
  const before = tg.bot.sent.length;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const result = await pools.root.query("select status from hdn_outbox where payload->>'notice' = 'suggest'");
  const impact = mode === 'internal' || mode === 'renamed';
  const delivered = mode === 'ok' || impact;
  expect(result.rows).toEqual([{ status: delivered ? 'sent' : 'skipped' }]);
  const sent = tg.bot.sent.slice(before);
  expect(sent).toHaveLength(delivered ? 1 : 0);
  if (impact) {
    expect(sent[0]?.text).toBe('Насколько это мешает работе?');
    expect(sent[0]?.linkButton).toBeUndefined();
    expect(sent[0]?.choiceRows?.map((row) => row[0]?.data)).toEqual(['blocker', 'major', 'minor', 'question'].map((key) => `i:${key}:${suggest.anchor}`));
    await deliverTelegram(account, tgButton(from, `i:minor:${suggest.anchor}`));
    expect(await ticketsOfThread(account.accountId, String(from.id))).toHaveLength(1);
  }
});

test('SC1: подсказка решения, "Не помогло", влияние кнопкой, обращение с приоритетом по влиянию; сообщение во время вопроса присоединяется', async () => {
  const number = await solution('Чек не печатается после обновления', 'После обновления не печатается чек на кассе', 'Перезапустите службу печати');
  const { account, from } = await linked();
  expect((await deliverTelegram(account, tgMessage(from, 'После обновления не печатается чек'))).result).toBe('awaiting_choice');
  const suggest = await lastNotice(account.accountId, from.id);
  expect(suggest).toMatchObject({ notice: 'suggest', number });
  const anchor = suggest.anchor as string;
  // Сообщение, пока бот ждёт ответа: без нового вопроса.
  expect((await deliverTelegram(account, tgMessage(from, 'На всех кассах'))).result).toBe('awaiting_choice');
  expect((await noticeKinds(account.accountId, from.id)).filter((k) => k === 'suggest')).toHaveLength(1);
  await deliverTelegram(account, tgButton(from, `d:n:${number}:${anchor}`));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'impact', anchor });
  expect(await ticketsOfThread(account.accountId, String(from.id))).toEqual([]);
  await deliverTelegram(account, tgButton(from, `i:major:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const row = (await pools.root.query(`select impact, priority, source, org_id, author_id, visibility from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0];
  expect(row).toEqual({ impact: 'major', priority: 'p2', source: 'telegram', org_id: f.orgA.orgId, author_id: f.aUser.userId, visibility: 'org' });
  expect((await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client'`, [ticket.ticket_id])).rows).toEqual([{ body: 'На всех кассах' }]);
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'created', number: ticket.number });
  expect((await pools.root.query(`select outcome, ticket_id from hdk_deflection_events where session_id = $1`, [anchor])).rows).toEqual([{ outcome: 'ticket_created', ticket_id: ticket.ticket_id }]);
  // Кнопка влияния второй раз: выбор устарел, второго обращения нет.
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'choice_expired' });
  expect(await ticketsOfThread(account.accountId, String(from.id))).toHaveLength(1);
});

test('"Помогло" под подсказкой: обращение не создаётся, исход helped, сообщения закрыты итогом deflected', async () => {
  const number = await solution('Пароль не подходит', 'При входе пишет, что пароль не подходит', 'Сбросьте пароль в профиле');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'При входе пароль не подходит'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `d:h:${number}:${anchor}`));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'deflected' });
  expect(await ticketsOfThread(account.accountId, String(from.id))).toEqual([]);
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [anchor])).rows[0].result).toBe('deflected');
  expect((await pools.root.query(`select outcome from hdk_deflection_events where session_id = $1`, [anchor])).rows).toEqual([{ outcome: 'helped' }]);
});

test('подсказки нет: сразу вопрос о влиянии; кнопки отображаются строками в Telegram', async () => {
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос без решения'));
  const notice = await lastNotice(account.accountId, from.id);
  expect(notice.notice).toBe('impact');
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.at(-1);
  expect(sent?.text).toBe('Насколько это мешает работе?');
  expect(sent?.choiceRows?.map((r) => r[0]?.data)).toEqual(['blocker', 'major', 'minor', 'question'].map((i) => `i:${i}:${notice.anchor}`));
  for (const row of sent?.choiceRows ?? []) expect(Buffer.byteLength(row[0]?.data ?? '')).toBeLessThanOrEqual(64);
});

test('гость не получает подсказки: обращение в "Неопознанных" сразу (CH-14)', async () => {
  const account = await telegramAccountRow();
  const from = { id: ++nextId };
  expect((await deliverTelegram(account, tgMessage(from, 'Не печатается чек'))).result).toBe('message');
  expect((await noticeKinds(account.accountId, from.id))[0]).toBe('created_guest');
});

test.each(['ok', 'internal', 'stale'])('SRCH1-R7 ответ AI-помощника в диалог из опубликованного решения с кнопками, без дубля уведомления Telegram (%s)', async (mode) => {
  const number = await solution('Накладная печатается пустой', 'При печати накладной выходит пустой лист', 'Обновите драйвер принтера');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const articleId = (await pools.root.query(`select article_id from hdk_articles where number = $1`, [number])).rows[0].article_id as string;
  const messageId = await postAiMessage(AI, {
    ticketId: ticket.ticket_id,
    payload: { kind: 'answer', introId: 'likely_solution', articleId, articleNumber: number, locale: 'ru' },
    now: new Date(),
    mail: { solutionTitle: 'Накладная печатается пустой', lines: ['При печати накладной выходит пустой лист', 'Обновите драйвер принтера'] },
  });
  const rows = await botNotices(account.accountId, from.id);
  const reply = rows.find((r) => r.template === 'channel_reply' && r.message_id === messageId);
  expect(reply?.payload).toMatchObject({ ai: { solutionTitle: 'Накладная печатается пустой', articleNumber: number } });
  // Сообщение Telegram о том же ответе не ставится, письмо только запасное к строке канала.
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where ticket_id = $1 and channel = 'telegram' and recipient_kind = 'user'`, [ticket.ticket_id])).rows[0].n).toBe(0);
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where ticket_id = $1 and channel = 'email' and message_id = $2 and fallback_for is null`, [ticket.ticket_id, messageId])).rows[0].n).toBe(0);
  if (mode === 'internal') await pools.root.query("update hdk_articles set audience = 'internal' where article_id = $1", [articleId]);
  if (mode === 'stale') await pools.root.query(`update hdn_outbox set payload = jsonb_set(payload, '{ai,lines}', '["Предыдущий текст"]') where message_id = $1 and template = 'channel_reply'`, [messageId]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.find((s) => s.text.includes('Накладная печатается пустой'));
  if (mode !== 'ok') {
    expect((await pools.root.query("select status from hdn_outbox where message_id = $1 and template = 'channel_reply'", [messageId])).rows).toEqual([{ status: 'skipped' }]);
    expect(sent).toBeUndefined();
    return;
  }
  expect(sent?.text).toContain('Обновите драйвер принтера');
  // "Помогло" и "Не помогло" в одну строку, "Нужен сотрудник" отдельно (макет 19.14; долг C1 закрыт в C3).
  expect(sent?.choiceRows?.map((r) => r.map((b) => b.data))).toEqual([[`a:h:${messageId}`, `a:n:${messageId}`], [`a:s:${messageId}`]]);
  expect(sent?.linkButton?.url).toMatch(new RegExp(`/help/a/${number}$`));
  // Кнопка чужого человека: не срабатывает.
  const stranger = { id: ++nextId };
  await linkTelegramFixture(f.bUser, stranger.id);
  await deliverTelegram(account, tgButton(stranger, `a:s:${messageId}`));
  expect((await pools.root.query(`select ai_state from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].ai_state).not.toBe('handed_off');
  await deliverTelegram(account, tgButton(from, `a:s:${messageId}`));
  expect((await pools.root.query(`select ai_state, ai_handoff_reason from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0]).toEqual({ ai_state: 'handed_off', ai_handoff_reason: 'customer_request' });
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'ai_result', result: 'need_staff' });
});

test.each(['ok', 'internal'])('SRCH1-R7 уточняющий вопрос Теза уходит в диалог кнопками, выбор варианта даёт ответ решением (C4, CH-44, %s)', async (mode) => {
  const first = await solution('Касса не открывает смену', 'Смена не открывается после обновления', 'Перезапустите кассу');
  const second = await solution('Касса не закрывает смену', 'Смена не закрывается в конце дня', 'Отправьте отчёт в налоговую');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос про смену'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const ids = (await pools.root.query(`select number, article_id from hdk_articles where number = any($1::int[]) order by number`, [[first, second]])).rows as { number: number; article_id: string }[];
  const messageId = await postAiMessage(AI, {
    ticketId: ticket.ticket_id,
    payload: { kind: 'clarify', introId: 'which_one', options: ids.map((r) => ({ articleId: r.article_id, articleNumber: Number(r.number) })), locale: 'ru' },
    now: new Date(),
    clarifyTitles: ['Касса не открывает смену', 'Касса не закрывает смену'],
  });
  if (mode === 'internal') await pools.root.query("update hdk_articles set audience = 'internal' where number = $1", [second]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.find((m) => m.text.includes('Касса не закрывает смену'));
  if (mode === 'internal') {
    expect((await pools.root.query("select status from hdn_outbox where message_id = $1 and template = 'channel_reply'", [messageId])).rows).toEqual([{ status: 'skipped' }]);
    expect(sent).toBeUndefined();
    return;
  }
  expect(sent?.text).toContain('1. Касса не открывает смену');
  // Каждый вариант в своей строке, "Нужен сотрудник" последней.
  expect(sent?.choiceRows?.map((r) => r.map((b) => b.data))).toEqual([[`a:p0:${messageId}`], [`a:p1:${messageId}`], [`a:s:${messageId}`]]);
  await deliverTelegram(account, tgButton(from, `a:p1:${messageId}`));
  const answer = (
    await pools.root.query(`select ai_payload from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai' order by created_on desc limit 1`, [ticket.ticket_id])
  ).rows[0].ai_payload as { kind: string; articleNumber: number };
  expect(answer).toMatchObject({ kind: 'answer', articleNumber: Number(ids[1]!.number) });
  // Повторное нажатие: вопрос уже не последний, выбор не повторяется.
  await deliverTelegram(account, tgButton(from, `a:p0:${messageId}`));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'ai_result', result: 'already' });
});

test('предел ответов Теза по виду канала: Telegram с пределом 1 после вопроса передаёт сотруднику (C4, 19.10)', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.reply_limits', '{"telegram": 1}'::jsonb) on conflict (code) do update set value = excluded.value`);
  const first = await solution('Склад не списывает остаток', 'Остаток не списывается после продажи', 'Проверьте склад продажи');
  const second = await solution('Склад не принимает приход', 'Приход не проводится на склад', 'Проверьте права на склад');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос про склад'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const ids = (await pools.root.query(`select number, article_id from hdk_articles where number = any($1::int[]) order by number`, [[first, second]])).rows as { number: number; article_id: string }[];
  const messageId = await postAiMessage(AI, {
    ticketId: ticket.ticket_id,
    payload: { kind: 'clarify', introId: 'which_one', options: ids.map((r) => ({ articleId: r.article_id, articleNumber: Number(r.number) })), locale: 'ru' },
    now: new Date(),
    clarifyTitles: ['Склад не списывает остаток', 'Склад не принимает приход'],
  });
  // Второй ответ сверх предела канала не пишется.
  await expect(
    postAiMessage(AI, { ticketId: ticket.ticket_id, payload: { kind: 'answer', introId: 'likely_solution', articleId: ids[0]!.article_id, articleNumber: Number(ids[0]!.number), locale: 'ru' }, now: new Date() }),
  ).rejects.toMatchObject({ code: 'transition_refused' });
  await deliverTelegram(account, tgButton(from, `a:p0:${messageId}`));
  expect((await pools.root.query(`select ai_state, ai_handoff_reason from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0]).toEqual({ ai_state: 'handed_off', ai_handoff_reason: 'reply_limit' });
  await pools.root.query(`delete from hdc_settings where code = 'ai.reply_limits'`);
});

test('аккаунт Telegram отвязан: ответ AI-помощника в диалог не уходит (проверка C1, В6)', async () => {
  const number = await solution('Отчёт пустой', 'Отчёт открывается пустым', 'Обновите фильтр периода');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  await pools.root.query(`delete from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(from.id)]);
  const articleId = (await pools.root.query(`select article_id from hdk_articles where number = $1`, [number])).rows[0].article_id as string;
  const messageId = await postAiMessage(AI, {
    ticketId: ticket.ticket_id,
    payload: { kind: 'answer', introId: 'likely_solution', articleId, articleNumber: number, locale: 'ru' },
    now: new Date(),
    mail: { solutionTitle: 'Отчёт пустой', lines: ['1. Обновите фильтр периода'] },
  });
  expect((await botNotices(account.accountId, from.id)).some((r) => r.message_id === messageId)).toBe(false);
});

test('фото и голосовое идут в карантин; голосовое сохраняется audio/ogg; файл больше 20 МБ даёт ссылку (CH-18, CH-30)', async () => {
  const { account, from } = await linked();
  tg.bot.files.set('PHOTO', { path: 'photos/p.jpg', data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) });
  tg.bot.files.set('VOICE', { path: 'voice/v.oga', data: new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x76, 0x6f, 0x69, 0x63, 0x65]) });
  await deliverTelegram(account, tgMessage(from, undefined, { caption: 'Вот так выглядит', photo: [{ file_id: 'PHOTO', file_size: 7, width: 10, height: 10 }] }));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgMessage(from, undefined, { voice: { file_id: 'VOICE', file_size: 11, mime_type: 'audio/ogg' } }));
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const files = (await pools.root.query(`select file_name, mime, scan_status from hdt_attachments where ticket_id = $1 order by created_on`, [ticket.ticket_id])).rows;
  expect(files.map((r) => r.mime)).toEqual(['image/jpeg', 'audio/ogg']);
  expect(files[1].file_name).toMatch(/\.ogg$/);
  expect(box.jobs.sent.filter((j) => j.name === 'attachment.scan')).toHaveLength(2);

  await deliverTelegram(account, tgMessage(from, 'и ещё документ', { document: { file_id: 'BIG', file_name: 'big.pdf', mime_type: 'application/pdf', file_size: 21 * 1024 * 1024 } }));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'file_too_large', mb: 20 });
});

test('ответ сотрудника с проверенным файлом уходит в Telegram документом, непроверенный остаётся в портале', async () => {
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Вопрос'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:question:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1`, [account.accountId])).rows[0].thread_id as string;
  const staff = staffCtx(f.l1);
  const view = await getAgentTicket(staff, ticket.number);
  expect(await postStaffMessage(staff, { number: ticket.number, body: 'Отчёт во вложении', internal: false, seenVersion: view!.version, channelThreadId: threadId })).toEqual({ ok: true });
  const messageId = (await pools.root.query(`select message_id from hdt_ticket_messages where ticket_id = $1 and author_type = 'staff'`, [ticket.ticket_id])).rows[0].message_id as string;
  await box.storage.put('files/report', new TextEncoder().encode('%PDF-1.4 report'), 'application/pdf');
  await pools.root.query(
    `insert into hdt_attachments (org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values
       ($1, $2, $3, $4, 'files/report', 'report.pdf', 'application/pdf', 15, 'clean'),
       ($1, $2, $3, $4, 'quarantine/x1', 'draft.pdf', 'application/pdf', 15, 'pending')`,
    [f.orgA.orgId, ticket.ticket_id, messageId, f.l1.userId],
  );
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.find((s) => s.text.startsWith('Отчёт во вложении'));
  expect(sent?.text).toContain('Файлы к ответу в портале.');
  expect(tg.bot.documents.map((d) => d.name)).toEqual(['report.pdf']);
});

test('HDA2 Б1: текст клиента в личном диалоге после ответа Теза снова ставит первую линию, сторож не передаёт', async () => {
  const number = await solution('Чек не печатается', 'Чек не выходит после оплаты', 'Проверьте принтер чеков');
  const { account, from } = await linked();
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос про чек'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  await pools.root.query(`update hdt_tickets set ai_state = 'active' where ticket_id = $1`, [ticket.ticket_id]);
  const articleId = (await pools.root.query(`select article_id from hdk_articles where number = $1`, [number])).rows[0].article_id as string;
  await postAiMessage(AI, { ticketId: ticket.ticket_id, payload: { kind: 'answer', introId: 'likely_solution', articleId, articleNumber: number, locale: 'ru' }, now: new Date() });
  const before = box.jobs.sent.filter((j) => j.name === 'ai.first_line' && j.data.ticketId === ticket.ticket_id).length;
  await deliverTelegram(account, tgMessage(from, 'Не то, у меня другая ошибка'));
  const clientRows = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' order by created_on desc limit 1`, [ticket.ticket_id])).rows;
  expect(clientRows[0]?.body).toBe('Не то, у меня другая ошибка');
  expect(box.jobs.sent.filter((j) => j.name === 'ai.first_line' && j.data.ticketId === ticket.ticket_id)).toHaveLength(before + 1);
  expect((await pools.root.query(`select ai_state from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].ai_state).toBe('active');
});
