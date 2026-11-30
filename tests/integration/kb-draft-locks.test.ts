import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { declineHandover, forceReleaseLock, handOverDraft, heartbeatLock, lockStatus, requestHandover } from '@/modules/hdk/api/locks';
import { publishSolution } from '@/modules/hdk/api/publish';
import { startEdit } from '@/modules/hdk/api/versions';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Блокировка черновика (веха K1, задача 3; KB-45; решение 0203). Один автор на статью и язык: второй видит, кто
// правит, и просит передать черновик. Держит база (триггер на версиях), а не только экран: запись в обход редактора
// от второго сотрудника отклоняется. Блокировка истекает через 2 минуты без сигнала. Система блокировкой не
// пользуется: её запись в чужой черновик даёт держателю конфликт версии строки, а не потерю правки.

let f: Fixture;
let jobs: MemoryJobQueue;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const doc = (text: string) => ({ version: 1 as const, blocks: [p('pbody00001', text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
});
afterEach(() => setJobQueueForTests(null));

let second: Awaited<ReturnType<typeof staffWithRole>>;
const holder = () => staffCtx(f.l1);
// Второй автор той же роли (уровень 2 в пространствах по умолчанию).
const other = async () => staffCtx(second);
beforeEach(async () => {
  second = await staffWithRole('agent_l1');
});

async function state(number: number, locale: 'ru' | 'en' = 'ru', ctx = holder()) {
  const s = await solutionEditorState(ctx, { number, locale });
  if (!s) throw new Error('нет статьи');
  return s;
}

/** Статья с черновиком, который держит первый автор (первое сохранение берёт блокировку). */
async function heldDraft() {
  const created = await createDraftArticle(holder(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток', audience: 'clients', doc: doc('Первый текст') });
  const s = await state(created.number);
  const saved = await saveSolutionDraft(holder(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Остаток', doc: doc('Текст автора') });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  return { ...created, saved };
}

const expire = (articleId: string, locale = 'ru') => pools.root.query(`update hdk_draft_locks set expires_at = now() - interval '1 second' where article_id = $1 and locale = $2`, [articleId, locale]);

test('second author sees the holder and cannot save while the lock is alive', async () => {
  const { number, versionId, saved } = await heldDraft();
  const ctx = await other();
  const status = await lockStatus(ctx, { number, locale: 'ru' });
  expect(status.holder).toMatchObject({ userId: f.l1.userId, name: f.l1.name, mine: false });
  expect(typeof status.holder?.since).toBe('string');
  // Код: сохранение второго автора получает "занято" с именем держателя, текст не меняется.
  const result = await saveSolutionDraft(ctx, { number, locale: 'ru', versionId, revision: saved.revision, title: 'Чужая правка', doc: doc('Чужой текст') });
  expect(result).toMatchObject({ status: 'locked', holder: { userId: f.l1.userId, name: f.l1.name } });
  expect((await state(number)).current.title).toBe('Остаток');
  // База: запись в обход редактора отклоняется триггером (55P03).
  await expect(asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set title = 'Взлом' where version_id = $1`, [versionId]))).rejects.toMatchObject({ code: '55P03' });
  // Чужую блокировку нельзя присвоить, пока она жива.
  await expect(
    asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_draft_locks set user_id = $2 where article_id = (select article_id from hdk_article_versions where version_id = $1)`, [versionId, second.userId])),
  ).rejects.toMatchObject({ code: '55P03' });
  // Держатель продолжает сохранять.
  const own = await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: saved.revision, title: 'Остаток, правка', doc: doc('Ещё текст') });
  expect(own.status).toBe('saved');
});

test('lock expires two minutes after the last heartbeat and the second author takes it', async () => {
  const { number, articleId, versionId } = await heldDraft();
  const expires = (await pools.root.query(`select extract(epoch from expires_at - now()) as left from hdk_draft_locks where article_id = $1`, [articleId])).rows[0].left;
  expect(Number(expires)).toBeGreaterThan(110);
  expect(Number(expires)).toBeLessThanOrEqual(120);
  // Сигнал продлевает блокировку держателя.
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toMatchObject({ status: 'held', requested: null });
  const ctx = await other();
  expect(await heartbeatLock(ctx, { number, locale: 'ru' })).toMatchObject({ status: 'locked', holder: { userId: f.l1.userId } });
  await expire(articleId);
  // Блокировка истекла: сигнал второго автора её не берёт (берут "Править" и сохранение), сохранение берёт.
  expect(await heartbeatLock(ctx, { number, locale: 'ru' })).toEqual({ status: 'free' });
  const s = await state(number, 'ru', ctx);
  const saved = await saveSolutionDraft(ctx, { number, locale: 'ru', versionId, revision: s.current.revision, title: 'Второй автор', doc: doc('Текст второго') });
  expect(saved.status).toBe('saved');
  // Прежний держатель теперь видит занятость.
  expect((await lockStatus(holder(), { number, locale: 'ru' })).holder).toMatchObject({ userId: second.userId, mine: false });
  // Система убирает истёкшие блокировки; живые остаются.
  await asActor(pools.app, system, (c) => c.query(`delete from hdk_draft_locks where expires_at < now()`));
  expect((await pools.root.query(`select count(*)::int as n from hdk_draft_locks where article_id = $1`, [articleId])).rows[0].n).toBe(1);
});

test('handover request is visible to the holder, handover saves the draft and moves the lock with an audit row', async () => {
  const { number, articleId, versionId } = await heldDraft();
  const ctx = await other();
  expect(await requestHandover(ctx, { number, locale: 'ru' })).toEqual({ status: 'requested' });
  // Держатель видит просьбу при следующем сигнале.
  const beat = await heartbeatLock(holder(), { number, locale: 'ru' });
  expect(beat).toMatchObject({ status: 'held', requested: { userId: second.userId, name: second.name } });
  // Перед передачей экран сохраняет черновик; передача переводит блокировку на просившего.
  const s = await state(number);
  await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: s.current.revision, title: 'Сохранено до передачи', doc: doc('Последний текст') });
  expect(await handOverDraft(holder(), { number, locale: 'ru' })).toEqual({ status: 'handed_over' });
  expect((await lockStatus(ctx, { number, locale: 'ru' })).holder).toMatchObject({ userId: second.userId, mine: true });
  const after = await state(number, 'ru', ctx);
  expect(after.current.title).toBe('Сохранено до передачи');
  const saved = await saveSolutionDraft(ctx, { number, locale: 'ru', versionId, revision: after.current.revision, title: 'Принял', doc: doc('Текст второго') });
  expect(saved.status).toBe('saved');
  const audit = (await pools.root.query(`select diff, object_id from hdc_audit_log where action = 'kb.lock_handed_over'`)).rows;
  expect(audit).toEqual([{ object_id: articleId, diff: { number, locale: 'ru', from: f.l1.userId, to: second.userId } }]);
  // Передать без просьбы нечего; чужую блокировку передать нельзя.
  expect(await handOverDraft(holder(), { number, locale: 'ru' })).toEqual({ status: 'not_holder' });
});

test('holder declines and keeps the lock', async () => {
  const { number } = await heldDraft();
  const ctx = await other();
  await requestHandover(ctx, { number, locale: 'ru' });
  expect(await declineHandover(holder(), { number, locale: 'ru' })).toEqual({ status: 'declined' });
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toMatchObject({ status: 'held', requested: null });
  expect((await lockStatus(ctx, { number, locale: 'ru' })).holder).toMatchObject({ userId: f.l1.userId, mine: false });
  // Просивший видит, что просьба снята.
  expect((await lockStatus(ctx, { number, locale: 'ru' })).requested).toBeNull();
  expect(await handOverDraft(holder(), { number, locale: 'ru' })).toEqual({ status: 'no_request' });
});

test('locks of different languages do not block each other', async () => {
  const created = await createDraftArticle(holder(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток', audience: 'clients', doc: doc('Текст') });
  // Английская версия под системой: перевод.
  const articleId = created.articleId;
  await asActor(pools.app, system, (c) => c.query(`insert into hdk_article_translations (article_id, locale, status) values ($1, 'en', 'reviewed')`, [articleId]));
  await asActor(pools.app, system, (c) => c.query(`insert into hdk_article_versions (article_id, locale, number, title, doc) values ($1, 'en', 1, 'Stock', $2)`, [articleId, JSON.stringify(doc('Text'))]));
  const ru = await state(created.number);
  const en = await state(created.number, 'en', await other());
  expect((await saveSolutionDraft(holder(), { number: created.number, locale: 'ru', versionId: ru.current.versionId, revision: ru.current.revision, title: 'RU', doc: doc('Русский') })).status).toBe('saved');
  expect((await saveSolutionDraft(await other(), { number: created.number, locale: 'en', versionId: en.current.versionId, revision: en.current.revision, title: 'EN', doc: doc('English') })).status).toBe('saved');
  expect((await lockStatus(holder(), { number: created.number, locale: 'en' })).holder).toMatchObject({ userId: second.userId });
  expect((await lockStatus(holder(), { number: created.number, locale: 'ru' })).holder).toMatchObject({ userId: f.l1.userId, mine: true });
});

test('system machine translation into a locked draft gives the holder a revision conflict, not a lost edit', async () => {
  const { number, versionId, saved } = await heldDraft();
  // Система пишет в черновик (как машинный перевод): блокировка ей не мешает.
  await expect(asActor(pools.app, system, (c) => c.query(`update hdk_article_versions set title = 'Машинный текст' where version_id = $1`, [versionId]))).resolves.toMatchObject({ rowCount: 1 });
  // Держатель сохраняет от прежней версии строки: конфликт, текст системы не затёрт молча.
  const result = await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: saved.revision, title: 'Правка держателя', doc: doc('Текст держателя') });
  expect(result).toEqual({ status: 'conflict' });
  expect((await state(number)).current.title).toBe('Машинный текст');
});

test('edit button takes the lock; a second press by another author sees the holder', async () => {
  // Вопрос и ответ: модуль и шаги не обязательны (KB-34), черновик публикуется как есть.
  const created = await createDraftArticle(holder(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток', audience: 'clients', type: 'faq', doc: doc('Текст') });
  const s = await state(created.number);
  const care = staffCtx(f.care);
  expect(await publishSolution(care, { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, confirmFindings: true })).toMatchObject({ status: 'published' });
  // Публикация не держит блокировку: после неё язык свободен.
  expect((await lockStatus(holder(), { number: created.number, locale: 'ru' })).holder).toBeNull();
  expect((await startEdit(holder(), { number: created.number, locale: 'ru' })).status).toBe('started');
  expect((await lockStatus(holder(), { number: created.number, locale: 'ru' })).holder).toMatchObject({ mine: true });
  await expect(startEdit(await other(), { number: created.number, locale: 'ru' })).resolves.toMatchObject({ status: 'locked', holder: { userId: f.l1.userId } });
});

test('client, public and agent read zero lock rows', async () => {
  await heldDraft();
  expect((await pools.root.query(`select count(*)::int as n from hdk_draft_locks`)).rows[0].n).toBeGreaterThan(0);
  for (const actor of [f.aUser.actor, { type: 'public' as const }]) {
    const rows = await asActor(pools.app, actor as never, (c) => c.query(`select * from hdk_draft_locks`));
    expect(rows.rowCount).toBe(0);
  }
  // Сотрудник с уровнем 1 (product) видит, но не берёт блокировку.
  const product = staffCtx(await staffWithRole('product'));
  await expect(heartbeatLock(product, { number: 1, locale: 'ru' })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });
});

test('a second author cannot reject or submit a locked draft', async () => {
  // Находка B7 (решение 0216): смена состояния чужого черновика тоже уважает живую блокировку.
  const { versionId, articleId } = await heldDraft();
  const ctx = await other();
  await expect(asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set state = 'rejected' where version_id = $1`, [versionId]))).rejects.toMatchObject({ code: '55P03' });
  const reviewer = await staffWithRole('agent_l2');
  await expect(
    asActor(pools.app, ctx.actor, async (c) => {
      await c.query(`insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step, kind) values ($1, $2, 'ru', $3, 1, 1, 'step')`, [articleId, versionId, reviewer.userId]);
      await c.query(`update hdk_article_versions set state = 'in_review' where version_id = $1`, [versionId]);
    }),
  ).rejects.toMatchObject({ code: '55P03' });
  expect((await pools.root.query(`select state from hdk_article_versions where version_id = $1`, [versionId])).rows[0].state).toBe('draft');
  // Держатель отклоняет свой черновик сам.
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_article_versions set state = 'rejected' where version_id = $1`, [versionId]))).resolves.toMatchObject({ rowCount: 1 });
});

// Решение владельца 0220, пункт 5; решение 0209. Управляющий пространством (уровень 5) снимает чужую живую блокировку,
// журнал kb.lock_force_released пишется той же транзакцией. Держатель узнаёт об этом при следующем сигнале или
// сохранении (ответ released с именем снявшего), его сохранение ничего не пишет. Остальные снять не могут ни кодом,
// ни запросом в обход.
test('space manager force-releases a live lock with an audit row; the holder learns it on the next heartbeat or save', async () => {
  const { number, articleId, versionId, saved } = await heldDraft();
  const manager = staffCtx(await staffWithRole('admin'));
  const author = await other();
  const publisher = staffCtx(await staffWithRole('agent_l2'));
  // Кнопку видит только управляющий; сам держатель и другие авторы её не видят.
  expect(await lockStatus(manager, { number, locale: 'ru' })).toMatchObject({ holder: { userId: f.l1.userId, mine: false }, canForceRelease: true });
  expect((await lockStatus(author, { number, locale: 'ru' })).canForceRelease).toBe(false);
  expect((await lockStatus(holder(), { number, locale: 'ru' })).canForceRelease).toBe(false);
  // Автор и публикующий снять не могут: код отказывает, запрос в обход отклоняет база.
  for (const ctx of [author, publisher]) await expect(forceReleaseLock(ctx, { number, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(
    asActor(pools.app, author.actor, (c) => c.query(`update hdk_draft_locks set expires_at = now() - interval '1 second', released_by = $2, released_on = now() where article_id = $1`, [articleId, second.userId])),
  ).rejects.toMatchObject({ code: '55P03' });
  expect((await asActor(pools.app, author.actor, (c) => c.query(`delete from hdk_draft_locks where article_id = $1`, [articleId]))).rowCount).toBe(0);
  // Управляющий не может отметить снятие чужим именем и не может продлить чужую блокировку себе.
  await expect(
    asActor(pools.app, manager.actor, (c) => c.query(`update hdk_draft_locks set expires_at = now() - interval '1 second', released_by = $2, released_on = now() where article_id = $1`, [articleId, second.userId])),
  ).rejects.toMatchObject({ code: '55P03' });
  await expect(asActor(pools.app, manager.actor, (c) => c.query(`update hdk_draft_locks set user_id = $2 where article_id = $1`, [articleId, manager.actor.userId]))).rejects.toMatchObject({ code: '55P03' });
  expect(await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'kb.lock_force_released'`).then((r) => r.rows[0].n)).toBe(0);

  expect(await forceReleaseLock(manager, { number, locale: 'ru' })).toEqual({ status: 'released' });
  const audit = (await pools.root.query(`select diff, object_id, actor_id from hdc_audit_log where action = 'kb.lock_force_released'`)).rows;
  expect(audit).toEqual([{ object_id: articleId, actor_id: manager.actor.userId, diff: { number, locale: 'ru', holder: f.l1.userId } }]);
  // Блокировки больше нет: второй автор видит черновик свободным и может сохранить.
  expect((await lockStatus(author, { number, locale: 'ru' })).holder).toBeNull();
  // Снимать уже нечего.
  expect(await forceReleaseLock(manager, { number, locale: 'ru' })).toEqual({ status: 'free' });

  // Держатель сохраняет: ничего не записано, ответ называет снявшего. Следующий сигнал уже ничего не помнит.
  const after = await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: saved.revision, title: 'После снятия', doc: doc('Текст после снятия') });
  expect(after).toEqual({ status: 'released', by: { userId: manager.actor.userId, name: 'Сотрудник' } });
  expect((await state(number)).current.title).toBe('Остаток');
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toEqual({ status: 'free' });
  // После обновления страницы держатель снова может взять свободный черновик.
  expect((await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: saved.revision, title: 'Снова мой', doc: doc('Снова') })).status).toBe('saved');
});

test('the holder heartbeat reports the release; the manager then takes the draft and the holder sees the new holder', async () => {
  const { number, versionId } = await heldDraft();
  const manager = staffCtx(await staffWithRole('admin'));
  expect(await forceReleaseLock(manager, { number, locale: 'ru' })).toEqual({ status: 'released' });
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toEqual({ status: 'released', by: { userId: manager.actor.userId, name: 'Сотрудник' } });
  // Отметка о снятии одна: второй сигнал её уже не приносит.
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toEqual({ status: 'free' });
  await forceReleaseLock(manager, { number, locale: 'ru' }).then((r) => expect(r).toEqual({ status: 'free' }));
  // Снова держит первый автор, управляющий снимает и сразу правит сам: держатель видит нового держателя.
  const s = await state(number);
  expect((await saveSolutionDraft(holder(), { number, locale: 'ru', versionId, revision: s.current.revision, title: 'Остаток', doc: doc('Текст') })).status).toBe('saved');
  expect(await forceReleaseLock(manager, { number, locale: 'ru' })).toEqual({ status: 'released' });
  const m = await state(number, 'ru', manager);
  expect((await saveSolutionDraft(manager, { number, locale: 'ru', versionId, revision: m.current.revision, title: 'Правка управляющего', doc: doc('Текст управляющего') })).status).toBe('saved');
  expect(await heartbeatLock(holder(), { number, locale: 'ru' })).toMatchObject({ status: 'locked', holder: { userId: manager.actor.userId } });
  // Своя блокировка: снимать нечего.
  expect(await forceReleaseLock(manager, { number, locale: 'ru' })).toEqual({ status: 'mine' });
  // Неверный ввод.
  await expect(forceReleaseLock(manager, { number, locale: 'ru', holder: f.l1.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'kb.lock_force_released'`)).rows[0].n).toBe(2);
});
