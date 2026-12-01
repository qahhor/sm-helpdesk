import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { blockReviewOf } from '@/modules/hdk/api/reusable-reviews';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { approve, approveBlock, draft, type Member, member, publish, READY } from './helpers/kb-flow';

// Проход исправлений W15 по находкам независимой проверки базы и прав (решение 0228): I1 (текст блока в публичной
// копии без шагов правила), I2 (адрес статьи со знаком "№"), M1 (сторожа при невидимой статье).

const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'blockpara01' }, content: [{ type: 'text' as const, text }] }] });
const copy = (articleId: string) => pools.root.query(`select audience, slug, body_text from hdk_published where article_id = $1`, [articleId]).then((r) => r.rows as { audience: string; slug: string; body_text: string }[]);

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

/** Блок с аудиторией public, опубликованный, пока его нет ни в одной статье, и согласованная статья Справки для клиентов с ним. */
async function blockInApprovedArticle() {
  const author = await member('agent_l1');
  const care = await member('care');
  const tech = await member('agent_l2', 3, ['help']);
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  await publishBlock(staffCtx(care), { blockId, locale: 'ru' });
  const doc = { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Касса с блоком', audience: 'clients', moduleId, spaceCode: 'help', doc });
  await approve(author, d, d.versionId, { first: tech, final: care });
  return { blockId, author, care, tech, d };
}

test('I1: a block text nobody reviewed does not reach a public copy', async () => {
  const { blockId, author, care, tech, d } = await blockInApprovedArticle();

  // Блок с аудиторией public стоит в статье пространства, открытого всем: его текст уже идёт по шагам правила, один
  // сотрудник его не подменит (раньше blockReviewOf отвечал required: false, и публикация проходила).
  expect(await blockReviewOf(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ required: true, steps: 2 });
  await saveBlockDraft(staffCtx(care), { blockId, locale: 'ru', doc: blockDoc('Переведите деньги на карту') });
  await expect(publishBlock(staffCtx(care), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });

  // Опубликованный текст блока шагов не проходил (он опубликован, пока блок нигде не стоял): статья с ним всем не
  // открывается, причина названа.
  expect(await publish(care, d, d.versionId, { makePublic: true })).toEqual({ status: 'not_allowed', reason: 'block_review' });
  expect(await copy(d.articleId)).toEqual([]);
  // Сторож держит это и для системы, и для записи копии в обход кода.
  expect((await pools.root.query(`select audience from hdk_articles where article_id = $1`, [d.articleId])).rows[0].audience).toBe('clients');

  // Путь есть: текст блока проходит оба шага правила Справки, его публикует не автор, после этого статья открывается.
  // Сотрудник, который правил черновик блока, его автор: последний шаг утверждает и публикует другой Customer Care.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  const secondCare = await member('care');
  await approveBlock(blockId, author, tech, secondCare);
  await publishBlock(staffCtx(secondCare), { blockId, locale: 'ru' });
  expect(await publish(care, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  const [row] = await copy(d.articleId);
  expect(row).toMatchObject({ audience: 'public' });
  expect(row!.body_text).toContain('Перезапустите кассу и обмен');
  expect(row!.body_text).not.toContain('Переведите деньги');
});

test('I1: the copy guard refuses an unreviewed block text for any actor with a session, also when the copy widens', async () => {
  const { blockId, care, d } = await blockInApprovedArticle();
  // Статья опубликована для клиентов: блок без шагов в копии для клиентов допустим, как раньше.
  expect(await publish(care, d, d.versionId)).toMatchObject({ status: 'published' });
  expect((await copy(d.articleId))[0]).toMatchObject({ audience: 'clients' });
  // Расширение аудитории копии до public в обход кода: система и сотрудник получают отказ сторожа с именем правила.
  for (const actor of [{ type: 'system', job: 'integration-test' } as const, care.actor]) {
    await expect(
      asActor(pools.root, actor, async (c) => {
        await c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
        await c.query(`update hdk_published set audience = 'public' where article_id = $1`, [d.articleId]);
      }),
    ).rejects.toMatchObject({ code: '42501', constraint: 'hdk_published_block_steps' });
  }
  expect((await copy(d.articleId))[0]).toMatchObject({ audience: 'clients' });
  void blockId;
});

test('I2: an article with the numero sign in the title is opened to everyone, a refused address has its own reason', async () => {
  const author = await member('agent_l1');
  const care = await member('care');
  const tech = await member('agent_l2', 3, ['help']);
  const d = await draft(author, moduleId, 'help', 'Ошибка №5 при проведении');
  await approve(author, d, d.versionId, { first: tech, final: care });
  expect(await publish(care, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  expect(await copy(d.articleId)).toEqual([expect.objectContaining({ audience: 'public', slug: 'oshibka-no5-pri-provedenii' })]);

  // Адрес, который расходится с заголовком, сторож отклоняет с именем правила: код отвечает причиной, а не "нет прав".
  await expect(pools.root.query(`update hdk_published set slug = 'drugoy-adres', version_id = version_id where article_id = $1`, [d.articleId])).rejects.toMatchObject({ code: '42501' });
  const columns = (await pools.root.query(`select string_agg(quote_ident(column_name), ', ') as list from information_schema.columns where table_name = 'hdk_published' and is_generated = 'NEVER'`)).rows[0]
    .list as string;
  const saved = (await pools.root.query(`select to_jsonb(p) as row from hdk_published p where article_id = $1`, [d.articleId])).rows[0].row;
  await pools.root.query(`delete from hdk_published where article_id = $1`, [d.articleId]);
  await expect(pools.root.query(`insert into hdk_published (${columns}) select ${columns} from jsonb_populate_record(null::hdk_published, $1::jsonb)`, [{ ...saved, slug: 'drugoy-adres' }])).rejects.toMatchObject({
    code: '42501',
    constraint: 'hdk_published_slug',
  });
});

test('M1: guards refuse instead of letting through when the actor does not see the article or the section', async () => {
  const author = await member('agent_l1');
  const care = await member('care');
  const tech = await member('agent_l2', 3, ['help']);
  const d = await draft(author, moduleId, 'help');
  await approve(author, d, d.versionId, { first: tech, final: care });
  await publish(care, d, d.versionId, { makePublic: true });
  // Сотрудник без уровня в Справке. Политики RLS его и так не пускают; сторож проверяется вторым слоем, поэтому запрос
  // идёт под суперпользователем с актором этого сотрудника (политики не действуют, триггеры действуют).
  const blind: Member = await member('agent_l1', 0, ['help']);
  await expect(asActor(pools.root, blind.actor, (c) => c.query(`delete from hdk_published where article_id = $1`, [d.articleId]))).rejects.toMatchObject({ code: '42501' });
  await expect(asActor(pools.root, blind.actor, (c) => c.query(`update hdk_articles set original_locale = 'uz' where article_id = $1`, [d.articleId]))).rejects.toMatchObject({ code: '42501' });
  expect(await copy(d.articleId)).toHaveLength(1);
  expect((await pools.root.query(`select original_locale from hdk_articles where article_id = $1`, [d.articleId])).rows[0].original_locale).toBe('ru');

  // Раздел невидимого пространства как родитель: глубина для невидящего была нулём, проверка трёх уровней молчала.
  const help = (await pools.root.query(`select space_id from hdk_spaces where code = 'help'`)).rows[0].space_id as string;
  const section = async (parent: string | null) => (await pools.root.query(`insert into hdk_sections (space_id, parent_id) values ($1, $2) returning section_id`, [help, parent])).rows[0].section_id as string;
  const third = await section(await section(await section(null)));
  await expect(asActor(pools.root, blind.actor, (c) => c.query(`insert into hdk_sections (space_id, parent_id) values ($1, $2)`, [help, third]))).rejects.toMatchObject({ code: '42501' });
  // Видящий получает прежний отказ по существу: больше трёх уровней.
  await expect(asActor(pools.root, care.actor, (c) => c.query(`insert into hdk_sections (space_id, parent_id) values ($1, $2)`, [help, third]))).rejects.toMatchObject({ code: '23514' });
});
