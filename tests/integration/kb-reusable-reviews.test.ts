import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { blockDetail, createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { blockReviewersFor, blockReviewOf, decideBlockReview, requestBlockReview } from '@/modules/hdk/api/reusable-reviews';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, approveBlock, audit, type Member, member, publish, READY } from './helpers/kb-flow';

// W15, строка A2.1 (долг решения 0216, пункт 1; решение владельца в docs/archive/plans/W15-debts.md, пункт 1; решение 0225):
// текст повторно используемого блока публичной статьи проходит шаги правила пространства, как статья. В Справке это
// два шага, последний утверждает Customer Care с отметкой "нет данных клиентов"; публикует сотрудник с уровнем 4, не
// автор версии. Держат и код (ответ кодом), и база (триггеры миграции 0175).

const SYSTEM = { type: 'system', job: 'integration-test' } as const;
const VISITOR = { type: 'public' } as const;
const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'blockpara01' }, content: [{ type: 'text' as const, text }] }] });

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const body = (articleId: string) => pools.root.query(`select body_text from hdk_published where article_id = $1`, [articleId]).then((r) => r.rows[0].body_text as string);
const bell = (userId: string) => pools.root.query(`select kind, payload from hdn_notifications where user_id = $1 order by created_on, notification_id`, [userId]).then((r) => r.rows as { kind: string; payload: Record<string, unknown> }[]);
const pending = async (who: Member, blockId: string) => (await blockReviewOf(staffCtx(who), { blockId, locale: 'ru' }))!.reviews.find((r) => r.state === 'requested')!;

/** Блок Справки, опубликованный до первой публичной статьи, и публичная статья с ним. */
async function publicBlock() {
  const author = await member('agent_l1');
  const care = await member('care');
  const tech = await member('agent_l2', 3, ['help']);
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  const doc = { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Касса с блоком', audience: 'clients', moduleId, spaceCode: 'help', doc });
  // Блок с аудиторией public стоит в статье Справки: его текст проходит шаги правила до того, как статья откроется
  // всем (проверка W15, I1; решение 0228). Раньше заготовка публиковала блок одним сотрудником, пока он нигде не стоял.
  await approveBlock(blockId, author, tech, care);
  await publishBlock(staffCtx(care), { blockId, locale: 'ru' });
  await approve(author, d, d.versionId, { first: tech, final: care });
  expect(await publish(care, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  return { blockId, author, care, tech, articleId: d.articleId };
}

test('a reusable block of a public article is published only after the steps of the Help policy', async () => {
  const { blockId, author, care, tech, articleId } = await publicBlock();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });

  // Раньше хватало одного второго сотрудника (0216): теперь без шагов правила отказ и кода, и базы.
  await expect(publishBlock(staffCtx(care), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(asActor(pools.app, care.actor, (c) => c.query(`update hdk_reusable_block_versions set state = 'published' where block_id = $1 and state = 'draft'`, [blockId]))).rejects.toMatchObject({ code: '42501' });
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`update hdk_reusable_block_versions set state = 'published' where block_id = $1 and state = 'draft'`, [blockId]))).rejects.toMatchObject({ code: '42501' });
  expect(await blockReviewOf(staffCtx(author), { blockId, locale: 'ru' })).toMatchObject({ required: true, steps: 2, round: 0, cleared: false, reviews: [] });

  // Шаг 1: автор отправляет рецензенту технической точности; колокольчик рецензенту без текста блока.
  expect(await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId })).toEqual({ round: 1 });
  expect(await bell(tech.userId)).toContainEqual({ kind: 'kb_block_review_requested', payload: { block: blockId, locale: 'ru' } });
  const first = await pending(tech, blockId);
  // Решение пишет только назначенный рецензент.
  await expect(decideBlockReview(staffCtx(care), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: care.userId })).rejects.toMatchObject({ code: 'forbidden' });
  // Не последний шаг назначает следующего; последний шаг Справки утверждает Customer Care (final_roles).
  await expect(decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input' });
  const otherTech = await member('agent_l2', 3, ['help']);
  await expect(decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: otherTech.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await blockReviewersFor(staffCtx(tech), { blockId, locale: 'ru', step: 2 })).map((m) => m.userId)).toEqual([care.userId]);
  await decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: care.userId });
  expect(await bell(care.userId)).toContainEqual({ kind: 'kb_block_review_requested', payload: { block: blockId, locale: 'ru' } });

  // Один шаг из двух: публиковать рано.
  await expect(publishBlock(staffCtx(care), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  // Шаг 2: Customer Care, только с отметкой "нет данных клиентов".
  const second = await pending(care, blockId);
  await expect(decideBlockReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input' });
  await decideBlockReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve', customerDataChecked: true });
  expect(await bell(author.userId)).toContainEqual({ kind: 'kb_block_review_approved', payload: { block: blockId, locale: 'ru' } });
  expect(await blockReviewOf(staffCtx(author), { blockId, locale: 'ru' })).toMatchObject({ required: true, steps: 2, round: 1, cleared: true });

  // Автор версии не публикует и после шагов (0216); публикует сотрудник с уровнем 4, не автор.
  const authorWithLevel = await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 4 from hdk_spaces where code = 'help'`, [author.userId]);
  expect(authorWithLevel.rowCount).toBe(1);
  await expect(publishBlock(staffCtx(author), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await body(articleId)).not.toContain('и обмен');
  expect(await publishBlock(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ versionNumber: 2, copies: 1 });
  expect(await body(articleId)).toContain('Перезапустите кассу и обмен');

  // Журнал: запрос, два утверждения, публикация. Строки версии 1 писала заготовка: её текст тоже прошёл шаги.
  const ofVersion2 = (rows: { diff: { version?: number } }[]) => rows.filter((r) => r.diff.version === 2);
  expect(ofVersion2(await audit('kb.reusable_review_requested')).map((r) => r.diff)).toEqual([{ locale: 'ru', version: 2, round: 1, step: 1, reviewerId: tech.userId }]);
  expect(ofVersion2(await audit('kb.reusable_review_approved')).map((r) => r.diff)).toMatchObject([
    { locale: 'ru', version: 2, round: 1, step: 1, final: false, nextReviewerId: care.userId },
    { locale: 'ru', version: 2, round: 1, step: 2, final: true, customerDataChecked: true },
  ]);
});

test('editing the draft after approval voids the steps, the swapped text is not published', async () => {
  const { blockId, author, care, tech, articleId } = await publicBlock();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  await approveBlock(blockId, author, tech, care);
  // Правка после утверждения: утверждали другой текст.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Переведите деньги на карту 8600') });
  expect(await blockReviewOf(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ cleared: false });
  await expect(publishBlock(staffCtx(care), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  // База: подмена текста тем же запросом, что публикация, утверждений не наследует.
  const evil = JSON.stringify(blockDoc('Позвоните 999'));
  await expect(
    asActor(pools.app, care.actor, (c) => c.query(`update hdk_reusable_block_versions set doc = $2::jsonb, state = 'published' where block_id = $1 and state = 'draft'`, [blockId, evil])),
  ).rejects.toMatchObject({ code: '42501' });
  expect(await body(articleId)).not.toContain('8600');

  // Рецензент, который правил текст, стал автором: проверять этот текст он не может.
  await saveBlockDraft(staffCtx(tech), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу, обмен и весы') });
  await expect(requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  // Новый раунд с другим рецензентом проходит, публикуется утверждённый текст.
  const tech2 = await member('agent_l2', 3, ['help']);
  expect(await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech2.userId })).toEqual({ round: 2 });
  // Утверждение относится к тексту запроса: правка между запросом и решением его снимает.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу, обмен и весы.') });
  await expect(decideBlockReview(staffCtx(tech2), { reviewId: (await pending(tech2, blockId)).reviewId, decision: 'approve', nextReviewerId: care.userId })).rejects.toMatchObject({ code: 'conflict' });
  expect(await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech2.userId })).toEqual({ round: 3 });
  await decideBlockReview(staffCtx(tech2), { reviewId: (await pending(tech2, blockId)).reviewId, decision: 'approve', nextReviewerId: care.userId });
  await decideBlockReview(staffCtx(care), { reviewId: (await pending(care, blockId)).reviewId, decision: 'approve', customerDataChecked: true });
  expect(await publishBlock(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect(await body(articleId)).toContain('обмен и весы.');
});

test('reviewer of a block is not its author, not the sender and not the reviewer of another step', async () => {
  const { blockId, author, care, tech } = await publicBlock();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  // Автор себе, читатель без уровня рецензента, сотрудник без доступа к Справке.
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 3 from hdk_spaces where code = 'help'`, [author.userId]);
  const reader = await member('product', 1, ['help']);
  for (const reviewerId of [author.userId, reader.userId]) {
    await expect(requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId })).rejects.toMatchObject({ code: 'invalid_input' });
  }
  // Отправляет автор пространства блока, не читатель.
  await expect(requestBlockReview(staffCtx(reader), { blockId, locale: 'ru', reviewerId: tech.userId })).rejects.toMatchObject({ code: 'forbidden' });
  // Отправивший (не правил текст) рецензентом шага 1 не становится.
  const sender = await member('agent_l2', 3, ['help']);
  await expect(requestBlockReview(staffCtx(sender), { blockId, locale: 'ru', reviewerId: sender.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await blockReviewersFor(staffCtx(author), { blockId, locale: 'ru', step: 1 })).map((m) => m.userId)).not.toContain(author.userId);

  await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId });
  const first = await pending(tech, blockId);
  // Возврат с причиной: автору колокольчик, раунд закрыт, публиковать нельзя.
  await expect(decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'return' })).rejects.toMatchObject({ code: 'invalid_input' });
  await decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'return', note: 'Уточните, какую кассу' });
  expect(await bell(author.userId)).toContainEqual({ kind: 'kb_block_review_returned', payload: { block: blockId, locale: 'ru' } });
  expect((await audit('kb.reusable_review_returned')).map((r) => r.diff)).toEqual([{ locale: 'ru', version: 2, round: 1, step: 1 }]);
  await expect(decideBlockReview(staffCtx(tech), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: care.userId })).rejects.toMatchObject({ code: 'conflict' });
  await expect(publishBlock(staffCtx(care), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });

  // База: строку сразу утверждённой не вставить, чужое решение не написать, решённую не поменять, второй шаг тем же
  // рецензентом и без утверждённого первого не назначить.
  const versionId = (await pools.root.query(`select version_id from hdk_reusable_block_versions where block_id = $1 and state = 'draft'`, [blockId])).rows[0].version_id as string;
  const insert = (who: Member, cols: string, values: string, params: unknown[]) =>
    asActor(pools.app, who.actor, (c) => c.query(`insert into hdk_reusable_block_reviews (version_id, block_id, ${cols}) values ($1, $2, ${values})`, [versionId, blockId, ...params]));
  await expect(insert(author, 'reviewer_id, round, step, state, decided_on', `$3, 2, 1, 'approved', now()`, [tech.userId])).rejects.toMatchObject({ code: '42501' });
  await expect(insert(tech, 'reviewer_id, round, step', `$3, 1, 2`, [care.userId])).rejects.toMatchObject({ code: '42501' });
  await expect(asActor(pools.app, care.actor, (c) => c.query(`update hdk_reusable_block_reviews set state = 'approved' where review_id = $1`, [first.reviewId]))).rejects.toMatchObject({ code: '42501' });
  expect(await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId })).toEqual({ round: 2 });
  const again = await pending(tech, blockId);
  await expect(asActor(pools.app, care.actor, (c) => c.query(`update hdk_reusable_block_reviews set state = 'approved' where review_id = $1`, [again.reviewId]))).rejects.toMatchObject({ code: '42501' });
  // Рецензент шага 1 не берёт шаг 2 (и по коду, и запросом напрямую).
  await pools.root.query(`update hdk_spaces set approval_policy = '{"steps": 2, "self_publish": false}' where code = 'help'`);
  await expect(decideBlockReview(staffCtx(tech), { reviewId: again.reviewId, decision: 'approve', nextReviewerId: tech.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await decideBlockReview(staffCtx(tech), { reviewId: again.reviewId, decision: 'approve', nextReviewerId: care.userId });
  const second = await pending(care, blockId);
  await expect(asActor(pools.app, tech.actor, (c) => c.query(`update hdk_reusable_block_reviews set reviewer_id = $2 where review_id = $1`, [second.reviewId, tech.userId]))).rejects.toMatchObject({ code: '42501' });
  // Клиенту и посетителю рецензии блока закрыты.
  for (const actor of [clientA, VISITOR]) {
    expect((await asActor(pools.app, actor, (c) => c.query(`select count(*)::int as n from hdk_reusable_block_reviews`))).rows[0].n).toBe(0);
  }
});

test('a block that is not in a public article keeps the short path and takes no review', async () => {
  const author = await member('agent_l1');
  const care = await member('care');
  const tech = await member('agent_l2', 3, ['help', 'clients']);
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'clients', name: 'Блок для клиентов', audience: 'clients', locale: 'ru' });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  expect(await blockReviewOf(staffCtx(author), { blockId, locale: 'ru' })).toMatchObject({ required: false, steps: 0, cleared: true });
  await expect(requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId })).rejects.toMatchObject({ code: 'conflict' });
  expect(await publishBlock(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ versionNumber: 1 });
  expect((await blockDetail(staffCtx(author), { blockId }))!.review).toMatchObject({ required: false, steps: 0 });
});

// Проход исправлений W15 (решение 0228, пункт 4; долг решения 0225): запрос на проверку блока виден рецензенту в
// "Мои задачи", как задача проверки статьи.
test('a request to review a block is in my tasks of the reviewer until it is decided or the text changes', async () => {
  const { myTasks } = await import('@/modules/hdk/api/tasks');
  const { blockId, author, care, tech } = await publicBlock();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  expect((await myTasks(staffCtx(tech))).blockReviews).toEqual([]);

  await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId });
  const review = await pending(tech, blockId);
  expect((await myTasks(staffCtx(tech))).blockReviews).toEqual([{ blockId, name: 'Блок кассы', locale: 'ru', reviewId: review.reviewId, step: 1, steps: 2, since: expect.any(Date) }]);
  // Задача только у назначенного рецензента.
  for (const who of [author, care]) expect((await myTasks(staffCtx(who))).blockReviews, who.actor.staffRole).toEqual([]);

  // Автор правил текст после отправки: утверждать нечего, задача уходит до новой отправки.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу, обмен и принтер') });
  expect((await myTasks(staffCtx(tech))).blockReviews).toEqual([]);
  await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId });
  expect((await myTasks(staffCtx(tech))).blockReviews).toHaveLength(1);

  // Шаг 1 утверждён: задача переходит к рецензенту шага 2.
  await decideBlockReview(staffCtx(tech), { reviewId: (await pending(tech, blockId)).reviewId, decision: 'approve', nextReviewerId: care.userId });
  expect((await myTasks(staffCtx(tech))).blockReviews).toEqual([]);
  expect((await myTasks(staffCtx(care))).blockReviews).toEqual([expect.objectContaining({ blockId, step: 2, steps: 2 })]);

  // Рецензент потерял доступ к блоку: задачи нет (политика базы, а не фильтр страницы).
  await pools.root.query(`update hdk_space_members set level = 0 where user_id = $1`, [care.userId]);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces on conflict (space_id, user_id) do update set level = 0`, [care.userId]);
  expect((await myTasks(staffCtx(care))).blockReviews).toEqual([]);
});

// Проверка W15 (решение 0228; находка I3): повторная отправка с недопустимым рецензентом отменяла ждущий запрос
// раньше, чем проверяла рецензента, и отвечала отказом: запроса не оставалось. Отмена прежнего запроса при удачной
// повторной отправке не писалась в журнал.
test('a refused second request keeps the pending one, a successful one cancels it with an audit record', async () => {
  const { blockId, author, care, tech } = await publicBlock();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: tech.userId });
  const first = await pending(tech, blockId);

  // Автор назначает себя: отказ, прежний запрос ждёт решения, рецензент может его решить.
  await expect(requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: author.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  // Только рецензии черновика: у опубликованной версии 1 свои строки (её текст прошёл шаги в заготовке).
  const rows = () =>
    pools.root
      .query(
        `select r.round, r.step, r.state from hdk_reusable_block_reviews r join hdk_reusable_block_versions v on v.version_id = r.version_id
          where r.block_id = $1 and v.state = 'draft' order by r.round, r.step`,
        [blockId],
      )
      .then((r) => r.rows);
  expect(await rows()).toEqual([{ round: 1, step: 1, state: 'requested' }]);
  expect((await audit('kb.reusable_review_cancelled')).length).toBe(0);
  expect((await pending(tech, blockId)).reviewId).toBe(first.reviewId);

  // Удачная повторная отправка другому рецензенту: прежний запрос отменён, отмена в журнале той же транзакцией.
  const other = await member('agent_l2', 3, ['help']);
  expect(await requestBlockReview(staffCtx(author), { blockId, locale: 'ru', reviewerId: other.userId })).toEqual({ round: 2 });
  expect(await rows()).toEqual([
    { round: 1, step: 1, state: 'cancelled' },
    { round: 2, step: 1, state: 'requested' },
  ]);
  const cancelled = await audit('kb.reusable_review_cancelled');
  expect(cancelled).toHaveLength(1);
  expect(cancelled[0]).toMatchObject({ object_id: blockId, diff: { locale: 'ru', round: 1, step: 1, reviewerId: tech.userId } });
  void care;
});
