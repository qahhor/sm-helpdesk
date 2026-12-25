import { expect, test } from 'vitest';
import { saveReleaseDraft } from '@/modules/hdk/api/release-editor';
import { correctReleaseText } from '@/modules/hdk/api/release-correction';
import { publishRelease } from '@/modules/hdk/api/release-publication';
import { publicRelease } from '@/modules/hdk/api/public';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { seedTwoOrgs } from './isolation/fixture';

// План HDK3, Г2 (ответ владельца на вопрос 9): у опубликованного релиза исправляется только текст, с причиной и записью
// в журнал, без повторной рассылки. Правят product и admin.

const item = (kind: string, ru: string, uz = '') => ({ kind, moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru, uz, en: '' } });
const draft = {
  version: '7.41', releasedAt: '2026-12-02', audience: 'public', moduleIds: [],
  translations: { ru: { title: 'Оформление заказа', intro: 'Стало быстре' }, uz: { title: 'Buyurtma', intro: '' }, en: { title: '', intro: '' } },
  items: [item('new', 'Выбор склада', 'Ombor tanlash'), item('fixed', 'Фильтр по дате')],
};
const rows = async (sql: string, params: unknown[] = []) => (await pools.root.query(sql, params)).rows;
const count = async (table: string) => (await rows(`select count(*)::int as n from ${table}`))[0].n as number;

async function published(input: object = draft) {
  const f = await seedTwoOrgs();
  await pools.root.query('insert into hdk_release_subscriptions (user_id) values ($1)', [f.aUser.userId]);
  const product = staffCtx(await member('product'));
  const saved = await saveReleaseDraft(product, input);
  await publishRelease(product, saved);
  return { f, product, admin: staffCtx(f.adminStaff), releaseId: saved.releaseId };
}

test('текст исправлен, в журнале причина, было и стало; письма, проверки, ревизия и состав релиза прежние', async () => {
  const { product, admin, releaseId } = await published();
  const state = async () => ({
    release: await rows('select * from hdk_releases where release_id = $1', [releaseId]),
    items: await rows('select * from hdk_release_items where release_id = $1 order by position', [releaseId]),
    counts: await Promise.all(['hdn_outbox', 'hdk_release_review_queue', 'hdk_release_scopes', 'hdk_release_checks', 'hdk_release_translations', 'hdk_release_item_translations'].map(count)),
  });
  const before = await state();
  await pools.root.query('delete from hdk_cdn_purges');
  await correctReleaseText(product, { releaseId, reason: 'Опечатка во вступлении', changes: [
    { locale: 'ru', field: 'intro', from: 'Стало быстре', to: 'Стало быстрее' },
    { locale: 'uz', field: 'title', from: 'Buyurtma', to: 'Buyurtma berish' },
    { locale: 'ru', field: 'item', index: 1, from: 'Фильтр по дате', to: 'Фильтр по дате отгрузки' },
  ] });
  expect(await state()).toEqual(before);
  expect(await publicRelease({ version: '7.41', locale: 'ru' })).toMatchObject({ title: 'Оформление заказа', intro: 'Стало быстрее', items: [{ text: 'Выбор склада' }, { text: 'Фильтр по дате отгрузки' }] });
  const log = await rows(`select actor_id::text as who, diff from hdc_audit_log where action = 'kb.release_text_corrected' and object_id = $1 order by audit_id`, [releaseId]);
  expect(log.map((row) => row.diff)).toEqual([
    { version: '7.41', reason: 'Опечатка во вступлении', locale: 'ru', field: 'intro', from: 'Стало быстре', to: 'Стало быстрее' },
    { version: '7.41', reason: 'Опечатка во вступлении', locale: 'uz', field: 'title', from: 'Buyurtma', to: 'Buyurtma berish' },
    { version: '7.41', reason: 'Опечатка во вступлении', locale: 'ru', field: 'item', item: 2, from: 'Фильтр по дате', to: 'Фильтр по дате отгрузки' },
  ]);
  const purges = await rows('select distinct kind, release_version from hdk_cdn_purges');
  expect(purges).toEqual([{ kind: 'release', release_version: '7.41' }]);
  // Администратор тоже правит.
  await correctReleaseText(admin, { releaseId, reason: 'Уточнение', changes: [{ locale: 'ru', field: 'title', from: 'Оформление заказа', to: 'Оформление заказов' }] });
});

test('длинный текст попадает в журнал целиком, частями', async () => {
  const long = 'Строка "с кавычками"\n'.repeat(180).trim();
  const { product, releaseId } = await published({ ...draft, version: '7.42', items: [item('new', long)] });
  await correctReleaseText(product, { releaseId, reason: 'Сократили', changes: [{ locale: 'ru', field: 'item', index: 0, from: long, to: 'Коротко' }] });
  const log = await rows(`select diff from hdc_audit_log where action = 'kb.release_text_corrected' and object_id = $1 order by (diff->>'part')::int`, [releaseId]);
  expect(log.map((row) => row.diff.from).join('')).toBe(long);
  expect(log.map((row) => row.diff.to).join('')).toBe('Коротко');
});

test('отказы ничего не меняют: роль, причина, черновик, устаревший текст, пустое, метка, добавление перевода, лишние поля', async () => {
  const { f, product, releaseId } = await published();
  const change = { locale: 'ru', field: 'title', from: 'Оформление заказа', to: 'Заказ' };
  const good = { releaseId, reason: 'Опечатка', changes: [change] };
  for (const who of [staffCtx(f.l1), staffCtx(f.care), staffCtx(await member('agent_l2'))]) await expect(correctReleaseText(who, good)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(correctReleaseText(f.aAdmin as never, good)).rejects.toMatchObject({ code: 'forbidden' });
  const bad: [object, string][] = [
    [{ ...good, reason: '  ' }, 'invalid_input'],
    [{ releaseId, changes: [change] }, 'invalid_input'],
    [{ ...good, changes: [] }, 'invalid_input'],
    [{ ...good, audience: 'internal' }, 'invalid_input'],
    [{ ...good, changes: [{ ...change, field: 'version' }] }, 'invalid_input'],
    [{ ...good, changes: [{ ...change, to: ' ' }] }, 'invalid_input'],
    [{ ...good, changes: [{ locale: 'ru', field: 'item', index: 0, from: 'Выбор склада', to: 'Выбор [...]' }] }, 'invalid_input'],
    // Английского перевода нет: добавить его правкой нельзя.
    [{ ...good, changes: [{ locale: 'en', field: 'title', from: '', to: 'Order' }] }, 'invalid_input'],
    [{ ...good, changes: [{ locale: 'en', field: 'title', from: 'x', to: 'Order' }] }, 'conflict'],
    [{ ...good, changes: [{ locale: 'ru', field: 'item', index: 7, from: 'x', to: 'y' }] }, 'conflict'],
    // Один верный и один устаревший: не проходит ни один.
    [{ ...good, changes: [change, { locale: 'ru', field: 'item', index: 0, from: 'Старый текст', to: 'Новый' }] }, 'conflict'],
    [{ ...good, releaseId: '00000000-0000-7000-8000-000000000000' }, 'not_found'],
  ];
  for (const [input, code] of bad) await expect(correctReleaseText(product, input), JSON.stringify(input)).rejects.toMatchObject({ code });
  const saved = await saveReleaseDraft(product, { ...draft, version: '7.43' });
  await expect(correctReleaseText(product, { ...good, releaseId: saved.releaseId })).rejects.toMatchObject({ code: 'conflict' });
  expect(await rows('select title from hdk_release_translations where release_id = $1 and locale = $2', [releaseId, 'ru'])).toEqual([{ title: 'Оформление заказа' }]);
  expect(await rows(`select 1 from hdc_audit_log where action = 'kb.release_text_corrected' and object_id = $1`, [releaseId])).toEqual([]);
});
