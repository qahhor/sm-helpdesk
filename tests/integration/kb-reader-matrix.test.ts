import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { articleByNumberTx, articlesOfSectionTx, breadcrumbsTx, homeTx, moreInSectionTx, sectionByNumberTx } from '@/modules/hdk/core/reader';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, editPublished, member, publish } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, section, translate, VISITOR } from './helpers/kb-reader';

// Веха K3, задача А1 (K-T1, K-I1, K-I2, K-I15, KB-64): матрица чтения. Одна реализация ядра для открытой зоны и
// кабинета: зону задаёт только актор транзакции. Для каждой функции чтения и каждого читателя (посетитель, клиент,
// сотрудник без уровня) утверждается, что из статей разных состояний ему отдано, а что для него не существует.

const RU = ['ru', 'uz', 'en'] as const;

let staff: ReaderStaff;
let noLevel: Actor;
/** Что создано: номера статей по состояниям и разделы. */
let w: {
  top: { sectionId: string; number: number };
  child: { sectionId: string; number: number };
  closed: { sectionId: string; number: number };
  pub: number;
  cli: number;
  int: number;
  archived: number;
  draft: number;
  scheduled: number;
  fragment: number;
  loose: number;
};

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
  noLevel = (await member('product', 0)).actor;
  const top = await section(staff, 'help', { ru: 'Склад', uz: 'Ombor' });
  const child = await section(staff, 'help', { ru: 'Остатки' }, top.sectionId);
  // Раздел, где у посетителя нет ни одной статьи: только клиентская и внутренняя.
  const closed = await section(staff, 'help', { ru: 'Касса' });
  const pub = await article(staff, { title: 'Как открыть отчёт', sectionId: child.sectionId });
  const cli = await article(staff, { title: 'Сверка банка', audience: 'clients', sectionId: child.sectionId });
  const int = await article(staff, { title: 'Памятка первой линии', audience: 'internal', sectionId: child.sectionId });
  await article(staff, { title: 'Закрытие смены', audience: 'clients', sectionId: closed.sectionId });
  await article(staff, { title: 'Разбор кассы', audience: 'internal', sectionId: closed.sectionId });
  const archived = await article(staff, { title: 'Старый отчёт', sectionId: child.sectionId });
  await archiveSolution(staffCtx(staff.care), { number: archived.number });
  const draft = await article(staff, { title: 'Черновик отчёта', sectionId: child.sectionId, publish: false });
  // Публичная статья с запланированной второй версией: читатель видит действующую (K-I15).
  const scheduled = await article(staff, { title: 'Возврат товара', sectionId: child.sectionId });
  const v2 = await editPublished(staff.author, scheduled, 'Возврат товара по новым правилам');
  await approve(staff.author, scheduled, v2, { first: staff.tech, final: staff.care });
  expect(await publish(staff.care, scheduled, v2, { mode: 'schedule', scheduledAt: new Date(Date.now() + 30 * 60_000).toISOString() })).toMatchObject({ status: 'scheduled' });
  // Фрагмент для AI открыт клиентам, но читателю не показывается по виду (решение 0229, пункт 3).
  const fragment = await article(staff, { title: 'Фрагмент про остатки', audience: 'clients', type: 'ai_fragment', sectionId: child.sectionId });
  // Публичная статья без раздела.
  const loose = await article(staff, { title: 'Общие вопросы' });
  w = { top, child, closed, pub: pub.number, cli: cli.number, int: int.number, archived: archived.number, draft: draft.number, scheduled: scheduled.number, fragment: fragment.number, loose: loose.number };
});
afterEach(() => setJobQueueForTests(null));

const titleOf = (actor: Actor, number: number) => withActor(actor, (tx) => articleByNumberTx(tx, number, RU)).then((row) => row?.title ?? null);

test('article by number: each reader gets a row or null for every article state', async () => {
  const expected: Record<keyof Pick<typeof w, 'pub' | 'cli' | 'int' | 'archived' | 'draft' | 'scheduled' | 'fragment'>, [string | null, string | null, string | null]> = {
    //         посетитель            клиент                сотрудник без уровня
    pub: ['Как открыть отчёт', 'Как открыть отчёт', null],
    cli: [null, 'Сверка банка', null],
    int: [null, null, null],
    archived: [null, null, null],
    draft: [null, null, null],
    scheduled: ['Возврат товара', 'Возврат товара', null],
    fragment: [null, null, null],
  };
  for (const [state, [visitor, client, staffNone]] of Object.entries(expected) as [keyof typeof expected, [string | null, string | null, string | null]][]) {
    expect(await titleOf(VISITOR, w[state]), `посетитель, ${state}`).toBe(visitor);
    expect(await titleOf(clientA, w[state]), `клиент, ${state}`).toBe(client);
    expect(await titleOf(noLevel, w[state]), `сотрудник без уровня, ${state}`).toBe(staffNone);
  }
  // Фрагмент скрыт видом, а не политикой: строка копии клиенту видна, функция чтения её не отдаёт.
  expect((await asActor(pools.app, clientA, (c) => c.query(`select type from hdk_published where article_number = $1`, [w.fragment]))).rows).toEqual([{ type: 'ai_fragment' }]);
  // Страница статьи: поля читателя, без внутренних.
  const page = await withActor(VISITOR, (tx) => articleByNumberTx(tx, w.pub, RU));
  expect(page).toMatchObject({ kind: 'article', number: w.pub, locale: 'ru', isFallback: false, originalLocale: 'ru', type: 'solution', audience: 'public', summary: 'Ответ в одном предложении.' });
  expect(page!.crumbs.map((c) => c.name)).toEqual(['Склад', 'Остатки']);
  expect(page!.doc.blocks.length).toBeGreaterThan(0);
});

test('client sees the current version while a scheduled one waits', async () => {
  for (const actor of [VISITOR, clientA]) {
    const row = await withActor(actor, (tx) => articleByNumberTx(tx, w.scheduled, RU));
    expect(row?.title).toBe('Возврат товара');
    const cards = await withActor(actor, (tx) => articlesOfSectionTx(tx, w.child.sectionId, 'ru'));
    expect(cards.map((c) => c.title)).not.toContain('Возврат товара по новым правилам');
  }
});

test('section, list, crumbs and more: only copies visible to the actor', async () => {
  const titles = (actor: Actor) => withActor(actor, (tx) => articlesOfSectionTx(tx, w.child.sectionId, 'ru')).then((cards) => cards.map((c) => c.title));
  // В порядке раздела (решение 0315): место в разделе, затем заголовок. Новая статья встаёт в конец, поэтому здесь порядок
  // создания: "Как открыть отчёт", "Сверка банка", затем "Возврат товара". Равные места идут по заголовку (решение 0229),
  // это проверяет tests/integration/kb-article-order.test.ts.
  expect(await titles(VISITOR)).toEqual(['Как открыть отчёт', 'Возврат товара']);
  expect(await titles(clientA)).toEqual(['Как открыть отчёт', 'Сверка банка', 'Возврат товара']);
  expect(await titles(noLevel)).toEqual([]);

  const visitorSection = await withActor(VISITOR, (tx) => sectionByNumberTx(tx, w.child.number, 'ru'));
  expect(visitorSection).toMatchObject({ kind: 'section', number: w.child.number, name: 'Остатки', slug: 'ostatki', children: [] });
  expect(visitorSection!.crumbs.map((c) => c.name)).toEqual(['Склад']);
  expect(visitorSection!.articles.map((c) => c.title)).toEqual(['Как открыть отчёт', 'Возврат товара']);
  expect(visitorSection!.articles[1]).toMatchObject({ number: w.scheduled, slug: 'vozvrat-tovara', type: 'solution', locale: 'ru', summary: 'Ответ в одном предложении.' });
  const clientSection = await withActor(clientA, (tx) => sectionByNumberTx(tx, w.child.number, 'ru'));
  expect(clientSection!.articles.map((c) => c.title)).toEqual(['Как открыть отчёт', 'Сверка банка', 'Возврат товара']);
  expect(await withActor(noLevel, (tx) => sectionByNumberTx(tx, w.child.number, 'ru'))).toBeNull();
  // Раздела с таким номером нет: null у всех.
  expect(await withActor(VISITOR, (tx) => sectionByNumberTx(tx, 999_999, 'ru'))).toBeNull();
  // Верхний раздел: дочерний со счётчиком видимых актору статей; название и slug на языке страницы.
  const top = await withActor(VISITOR, (tx) => sectionByNumberTx(tx, w.top.number, 'uz'));
  expect(top).toMatchObject({ name: 'Ombor', slug: 'ombor', crumbs: [], articles: [] });
  // У дочернего раздела узбекского названия нет: показано русское.
  expect(top!.children).toEqual([{ number: w.child.number, slug: 'ostatki', name: 'Остатки', articleCount: 2 }]);
  expect((await withActor(clientA, (tx) => sectionByNumberTx(tx, w.top.number, 'ru')))!.children).toEqual([{ number: w.child.number, slug: 'ostatki', name: 'Остатки', articleCount: 3 }]);

  const crumbs = (actor: Actor) => withActor(actor, (tx) => breadcrumbsTx(tx, w.child.sectionId, 'ru')).then((list) => list.map((c) => c.name));
  expect(await crumbs(VISITOR)).toEqual(['Склад', 'Остатки']);
  expect(await crumbs(clientA)).toEqual(['Склад', 'Остатки']);
  expect(await crumbs(noLevel)).toEqual([]);

  const pubId = (await pools.root.query(`select article_id from hdk_articles where number = $1`, [w.pub])).rows[0].article_id as string;
  const more = (actor: Actor, limit = 5) => withActor(actor, (tx) => moreInSectionTx(tx, { articleId: pubId, locale: 'ru' }, limit)).then((cards) => cards.map((c) => c.title));
  expect(await more(VISITOR)).toEqual(['Возврат товара']);
  expect(await more(clientA)).toEqual(['Сверка банка', 'Возврат товара']);
  expect(await more(clientA, 1)).toEqual(['Сверка банка']);
  expect(await more(noLevel)).toEqual([]);
});

test('section counts include only copies visible to the actor', async () => {
  const visitor = await withActor(VISITOR, (tx) => homeTx(tx, 'ru'));
  // Посетитель: одно публичное пространство; раздел "Касса" без видимых ему статей в списке не стоит, и счётчик
  // пространства не выдаёт число закрытых статей.
  expect(visitor.spaces.map((s) => s.code)).toEqual(['help']);
  expect(visitor.spaces[0]).toMatchObject({ name: 'Справка', articleCount: 3 });
  expect(visitor.spaces[0]!.sections).toEqual([{ number: w.top.number, slug: 'sklad', name: 'Склад', articleCount: 2 }]);

  const client = await withActor(clientA, (tx) => homeTx(tx, 'ru'));
  expect(client.spaces.map((s) => s.code)).toEqual(['help', 'clients']);
  expect(client.spaces[0]).toMatchObject({ articleCount: 5 });
  expect(client.spaces[0]!.sections).toEqual([
    { number: w.top.number, slug: 'sklad', name: 'Склад', articleCount: 3 },
    { number: w.closed.number, slug: 'kassa', name: 'Касса', articleCount: 1 },
  ]);
  expect(client.spaces[1]).toMatchObject({ name: 'Для клиентов', articleCount: 0, sections: [] });

  expect(await withActor(noLevel, (tx) => homeTx(tx, 'ru'))).toEqual({ spaces: [] });
  // Название пространства и раздела на языке страницы.
  const uz = await withActor(VISITOR, (tx) => homeTx(tx, 'uz'));
  expect(uz.spaces[0]).toMatchObject({ name: "Ma'lumotnoma" });
  expect(uz.spaces[0]!.sections[0]).toMatchObject({ name: 'Ombor', slug: 'ombor' });
});

test('fallback chain returns isFallback and the shown locale', async () => {
  const pub = (await pools.root.query(`select article_id from hdk_articles where number = $1`, [w.pub])).rows[0].article_id as string;
  // Только русская копия: на узбекской и английской странице показана она, с пометкой.
  for (const locale of ['uz', 'en'] as const) {
    const row = await withActor(VISITOR, (tx) => articleByNumberTx(tx, w.pub, [locale, ...RU.filter((l) => l !== locale)]));
    expect(row, locale).toMatchObject({ locale: 'ru', isFallback: true, originalLocale: 'ru', title: 'Как открыть отчёт', slug: 'kak-otkryt-otchyot' });
  }
  await translate(staff, { articleId: pub, number: w.pub, versionId: '' }, 'uz', 'Hisobotni ochish');
  // Узбекская страница: своя копия без пометки. Английская: по цепочке uz, ru, en показана узбекская.
  expect(await withActor(VISITOR, (tx) => articleByNumberTx(tx, w.pub, ['uz', 'ru', 'en']))).toMatchObject({ locale: 'uz', isFallback: false, title: 'Hisobotni ochish', slug: 'hisobotni-ochish' });
  expect(await withActor(VISITOR, (tx) => articleByNumberTx(tx, w.pub, ['en', 'uz', 'ru']))).toMatchObject({ locale: 'uz', isFallback: true, originalLocale: 'ru' });
  expect(await withActor(VISITOR, (tx) => articleByNumberTx(tx, w.pub, RU))).toMatchObject({ locale: 'ru', isFallback: false });
  // В списке раздела карточка на языке страницы, если копия есть, иначе по цепочке; статья в списке одна.
  const cards = await withActor(VISITOR, (tx) => articlesOfSectionTx(tx, w.child.sectionId, 'uz'));
  expect(cards.map((c) => [c.title, c.locale])).toEqual([
    ['Hisobotni ochish', 'uz'],
    ['Возврат товара', 'ru'],
  ]);
  // Счётчик считает статьи, а не копии.
  expect((await withActor(VISITOR, (tx) => homeTx(tx, 'uz'))).spaces[0]).toMatchObject({ articleCount: 3 });
});
