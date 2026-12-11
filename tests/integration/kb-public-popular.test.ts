import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { publicPopular } from '@/modules/hdk/api/public';
import { admin, asActor, clientA, pools, system } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, readerStaff, translate, type ReaderStaff, VISITOR } from './helpers/kb-reader';

// "Популярное" главной открытой справки (план KB1, решение 7; миграция 0306): app.kb_public_popular отдаёт системе до 6
// идентификаторов статей, копия которых опубликована для всех, по положительным оценкам и просмотрам за 30 дней, затем по
// дате публикации. Клиентские, внутренние статьи, черновики и виды не для чтения в выдачу не попадают; другим акторам
// (посетитель, клиент, сотрудник) функция отвечает пусто. Текст страница берёт из hdk_published от посетителя
// (publicPopular): статья без копии, видимой посетителю, не показывается.

let staff: ReaderStaff;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

/** Просмотры статьи в открытой справке за день days дней назад (по умолчанию вчера: сегодняшние не считаются). */
const views = (d: Draft, count: number, days = 1) =>
  pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'public', current_date - $2::int, $3)`, [d.articleId, days, count]);

/** Положительные (или отрицательные) оценки посетителей к опубликованной русской копии. */
async function votes(d: Draft, count: number, helpful = true, daysAgo = 1) {
  const { rows } = await pools.root.query(`select version_id, article_number from hdk_published where article_id = $1 and locale = 'ru'`, [d.articleId]);
  for (let i = 0; i < count; i += 1) {
    const hash = `${d.articleId.replaceAll('-', '')}${String(i).padStart(32, '0')}`.slice(0, 64);
    await pools.root.query(
      `insert into hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason, created_on) values ($1, $2, $3, 'ru', $4, $5, $6, now() - make_interval(days => $7))`,
      [d.articleId, rows[0].version_id, rows[0].article_number, hash, helpful, helpful ? null : 'unclear', daysAgo],
    );
  }
}

/** Дата публикации копий статьи (запасной порядок). */
const publishedOn = (d: Draft, daysAgo: number) => pools.root.query(`update hdk_published set published_on = now() - make_interval(days => $2) where article_id = $1`, [d.articleId, daysAgo]);

const popularIds = (actor: Actor) => asActor(pools.app, actor, (c) => c.query('select * from app.kb_public_popular() as id')).then((r) => r.rows.map((row) => row.id as string));

test('only articles published for everyone, other actors get nothing', async () => {
  const open = await article(staff, { title: 'Как закрыть смену' });
  const clients = await article(staff, { title: 'Сверка банка клиентам', space: 'clients', audience: 'clients' });
  const internal = await article(staff, { title: 'Внутренний регламент', space: 'internal', audience: 'internal' });
  const draft = await article(staff, { title: 'Черновик справки', publish: false });
  const fragment = await article(staff, { title: 'Фрагмент для AI', space: 'clients', audience: 'clients', type: 'ai_fragment' });
  for (const d of [open, clients, internal, draft, fragment]) await views(d, 500);
  await votes(clients, 3);

  expect(await popularIds(system)).toEqual([open.articleId]);
  const items = await publicPopular({ locale: 'ru' });
  expect(items).toEqual([{ number: open.number, slug: expect.any(String), title: 'Как закрыть смену', summary: 'Ответ в одном предложении.', locale: 'ru' }]);
  expect(JSON.stringify(items)).not.toMatch(/Сверка банка|Внутренний регламент|Черновик справки|Фрагмент для AI/);
  // Посетитель, клиент и сотрудник: порядок считает только система (клиенту своё популярное, app.kb_context_popular).
  for (const actor of [VISITOR, clientA, admin] as Actor[]) expect(await popularIds(actor), actor.type).toEqual([]);
  // Подключение без актора тоже ничего не получает.
  expect((await pools.app.query('select * from app.kb_public_popular()')).rows).toEqual([]);
  // Посетитель по-прежнему не читает счётчики напрямую: оценки и просмотры закрыты политиками.
  for (const table of ['hdk_feedback', 'hdk_article_views']) expect((await asActor(pools.app, VISITOR, (c) => c.query(`select 1 from ${table}`))).rows, table).toEqual([]);
});

test('order: helpful votes, then views over 30 days, then the latest publication; at most six', async () => {
  const titles = ['Первая', 'Вторая', 'Третья', 'Четвёртая', 'Пятая', 'Шестая', 'Седьмая'];
  const a: Draft[] = [];
  for (const title of titles) a.push(await article(staff, { title: `Статья ${title}` }));
  // Без оценок и просмотров порядок по дате публикации: свежая первой.
  for (const [i, d] of a.entries()) await publishedOn(d, 10 + i);
  // Оценки важнее просмотров, плохие оценки не считаются, старые просмотры (больше 30 дней) не считаются.
  await votes(a[4]!, 2);
  await votes(a[5]!, 1);
  await votes(a[1]!, 3, false);
  await views(a[5]!, 1);
  await views(a[2]!, 40);
  await views(a[3]!, 40, 5);
  await views(a[3]!, 1, 6);
  await views(a[6]!, 1000, 45);
  // Сегодняшние оценки и просмотры не считаются: в течение дня список не меняется (кеш главной на краю).
  await views(a[0]!, 5000, 0);
  await votes(a[0]!, 9, true, 0);

  const ids = await popularIds(system);
  expect(ids).toEqual([a[4]!, a[5]!, a[3]!, a[2]!, a[0]!, a[1]!].map((d) => d.articleId));
  expect(ids).not.toContain(a[6]!.articleId);
  expect((await publicPopular({ locale: 'ru' })).map((item) => item.title)).toEqual(['Статья Пятая', 'Статья Шестая', 'Статья Четвёртая', 'Статья Третья', 'Статья Первая', 'Статья Вторая']);
});

test('the copy on the page language or by the language chain', async () => {
  const d = await article(staff, { title: 'Закрытие смены' });
  await translate(staff, d, 'uz', 'Smenani yopiş');
  const other = await article(staff, { title: 'Только по-русски' });
  await views(d, 10);
  await views(other, 5);
  expect(await publicPopular({ locale: 'uz' })).toMatchObject([
    { number: d.number, title: 'Smenani yopiş', locale: 'uz' },
    { number: other.number, title: 'Только по-русски', locale: 'ru' },
  ]);
  await expect(publicPopular({ locale: 'de' as never })).rejects.toMatchObject({ code: 'invalid_input' });
});
