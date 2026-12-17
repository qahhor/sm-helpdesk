import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { bulkAddTag, bulkMove, bulkSetOwner } from '@/modules/hdk/api/bulk';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { saveTag } from '@/modules/hdk/api/tags';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K2, задача 8 (KB-55; ТЗ 18.9 строка 4531; решение 20 плана K2): массовые действия со статьями. До 200 статей
// одной транзакцией, права по каждой статье, отказы перечислены, журнал по каждой статье и одна строка kb.bulk_action.

type Member = Awaited<ReturnType<typeof staffWithRole>>;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const READY = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается при проведении'), step('step000001', 'Откройте раздел Склад'), step('step000002', 'Проведите документ')] };

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const placeOf = (number: number) =>
  pools.root.query(`select s.code, a.section_id from hdk_articles a join hdk_spaces s using (space_id) where a.number = $1`, [number]).then((r) => r.rows[0] as { code: string; section_id: string | null });

async function member(role: Parameters<typeof staffWithRole>[0], levels: Record<string, number> = {}): Promise<Member> {
  const m = await staffWithRole(role);
  for (const [code, level] of Object.entries(levels)) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, $3)`, [await spaceId(code), m.userId, level]);
  return m;
}

async function section(code: string, name: string): Promise<string> {
  const id = (await pools.root.query(`insert into hdk_sections (space_id, parent_id, position) values ($1, null, 1) returning section_id`, [await spaceId(code)])).rows[0].section_id as string;
  await pools.root.query(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [id, name, `s-${id.slice(0, 8)}`]);
  return id;
}

async function draft(author: Member, spaceCode: 'help' | 'clients' | 'internal' = 'clients', title = 'Остаток не списывается'): Promise<number> {
  const audience = spaceCode === 'internal' ? 'internal' : 'clients';
  return (await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, spaceCode, doc: READY })).number;
}

async function published(publisher: Member): Promise<number> {
  const number = await draft(publisher);
  const state = await solutionEditorState(staffCtx(publisher), { number });
  const outcome = await publishSolution(staffCtx(publisher), { number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
  expect(outcome.status).toBe('published');
  return number;
}

test('bulk move checks the level per article and reports refusals', async () => {
  // Первая линия с личным уровнем читателя в Справке: статьи Справки видит, но не переносит.
  const actor = await member('agent_l1', { help: 1 });
  const helpAuthor = await member('agent_l1');
  const a1 = await draft(actor);
  const a2 = await draft(actor);
  const foreign = await draft(helpAuthor, 'help');
  const target = await section('clients', 'Возвраты');
  const result = await bulkMove(staffCtx(actor), { numbers: [a1, a2, foreign, 999_999], spaceCode: 'clients', sectionId: target });
  expect(result.done).toEqual([a1, a2]);
  // Статья Справки видна, но уровня автора там нет; номера, которого не видно, нет вовсе.
  expect(result.refused).toEqual([
    { number: foreign, reason: 'forbidden' },
    { number: 999_999, reason: 'not_found' },
  ]);
  expect(await placeOf(a1)).toEqual({ code: 'clients', section_id: target });
  expect(await placeOf(foreign)).toEqual({ code: 'help', section_id: null });
  // Журнал: строка переноса по каждой перенесённой статье и одна строка итога с числами.
  expect((await audit('solution.space_changed')).map((r) => r.diff.number)).toEqual([a1, a2]);
  expect(await audit('kb.bulk_action')).toEqual([
    expect.objectContaining({ actor_id: actor.userId, diff: expect.objectContaining({ action: 'move', total: 4, done: 2, refused: 2, spaceCode: 'clients' }) }),
  ]);
});

test('bulk move of published articles needs level 4 in both spaces', async () => {
  // Публикующий в "Для клиентов", в Справке только автор: черновик переносится, опубликованная статья нет (решение 14).
  const actor = await member('agent_l2', { clients: 4, help: 2 });
  const pub = await published(actor);
  const plain = await draft(actor);
  const first = await bulkMove(staffCtx(actor), { numbers: [pub, plain], spaceCode: 'help', sectionId: null });
  expect(first).toEqual({ done: [plain], refused: [{ number: pub, reason: 'forbidden' }] });
  expect((await placeOf(pub)).code).toBe('clients');
  // С уровнем публикующего в обоих пространствах переносится и опубликованная.
  await pools.root.query(`update hdk_space_members set level = 4 where user_id = $1`, [actor.userId]);
  expect(await bulkMove(staffCtx(actor), { numbers: [pub], spaceCode: 'help', sectionId: null })).toEqual({ done: [pub], refused: [] });
  expect((await placeOf(pub)).code).toBe('help');
});

test('bulk move refuses an article wider than the target space and a section of another space', async () => {
  const actor = await member('agent_l2');
  const a = await draft(actor);
  const helpSection = await section('help', 'Заказы');
  // Статья "для клиентов" во "Внутреннее" не помещается: отказ этой статьи, а не всей операции.
  expect(await bulkMove(staffCtx(actor), { numbers: [a], spaceCode: 'internal', sectionId: null })).toEqual({ done: [], refused: [{ number: a, reason: 'conflict' }] });
  // Раздел другого пространства: неверный ввод целиком.
  await expect(bulkMove(staffCtx(actor), { numbers: [a], spaceCode: 'clients', sectionId: helpSection })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await placeOf(a)).toEqual({ code: 'clients', section_id: null });
});

test('bulk owner change needs an owner with author level', async () => {
  const actor = await member('agent_l2');
  const a1 = await draft(actor);
  const a2 = await draft(actor);
  const author = await member('agent_l1');
  // Читатель: личный уровень 1 (product с K2 автор "Для клиентов", ТЗ 18.5, решение 0211).
  const reader = await member('product', { clients: 1 });
  // Владелец без уровня автора в пространстве статьи не назначается ни одной статье.
  expect(await bulkSetOwner(staffCtx(actor), { numbers: [a1, a2], ownerId: reader.userId })).toEqual({
    done: [],
    refused: [
      { number: a1, reason: 'owner_level' },
      { number: a2, reason: 'owner_level' },
    ],
  });
  expect(await bulkSetOwner(staffCtx(actor), { numbers: [a1, a2], ownerId: author.userId })).toEqual({ done: [a1, a2], refused: [] });
  const owners = await pools.root.query(`select owner_id from hdk_articles where number = any ($1::bigint[])`, [[a1, a2]]);
  expect(owners.rows.map((r) => r.owner_id)).toEqual([author.userId, author.userId]);
  expect((await audit('kb.owner_changed')).map((r) => r.diff)).toEqual([
    expect.objectContaining({ number: a1, from: actor.userId, to: author.userId }),
    expect.objectContaining({ number: a2, from: actor.userId, to: author.userId }),
  ]);
  // Автор чужой статьи владельца не меняет: это делает публикующий или сам владелец.
  const other = await member('agent_l1');
  expect(await bulkSetOwner(staffCtx(other), { numbers: [a1], ownerId: other.userId })).toEqual({ done: [], refused: [{ number: a1, reason: 'forbidden' }] });
  expect(await bulkSetOwner(staffCtx(author), { numbers: [a1], ownerId: other.userId })).toEqual({ done: [a1], refused: [] });
});

test('bulk tag writes an audit row per article and one summary', async () => {
  const actor = await member('agent_l1');
  const a1 = await draft(actor);
  const a2 = await draft(actor);
  const { tagId } = await saveTag(staffCtx(actor), { name: { ru: 'Склад' } });
  expect(await bulkAddTag(staffCtx(actor), { numbers: [a1, a2], tagId })).toEqual({ done: [a1, a2], refused: [] });
  const tagged = await pools.root.query(`select a.number from hdk_article_tags t join hdk_articles a using (article_id) where t.tag_id = $1 order by a.number`, [tagId]);
  expect(tagged.rows.map((r) => Number(r.number))).toEqual([a1, a2]);
  expect((await audit('kb.article_tagged')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: a1, added: [tagId] }), expect.objectContaining({ number: a2, added: [tagId] })]);
  expect(await audit('kb.bulk_action')).toEqual([expect.objectContaining({ diff: expect.objectContaining({ action: 'tag', total: 2, done: 2, refused: 0, tagId }) })]);
  // Повтор: тег уже стоит, статьи в итоге среди сделанных, лишних строк журнала нет.
  expect(await bulkAddTag(staffCtx(actor), { numbers: [a1], tagId })).toEqual({ done: [a1], refused: [] });
  expect(await audit('kb.article_tagged')).toHaveLength(2);
  // Неизвестный тег: неверный ввод.
  await expect(bulkAddTag(staffCtx(actor), { numbers: [a1], tagId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('more than 200 articles is refused', async () => {
  const actor = await member('agent_l2');
  const numbers = Array.from({ length: 201 }, (_, i) => i + 1);
  await expect(bulkMove(staffCtx(actor), { numbers, spaceCode: 'clients', sectionId: null })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(bulkSetOwner(staffCtx(actor), { numbers: [], ownerId: actor.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await audit('kb.bulk_action')).toEqual([]);
});

// План HDK2, К14: внутри точки сохранения Drizzle кладёт код ошибки базы в cause. Отказ базы по одной статье пачки это
// строка refused, а не 500 на всё действие. Триггер только на одну статью этого теста.
const BULK_TRIGGER = 'hdk2_bulk_refuse';
afterEach(async () => {
  await pools.root.query(`drop trigger if exists ${BULK_TRIGGER} on hdk_articles`);
  await pools.root.query(`drop function if exists app.${BULK_TRIGGER}()`);
});

test('HDK2 К14: отказ базы по одной статье пачки даёт refused, остальные сделаны', async () => {
  const actor = await member('agent_l2');
  const a1 = await draft(actor);
  const a2 = await draft(actor);
  const a3 = await draft(actor);
  const author = await member('agent_l1');
  await pools.root.query(
    `create function app.${BULK_TRIGGER}() returns trigger language plpgsql as $$
     begin
       if new.number = ${a2} then raise exception 'hdk2: отказ для теста' using errcode = '42501'; end if;
       return new;
     end $$`,
  );
  await pools.root.query(`create trigger ${BULK_TRIGGER} before update on hdk_articles for each row execute function app.${BULK_TRIGGER}()`);
  expect(await bulkSetOwner(staffCtx(actor), { numbers: [a1, a2, a3], ownerId: author.userId })).toEqual({ done: [a1, a3], refused: [{ number: a2, reason: 'forbidden' }] });
  const owners = await pools.root.query(`select number::int, owner_id from hdk_articles where number = any ($1::bigint[]) order by number`, [[a1, a2, a3]]);
  expect(owners.rows.map((r) => r.owner_id)).toEqual([author.userId, actor.userId, author.userId]);
});
