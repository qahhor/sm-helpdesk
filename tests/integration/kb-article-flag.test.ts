import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { flagArticle } from '@/modules/hdk/api/article-flags';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { relatedSolutions } from '@/modules/hdk/api/suggest';
import { myTasks } from '@/modules/hdk/api/tasks';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Статьи в обращении (веха K4, поток Г, задача 12; KB-23; решение 18 плана K4, решение 0237). Пометка "статью нужно
// исправить" из обращения: заметка для сотрудников с номером обращения и комментарием, пометка актуальности
// feedback, задача у владельца статьи, журнал kb.flagged_from_ticket. Сотрудник без уровня автора в пространстве
// статьи получает отказ; комментарий клиенту не виден. Связанные статьи обращения: аудитории public, clients и
// internal, с видом статьи.

const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `kfl${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('kfl-${Date.now()}-${Math.random()}', '{"ru": "Касса"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function article(title: string, text: string, audience: 'public' | 'clients' | 'internal' = 'clients', type: 'instruction' | 'faq' = 'instruction') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: audience === 'public' ? 'clients' : audience, type, moduleId, doc: { version: 1, blocks: [p(text), step('Откройте кассу')] } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [created.articleId]);
  return created;
}

async function ticket(description: string) {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'question', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
}
const notes = (articleId: string) => pools.root.query(`select body, created_by from hdk_staff_notes where article_id = $1`, [articleId]).then((r) => r.rows);
const reason = (articleId: string) => pools.root.query(`select needs_review_reason from hdk_articles where article_id = $1`, [articleId]).then((r) => r.rows[0].needs_review_reason as string | null);

const COMMENT = 'Шаг про закрытие смены устарел: кнопка теперь в меню Касса.';

test('пометка из обращения: заметка с номером обращения и комментарием, пометка feedback, задача у владельца, журнал', async () => {
  const guide = await article('Закрытие кассовой смены', 'Смена закрывается кнопкой Закрыть смену.');
  const { number, ticketId } = await ticket('Не могу закрыть кассовую смену, кнопки нет');
  const flagger = await staffWithRole('agent_l1');
  expect(await flagArticle(staffCtx(flagger), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).toEqual({ marked: true });

  const [note] = await notes(guide.articleId);
  expect(note.created_by).toBe(flagger.userId);
  expect(note.body).toContain(`SUP-${number}`);
  expect(note.body).toContain(COMMENT);
  expect(await reason(guide.articleId)).toBe('feedback');
  // Задача у владельца статьи (автор черновика f.l1): проверка актуальности с причиной feedback.
  const tasks = await myTasks(staffCtx(f.l1));
  expect(tasks.verification).toContainEqual(expect.objectContaining({ number: guide.number, reason: 'feedback' }));
  const [entry] = await audit('kb.flagged_from_ticket');
  expect(entry).toMatchObject({ actor_id: flagger.userId, object_id: guide.articleId, diff: { number: guide.number, ticket: number } });
  // Текст комментария в журнал аудита не попадает: только номера.
  expect(JSON.stringify(entry.diff)).not.toContain('устарел');

  // Повторная пометка, пока статья уже ждёт проверки: заметка добавляется, пометка прежняя.
  expect(await flagArticle(staffCtx(flagger), { number: guide.number, ticketId, comment: 'Ещё одно место.', locale: 'ru' })).toEqual({ marked: false });
  expect(await notes(guide.articleId)).toHaveLength(2);
});

test('без уровня автора в пространстве статьи: отказ, ни заметки, ни пометки; неверный ввод', async () => {
  const guide = await article('Закрытие кассовой смены', 'Смена закрывается кнопкой Закрыть смену.');
  const { ticketId } = await ticket('Не могу закрыть кассовую смену, кнопки нет');
  const outsider = await member('agent_l2', 0, ['clients']);
  await expect(flagArticle(staffCtx(outsider), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).rejects.toMatchObject({ code: 'not_found' });
  const reader = await member('agent_l2', 1, ['clients']);
  await expect(flagArticle(staffCtx(reader), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await notes(guide.articleId)).toHaveLength(0);
  expect(await reason(guide.articleId)).toBeNull();
  expect(await audit('kb.flagged_from_ticket')).toHaveLength(0);

  const l1 = staffCtx(f.l1);
  for (const bad of [
    { number: guide.number, ticketId, comment: '   ', locale: 'ru' },
    { number: guide.number, ticketId, comment: 'а'.repeat(1001), locale: 'ru' },
    { number: guide.number, ticketId: 'not-a-uuid', comment: COMMENT, locale: 'ru' },
  ])
    await expect(flagArticle(l1, bad)).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(flagArticle(l1, { number: guide.number, ticketId: '0190e2a0-0000-7000-8000-000000000000', comment: COMMENT, locale: 'ru' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(flagArticle(await clientCtx(f.aUser) as never, { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
});

test('сбой после заметки не оставляет заметку без пометки: заметка, пометка, журнал и уведомление одной транзакцией', async () => {
  // Задача координатора прохода исправлений K3 и K4 (решение 0237 п. 14 заменено решением 0239): сбой на уведомлении
  // владельцу откатывает и заметку, и пометку.
  const guide = await article('Закрытие кассовой смены', 'Смена закрывается кнопкой Закрыть смену.');
  const { ticketId } = await ticket('Не могу закрыть кассовую смену, кнопки нет');
  const flagger = await staffWithRole('agent_l1');
  await pools.root.query(`create or replace function public.k34_fail_notice() returns trigger language plpgsql as $$ begin if new.kind = 'kb_verify_due' then raise exception 'сбой уведомления'; end if; return new; end $$`);
  await pools.root.query(`create trigger t_k34_fail_notice before insert on hdn_notifications for each row execute function public.k34_fail_notice()`);
  try {
    await expect(flagArticle(staffCtx(flagger), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).rejects.toThrow(/сбой уведомления/);
  } finally {
    await pools.root.query(`drop trigger t_k34_fail_notice on hdn_notifications`);
    await pools.root.query(`drop function public.k34_fail_notice()`);
  }
  expect(await notes(guide.articleId)).toHaveLength(0);
  expect(await reason(guide.articleId)).toBeNull();
  expect(await audit('kb.flagged_from_ticket')).toHaveLength(0);
  // Без сбоя: пометка и её журнал от имени сотрудника, в той же транзакции, что заметка.
  expect(await flagArticle(staffCtx(flagger), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' })).toEqual({ marked: true });
  expect((await audit('kb.needs_review_marked')).map((r) => [r.actor_id, r.diff])).toEqual([[flagger.userId, { number: guide.number, reason: 'feedback' }]]);
});

test('функция пометки в базе: только сотрудник с уровнем 2 в пространстве статьи, только эта пометка', async () => {
  const guide = await article('Закрытие кассовой смены', 'Смена закрывается кнопкой Закрыть смену.');
  const call = (actor: Parameters<typeof asActor>[1]) => asActor(pools.app, actor, (c) => c.query(`select * from app.kb_flag_needs_fix($1)`, [guide.articleId]));
  const reader = await member('agent_l2', 1, ['clients']);
  for (const actor of [reader.actor, f.aUser.actor, { type: 'system', job: 'test' } as const]) await expect(call(actor), actor.type).rejects.toThrow(/уровень автора|только сотрудник/);
  expect(await reason(guide.articleId)).toBeNull();
  // Внутреннюю функцию с актором system роль приложения вызвать не может никем.
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`select * from app.kb_flag_needs_fix_apply($1)`, [guide.articleId]))).rejects.toThrow(/permission denied/);
  // Прямое изменение пометки сотрудником ниже публикующего по-прежнему отклоняет сторож свежести.
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_articles set needs_review_reason = 'feedback', needs_review_since = now() where article_id = $1`, [guide.articleId]))).rejects.toThrow(/актуальность/);
  const author = await staffWithRole('agent_l1');
  expect((await call(author.actor)).rows).toEqual([expect.objectContaining({ article_number: String(guide.number) })]);
  expect(await reason(guide.articleId)).toBe('feedback');
  // Повтор: пометка уже стоит, строк нет.
  expect((await call(author.actor)).rows).toEqual([]);
});

test('комментарий пометки клиенту не виден ни в обращении, ни в статье', async () => {
  const guide = await article('Закрытие кассовой смены', 'Смена закрывается кнопкой Закрыть смену.');
  const { ticketId } = await ticket('Не могу закрыть кассовую смену, кнопки нет');
  await flagArticle(staffCtx(f.l1), { number: guide.number, ticketId, comment: COMMENT, locale: 'ru' });
  const seen = await asActor(pools.app, f.aUser.actor, async (c) => ({
    notes: (await c.query(`select count(*)::int as n from hdk_staff_notes`)).rows[0].n,
    messages: (await c.query(`select count(*)::int as n from hdt_ticket_messages where body like '%устарел%'`)).rows[0].n,
    copies: (await c.query(`select count(*)::int as n from hdk_published where body_text like '%устарел%'`)).rows[0].n,
  }));
  expect(seen).toEqual({ notes: 0, messages: 0, copies: 0 });
});

test('связанные статьи обращения: публичные, для клиентов и внутренние, с видом статьи', async () => {
  const open = await article('Кассовая смена: открытие', 'Кассовая смена открывается кнопкой Открыть смену.', 'public');
  const clients = await article('Кассовая смена: перерыв', 'Кассовая смена ставится на перерыв.', 'clients', 'faq');
  const internal = await article('Кассовая смена: сброс', 'Кассовая смена сбрасывается на сервере.', 'internal');
  const { ticketId } = await ticket('Кассовая смена');
  await pools.root.query(`update hdt_tickets set title = 'Кассовая смена не открывается' where ticket_id = $1`, [ticketId]);
  const related = await relatedSolutions(staffCtx(f.l1), { ticketId });
  const by = new Map(related.map((r) => [r.number, r]));
  expect(by.get(open.number)).toMatchObject({ audience: 'public', type: 'instruction' });
  expect(by.get(clients.number)).toMatchObject({ audience: 'clients', type: 'faq' });
  expect(by.get(internal.number)).toMatchObject({ audience: 'internal', type: 'instruction' });
});
