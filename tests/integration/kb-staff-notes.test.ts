import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor, SystemActor } from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { AGENT_READ_TOOLS } from '@/modules/hda/pref';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { deleteNote, listNotes, saveNote } from '@/modules/hdk/api/staff-notes';
import { requestMachineTranslation } from '@/modules/hdk/api/translations';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { createMcpClient } from '../helpers/mcp-client';
import { seedAgentToken } from './helpers/agent';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 7 (KB-38; ТЗ 18.8, строка 4366; K-I3, строка 4965; 18.12, строка 4911; решение 0207): заметки для
// сотрудников. Заметка хранится отдельно от текста статьи; читает сотрудник с уровнем 1 в пространстве статьи, пишет
// уровень 2, свою заметку автор правит и удаляет, чужую удаляет управляющий (уровень 5). Клиент, посетитель и
// AI-сотрудник не видят ни одной строки (политик для них нет); в модель заметка не уходит ни переводом, ни первой
// линией, ни инструментами сервера MCP.

let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let moduleId: string;
const SECRET = 'ЗАМЕТКА-ДЛЯ-СВОИХ: клиент Бахор просит скидку';
const PUBLIC = { type: 'public' } as const;
let serial = 0;
const newId = () => `sn${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  setEmbedderForTests(createStubEmbedder());
  setLogSinkForTests(() => undefined);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Заказы"}') returning module_id`, [`sn-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setLogSinkForTests(null);
});

/** Решение для клиентов; published: опубликовано публикующим и проиндексировано. */
async function article(published = false) {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Заказ не сохраняется: нет остатка на складе',
    audience: 'clients',
    moduleId,
    doc: { version: 1, blocks: [p('При сохранении заказа выходит ошибка о нехватке остатка на складе'), step('Откройте Склад и проверьте остаток товара')] },
  });
  if (published) {
    const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
    const l2 = staffCtx(await staffWithRole('agent_l2'));
    expect((await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
    await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: created.articleId });
  }
  return created;
}

test('reader level sees notes, author level writes, level 0 sees nothing', async () => {
  const a = await article();
  const author = staffCtx(f.l1);
  const saved = await saveNote(author, { number: a.number, body: `  ${SECRET}  ` });
  // Уровень 1 (product с личным уровнем 1: по умолчанию с K2 он автор "Для клиентов", решение 0211): читает, но не
  // пишет; база тоже не пускает запись.
  const product = await staffWithRole('product');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 1 from hdk_spaces`, [product.userId]);
  const seen = await listNotes(staffCtx(product), { number: a.number });
  expect(seen).toMatchObject({ canWrite: false, notes: [{ noteId: saved.noteId, body: SECRET, authorId: f.l1.userId, mine: false, canEdit: false, canDelete: false }] });
  await expect(saveNote(staffCtx(product), { number: a.number, body: 'Ещё заметка' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rows(product.actor, `insert into hdk_staff_notes (article_id, body) values ($1, 'Взлом')`, [a.articleId])).rejects.toMatchObject({ code: '42501' });
  // Автор видит свою заметку своей и может её править.
  expect(await listNotes(author, { number: a.number })).toMatchObject({ canWrite: true, notes: [{ mine: true, canEdit: true, canDelete: true }] });
  // Уровень 0 в пространстве статьи: статья и заметки ему не видны ни в коде, ни в базе.
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'clients'`, [blind.userId]);
  await expect(listNotes(staffCtx(blind), { number: a.number })).rejects.toMatchObject({ code: 'not_found' });
  expect(await rows(blind.actor, `select 1 from hdk_staff_notes`)).toEqual([]);
  // Заметка хранится отдельно от текста статьи: ни в версии, ни в копии, ни в индексе её нет.
  const text = (await pools.root.query(`select doc::text || title as t from hdk_article_versions where article_id = $1`, [a.articleId])).rows.map((r) => r.t as string).join(' ');
  expect(text).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
  // Пустая заметка и заметка длиннее 5000 знаков отклоняются схемой и базой.
  await expect(saveNote(author, { number: a.number, body: '   ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveNote(author, { number: a.number, body: 'я'.repeat(5001) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(rows(f.l1.actor, `insert into hdk_staff_notes (article_id, body) values ($1, $2)`, [a.articleId, 'я'.repeat(5001)])).rejects.toMatchObject({ code: '23514' });
});

test('author edits own note, level 5 deletes another\'s, with audit rows', async () => {
  const a = await article();
  const author = staffCtx(f.l1);
  const first = await saveNote(author, { number: a.number, body: 'Клиенты путают склад и подразделение' });
  // Другой автор (уровень 2) чужую заметку не правит и не удаляет: код отвечает "нет прав", база не меняет строку.
  const other = await staffWithRole('agent_l1');
  await expect(saveNote(staffCtx(other), { number: a.number, noteId: first.noteId, body: 'Подмена' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(deleteNote(staffCtx(other), { number: a.number, noteId: first.noteId })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await asActor(pools.app, other.actor, (c) => c.query(`update hdk_staff_notes set body = 'Подмена' where note_id = $1`, [first.noteId]))).rowCount).toBe(0);
  expect((await asActor(pools.app, other.actor, (c) => c.query(`delete from hdk_staff_notes where note_id = $1`, [first.noteId]))).rowCount).toBe(0);
  const second = await saveNote(staffCtx(other), { number: a.number, body: 'Проверить на версии 5.12' });
  // Автор правит свою заметку; перенести заметку к другой статье нельзя.
  await saveNote(author, { number: a.number, noteId: first.noteId, body: 'Клиенты путают склад и подразделение, см. обращение' });
  const b = await article();
  await expect(rows(f.l1.actor, `update hdk_staff_notes set article_id = $2 where note_id = $1`, [first.noteId, b.articleId])).rejects.toMatchObject({ code: '42501' });
  // Управляющий (admin, уровень 5) чужую заметку удаляет, но не переписывает: текст заметки это слова её автора.
  const admin = staffCtx(await staffWithRole('admin'));
  await expect(saveNote(admin, { number: a.number, noteId: second.noteId, body: 'Переписано' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await listNotes(admin, { number: a.number })).toMatchObject({ notes: [{ noteId: first.noteId, canEdit: false, canDelete: true }, { noteId: second.noteId, canEdit: false, canDelete: true }] });
  await deleteNote(admin, { number: a.number, noteId: second.noteId });
  // В хронологии: старая заметка первой.
  expect((await listNotes(author, { number: a.number })).notes.map((n) => n.body)).toEqual(['Клиенты путают склад и подразделение, см. обращение']);
  expect((await audit('kb.staff_note_saved')).map((r) => [r.actor_id, r.object_id, r.diff])).toEqual([
    [f.l1.userId, first.noteId, { number: a.number, created: true, length: 36 }],
    [other.userId, second.noteId, { number: a.number, created: true, length: 24 }],
    [f.l1.userId, first.noteId, { number: a.number, created: false, length: 51 }],
  ]);
  expect((await audit('kb.staff_note_deleted')).map((r) => [r.object_id, r.diff])).toEqual([[second.noteId, { number: a.number, authorId: other.userId, own: false }]]);
  // Текста заметки в журнале нет: только длина.
  expect(JSON.stringify(await audit('kb.staff_note_saved'))).not.toContain('подразделение');
});

test('client, public and agent read zero notes (K-I3)', async () => {
  const a = await article(true);
  await saveNote(staffCtx(f.l1), { number: a.number, body: SECRET });
  expect(await rows(f.l1.actor, `select body from hdk_staff_notes`)).toEqual([{ body: SECRET }]);
  const token = await seedAgentToken({ tools: AGENT_READ_TOOLS.filter((tool) => tool !== 'signature_spikes') });
  const system: SystemActor = { type: 'system', job: 'test' };
  expect(await rows(system, `select body from hdk_staff_notes`)).toEqual([{ body: SECRET }]);
  for (const actor of [f.aUser.actor, f.aAdmin.actor, f.bAdmin.actor, PUBLIC, token.actor] as Actor[]) {
    expect(await rows(actor, `select * from hdk_staff_notes`), actor.type).toEqual([]);
    await expect(rows(actor, `insert into hdk_staff_notes (article_id, body) values ($1, 'x')`, [a.articleId]), actor.type).rejects.toMatchObject({ code: '42501' });
  }
  // Представления AI-сотрудника заметки не читают, и ни одно не отдаёт её текста.
  const views = (await pools.root.query(`select viewname, definition from pg_views where schemaname = 'public' and viewname like 'hda_agent_%'`)).rows as { viewname: string; definition: string }[];
  expect(views.length).toBeGreaterThan(0);
  for (const view of views) {
    expect(view.definition, view.viewname).not.toContain('hdk_staff_notes');
    expect(JSON.stringify(await rows(token.actor, `select * from ${view.viewname}`)), view.viewname).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
  }
  // Инструменты сервера MCP: найденное и открытое решение без заметки.
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  const found = (await client.callTool('search_solutions', {})) as { structuredContent?: { items?: { number: number }[] } };
  expect(found.structuredContent!.items!.map((item) => item.number)).toContain(a.number);
  const one = await client.callTool('get_solution', { number: a.number });
  expect(JSON.stringify(found)).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
  expect(JSON.stringify(one)).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
});

test('translation, first line and AI staff prompts never contain a note', async () => {
  const a = await article(true);
  await saveNote(staffCtx(f.l1), { number: a.number, body: SECRET });
  // Машинный перевод: в модель уходит только текст статьи.
  expect(await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' })).toBe('started');
  await runTranslationJob({ type: 'system', job: 'kb.translate' }, { articleId: a.articleId, locale: 'uz' });
  // Первая линия: найденное решение уходит в модель без заметки.
  const { number } = await createTicket(await clientCtx(f.aUser), { description: 'При сохранении заказа ошибка: нет остатка на складе', type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  expect(await runFirstLine({ type: 'system', job: 'ai.first_line' }, ticketId)).toMatchObject({ status: 'answered', articleId: a.articleId });
  expect(stub.calls.length).toBeGreaterThanOrEqual(2);
  expect(stub.calls.some((call) => call.data.includes('Откройте Склад'))).toBe(true);
  for (const call of stub.calls) {
    expect(call.data).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
    expect(call.system).not.toContain('ЗАМЕТКА-ДЛЯ-СВОИХ');
  }
});
