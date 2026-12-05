import { expect, test } from 'vitest';
import { cleanupArticleViews, handleArticleViewBeacon, noteArticleView } from '@/modules/hdk/api/article-metrics';
import { recordFeedbackOf } from '@/modules/hdk/api/feedback';
import { recordSuggestTicket } from '@/modules/hdk/api/suggest';
import { ARTICLE_VIEWS_KEEP_MONTHS } from '@/modules/hdk/pref';
import { pools } from './helpers/db';
import { seedEverything, seedPublicArticle } from './isolation/seed-everything';

// Просмотры статей и исход подсказки по статье (веха K8, часть 2а, поток А, задачи 1-3, 6; ТЗ KB-53; план K8-2,
// решения 2-5; решение 0259). Просмотр пишет система после проверки, что статья видна читателю; пользователя и адреса
// в строке нет. Публичная справка присылает сигнал из браузера: повтор с адреса за 30 минут, сверх 60 в час и роботы
// не считаются.

const views = async (articleId: string) =>
  (await pools.root.query(`select zone, locale, count from hdk_article_views where article_id = $1 order by zone`, [articleId])).rows as { zone: string; locale: string; count: number }[];

async function setup() {
  const f = await seedEverything();
  await pools.root.query(`delete from hdk_article_views`);
  const articles = (await pools.root.query(`select article_id, number, audience from hdk_articles where audience in ('clients', 'internal') order by audience`)).rows;
  const clients = { articleId: articles.find((a) => a.audience === 'clients')!.article_id as string, number: Number(articles.find((a) => a.audience === 'clients')!.number) };
  const internal = { articleId: articles.find((a) => a.audience === 'internal')!.article_id as string, number: Number(articles.find((a) => a.audience === 'internal')!.number) };
  return { f, clients, internal };
}

const beacon = (body: unknown, headers: Record<string, string> = {}) =>
  handleArticleViewBeacon(
    new Request('http://localhost/api/kb/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Firefox/140.0', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

test('staff, cabinet and widget views are counted per day and zone, only for an article visible to the reader', async () => {
  const { f, clients, internal } = await setup();
  // Повтор того же сотрудника за 30 минут (перерисовка редактора) не считается, другой сотрудник считается.
  await noteArticleView(f.l1.actor, { number: internal.number, locale: 'ru', zone: 'agent' });
  await noteArticleView(f.l1.actor, { number: internal.number, locale: 'ru', zone: 'agent' });
  await noteArticleView(f.adminStaff.actor, { number: internal.number, locale: 'ru', zone: 'agent' });
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'ru', zone: 'cabinet' });
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'ru', zone: 'widget' });
  expect(await views(internal.articleId)).toEqual([{ zone: 'agent', locale: 'ru', count: 2 }]);
  expect(await views(clients.articleId)).toEqual([
    { zone: 'cabinet', locale: 'ru', count: 1 },
    { zone: 'widget', locale: 'ru', count: 1 },
  ]);
  // Клиент не читает внутреннюю статью: просмотра нет. Зона не по актору отклоняется. Нет языка: нет просмотра.
  await noteArticleView(f.aUser.actor, { number: internal.number, locale: 'ru', zone: 'cabinet' });
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'ru', zone: 'agent' });
  await noteArticleView(f.l1.actor, { number: clients.number, locale: 'ru', zone: 'cabinet' });
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'uz', zone: 'cabinet' });
  expect(await views(internal.articleId)).toEqual([{ zone: 'agent', locale: 'ru', count: 2 }]);
  expect((await views(clients.articleId)).reduce((sum, row) => sum + row.count, 0)).toBe(2);
  // В строке нет пользователя, организации и адреса.
  const columns = (await pools.owner.query(`select column_name from information_schema.columns where table_name = 'hdk_article_views' order by ordinal_position`)).rows.map((r) => r.column_name);
  expect(columns).toEqual(['article_id', 'locale', 'zone', 'day', 'count', 'created_by', 'created_on', 'modified_by', 'modified_on']);
  expect((await pools.root.query(`select created_by, modified_by from hdk_article_views`)).rows.every((r) => r.created_by === null && r.modified_by === null)).toBe(true);
});

test('public beacon: only a public article, a repeat from one address within 30 minutes, over 60 an hour and robots are not counted', async () => {
  const { clients, internal } = await setup();
  const pub = await seedPublicArticle();
  expect((await beacon({ number: pub.number, locale: 'ru' })).status).toBe(204);
  expect((await beacon({ number: pub.number, locale: 'ru' })).status).toBe(204);
  expect(await views(pub.articleId)).toEqual([{ zone: 'public', locale: 'ru', count: 1 }]);
  // Другой адрес считается.
  await beacon({ number: pub.number, locale: 'ru' }, { 'x-forwarded-for': '203.0.113.8' });
  expect(await views(pub.articleId)).toEqual([{ zone: 'public', locale: 'ru', count: 2 }]);
  // Статьи для клиентов и внутренние посетителю не видны: ответ тот же, просмотра нет.
  for (const article of [clients, internal]) {
    expect((await beacon({ number: article.number, locale: 'ru' }, { 'x-forwarded-for': '203.0.113.20' })).status).toBe(204);
    expect(await views(article.articleId)).toEqual([]);
  }
  // Робот не считается.
  await beacon({ number: pub.number, locale: 'ru' }, { 'x-forwarded-for': '203.0.113.30', 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' });
  expect(await views(pub.articleId)).toEqual([{ zone: 'public', locale: 'ru', count: 2 }]);
  // 60 сигналов в час с адреса: следующий не считается и для новой статьи.
  for (let i = 0; i < 60; i += 1) await beacon({ number: 900_000 + i, locale: 'ru' }, { 'x-forwarded-for': '203.0.113.40' });
  await beacon({ number: pub.number, locale: 'ru' }, { 'x-forwarded-for': '203.0.113.40' });
  expect(await views(pub.articleId)).toEqual([{ zone: 'public', locale: 'ru', count: 2 }]);
  // Неверный ввод, тип и метод.
  expect((await beacon({ number: 'x' }, { 'x-forwarded-for': '203.0.113.50' })).status).toBe(400);
  expect((await beacon('{', { 'x-forwarded-for': '203.0.113.50' })).status).toBe(400);
  expect((await beacon({ number: pub.number, locale: 'ru' }, { 'content-type': 'text/plain', 'x-forwarded-for': '203.0.113.50' })).status).toBe(415);
  expect((await handleArticleViewBeacon(new Request('http://localhost/api/kb/view'))).status).toBe(405);
});

test('an article opened from the suggestion, "helped" by article and "ticket after reading" only for opened articles', async () => {
  const { f, clients } = await setup();
  const pub = await seedPublicArticle();
  const session = '019ac000-0000-7000-8000-00000000a001';
  await pools.root.query(
    `insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids) values ($1, $2, $3, repeat('a', 64), $4)`,
    [f.orgA.orgId, f.aUser.userId, session, [clients.articleId, pub.articleId]],
  );
  const row = async () => (await pools.root.query(`select opened_article_ids, helped_article_id, outcome from hdk_deflection_events where session_id = $1`, [session])).rows[0];
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'ru', zone: 'cabinet', sessionId: session });
  await noteArticleView(f.aUser.actor, { number: clients.number, locale: 'ru', zone: 'cabinet', sessionId: session });
  expect(await row()).toEqual({ opened_article_ids: [clients.articleId], helped_article_id: null, outcome: 'left' });
  // Чужая сессия не меняется: другой клиент той же статьи.
  await noteArticleView(f.bUser.actor, { number: pub.number, locale: 'ru', zone: 'cabinet', sessionId: session });
  expect((await row()).opened_article_ids).toEqual([clients.articleId]);

  await recordFeedbackOf(f.aUser.actor, { number: clients.number, locale: 'ru', helpful: true, sessionId: session });
  expect(await row()).toMatchObject({ helped_article_id: clients.articleId, outcome: 'helped' });
  // Вторая статья с "Помогло" в той же сессии первую не вытесняет.
  await recordFeedbackOf(f.aUser.actor, { number: pub.number, locale: 'ru', helpful: true, sessionId: session });
  expect(await row()).toMatchObject({ helped_article_id: clients.articleId, outcome: 'helped' });

  // Обращение после подсказки: исход ticket_created, открытые статьи остаются.
  await recordSuggestTicket({ actor: f.aUser.actor }, { sessionId: session, ticketId: f.tickets.aOrg.ticketId });
  expect(await row()).toMatchObject({ opened_article_ids: [clients.articleId], outcome: 'ticket_created' });
  // Статья, открытая уже после создания обращения, "после чтения" не считается.
  await noteArticleView(f.aUser.actor, { number: pub.number, locale: 'ru', zone: 'cabinet', sessionId: session });
  expect((await row()).opened_article_ids).toEqual([clients.articleId]);
});

test('nightly cleanup removes views older than 13 months', async () => {
  const { clients } = await setup();
  await pools.root.query(
    `insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'cabinet', (current_date - make_interval(months => $2))::date - 1, 3), ($1, 'ru', 'cabinet', current_date, 1)`,
    [clients.articleId, ARTICLE_VIEWS_KEEP_MONTHS],
  );
  expect(await cleanupArticleViews({ type: 'system', job: 'test' })).toBe(1);
  expect(await views(clients.articleId)).toEqual([{ zone: 'cabinet', locale: 'ru', count: 1 }]);
  await expect(cleanupArticleViews({ type: 'staff' } as never)).rejects.toMatchObject({ code: 'forbidden' });
});
