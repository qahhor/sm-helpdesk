import { beforeEach, afterEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { publicFeed, publicFeedResponse } from '@/modules/hdk/api/public';
import { feedItemsTx } from '@/modules/hdk/core/feed';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { article, type ReaderStaff, readerStaff, translate, VISITOR } from './helpers/kb-reader';

// Веха K3, задача Г2 (KB-30, K-I10): лента /kb/feed.xml. Читает посетитель: в ленте только публичные копии видов для
// чтения на языке ленты, новые первыми, с описанием из "Коротко". Клиентская, внутренняя, архивная статья, черновик и
// фрагмент для AI в ленту не попадают.

const CHANNEL = { title: 'Справка Smartup', description: 'Новые статьи' };
let staff: ReaderStaff;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

test('feed lists only public copies of reader types', async () => {
  const open = await article(staff, { title: 'Открытая статья', summary: 'Коротко об открытой.' });
  const faq = await article(staff, { title: 'Частый вопрос', type: 'faq' });
  const clients = await article(staff, { title: 'Клиентская статья', space: 'clients', audience: 'clients' });
  const internal = await article(staff, { title: 'Внутренняя статья', space: 'internal', audience: 'internal' });
  const fragment = await article(staff, { title: 'Фрагмент для помощника', type: 'ai_fragment' });
  const archived = await article(staff, { title: 'Архивная статья' });
  await archiveSolution(staffCtx(staff.care), { number: archived.number });
  await article(staff, { title: 'Черновик статьи', publish: false });
  // Свежесть по дате публикации копии: открытая статья новее частого вопроса.
  await pools.root.query(`update hdk_published set published_on = now() - interval '1 day' where article_id = $1`, [faq.articleId]);
  expect((await pools.root.query(`select audience from hdk_published where article_id = $1`, [fragment.articleId])).rows).toEqual([{ audience: 'public' }]);

  const ru = await publicFeed({ locale: 'ru' });
  expect(ru.map((item) => item.number)).toEqual([open.number, faq.number]);
  expect(ru[0]).toMatchObject({ number: open.number, locale: 'ru', title: 'Открытая статья', summary: 'Коротко об открытой.', slug: 'otkrytaya-statya' });
  expect(JSON.stringify(ru)).not.toMatch(/Клиентская|Внутренняя|Фрагмент|Архивная|Черновик/);
  for (const hidden of [clients, internal, fragment, archived]) expect(ru.some((item) => item.number === hidden.number)).toBe(false);

  // Лента языка: только копии этого языка, запасного языка в ленте нет.
  expect(await publicFeed({ locale: 'uz' })).toEqual([]);
  await translate(staff, open, 'uz', 'Ochiq maqola');
  expect((await publicFeed({ locale: 'uz' })).map((item) => [item.number, item.locale, item.title])).toEqual([[open.number, 'uz', 'Ochiq maqola']]);

  // Ответ маршрута: XML с заголовком канала, адресами и без закрытого.
  const response = await publicFeedResponse({ locale: 'ru' }, CHANNEL);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
  expect(response.headers.get('set-cookie')).toBeNull();
  const xml = await response.text();
  expect(xml).toContain('<title>Справка Smartup</title>');
  expect(xml).toContain(`/ru/kb/a/${open.number}-otkrytaya-statya</link>`);
  expect(xml).not.toMatch(/Клиентская|Внутренняя|Фрагмент|Архивная|Черновик/);
  // Неверный язык: 404, не 500.
  expect((await publicFeedResponse({ locale: 'xx' }, CHANNEL)).status).toBe(404);
});

test('feed takes the newest copies up to the limit', async () => {
  const older = await article(staff, { title: 'Старая статья' });
  const newer = await article(staff, { title: 'Новая статья' });
  await pools.root.query(`update hdk_published set published_on = now() - interval '2 days' where article_id = $1`, [older.articleId]);
  expect(await withActor(VISITOR, (tx) => feedItemsTx(tx, 'ru', 1)).then((items) => items.map((item) => item.number))).toEqual([newer.number]);
  expect((await publicFeed({ locale: 'ru' })).map((item) => item.number)).toEqual([newer.number, older.number]);
});
