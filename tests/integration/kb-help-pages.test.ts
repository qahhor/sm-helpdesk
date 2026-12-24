import { afterEach, beforeEach, expect, test } from 'vitest';
import { setJobQueueForTests, MemoryJobQueue } from '@/modules/hdc/testing';
import { publicHome, publicSection } from '@/modules/hdk/api/public';
import { clientHelpArticleLinks, clientHelpLatest, clientHelpSection } from '@/modules/hdk/api/reader';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { staffCtx } from './helpers/auth';
import { clientA, pools } from './helpers/db';
import { article, docWith, type ReaderStaff, readerStaff, section, translate } from './helpers/kb-reader';

// Веха K3, поток Б (решение 0231): два правила чтения, которые нужны страницам и которых не было в ядре потока А.
// 1. Раздел без статьи, видимой читателю, по прямому адресу не найден: название раздела, где пока только закрытые
//    статьи, не читается по его номеру.
// 2. Ссылка-блок кабинета получает заголовок только у статьи вида для чтения: фрагмент для AI скрыт по виду
//    (решение 0229, пункт 3), как в открытой зоне.

const client = { actor: clientA } as ClientContext;
let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

test('последние статьи кабинета: права и вид до ограничения, одна копия на статью, язык клиента и запасной', async () => {
  const a = await article(staff, { title: 'Проверка заказа' });
  const b = await article(staff, { title: 'Цены клиента', audience: 'clients' });
  await translate(staff, b, 'en', 'Customer prices');
  await article(staff, { title: 'Памятка поддержки', audience: 'internal' });
  await article(staff, { title: 'Фрагмент помощника', type: 'ai_fragment', audience: 'clients' });
  const recent = await clientHelpLatest(client, { locale: 'en' });
  expect(recent.map((item) => item.number)).toEqual([b.number, a.number]);
  expect(recent.map((item) => item.title)).toEqual(['Customer prices', 'Проверка заказа']);
  expect((await clientHelpLatest(client, { locale: 'ru' }))[0]?.title).toBe('Цены клиента');
});

test('section without an article visible to the reader is not found by its address', async () => {
  const empty = await section(staff, 'help', { ru: 'Пустой раздел' });
  const closed = await section(staff, 'help', { ru: 'Только для клиентов' });
  const inner = await section(staff, 'help', { ru: 'Только внутреннее' });
  const parent = await section(staff, 'help', { ru: 'Склад' });
  const child = await section(staff, 'help', { ru: 'Остатки' }, parent.sectionId);
  await article(staff, { title: 'Сверка банка', audience: 'clients', sectionId: closed.sectionId });
  await article(staff, { title: 'Памятка линии', audience: 'internal', sectionId: inner.sectionId });
  await article(staff, { title: 'Фрагмент про склад', audience: 'clients', type: 'ai_fragment', sectionId: inner.sectionId });
  await article(staff, { title: 'Как открыть отчёт', sectionId: child.sectionId });

  // Посетитель: пустой раздел и раздел, где только закрытые статьи, не найдены ни по полному адресу, ни по номеру
  // (ответ "перенаправление" тоже выдал бы название через slug).
  for (const [s, slug] of [
    [empty, 'pustoy-razdel'],
    [closed, 'tolko-dlya-klientov'],
    [inner, 'tolko-vnutrennee'],
  ] as const)
    for (const ref of [`${s.number}-${slug}`, String(s.number), `${s.number}-drugoe`]) expect(await publicSection({ ref, locale: 'ru' }), ref).toBeNull();
  // Клиент видит раздел со своей статьёй; пустой и внутренний не найдены и у него. Фрагмент для AI раздел не открывает.
  expect(await clientHelpSection(client, { ref: `${closed.number}-tolko-dlya-klientov`, locale: 'ru' })).toMatchObject({ kind: 'section', name: 'Только для клиентов' });
  for (const [s, slug] of [
    [empty, 'pustoy-razdel'],
    [inner, 'tolko-vnutrennee'],
  ] as const)
    for (const ref of [`${s.number}-${slug}`, String(s.number)]) expect(await clientHelpSection(client, { ref, locale: 'ru' }), ref).toBeNull();
  // Раздел без своих статей, но с видимой статьёй во вложенном разделе открыт; адрес без slug ведёт на действующий.
  expect(await publicSection({ ref: `${parent.number}-sklad`, locale: 'ru' })).toMatchObject({ kind: 'section', name: 'Склад', articles: [], children: [{ name: 'Остатки', articleCount: 1 }] });
  expect(await publicSection({ ref: String(parent.number), locale: 'ru' })).toEqual({ kind: 'moved', to: `/ru/kb/s/${parent.number}-sklad` });
  // Главная ведёт только в разделы, которые откроются.
  expect((await publicHome({ locale: 'ru' })).spaces.flatMap((space) => space.sections.map((card) => card.name))).toEqual(['Склад']);
});

test('link block to an ai fragment in the cabinet has no title', async () => {
  const open = await article(staff, { title: 'Открытая цель' });
  const cli = await article(staff, { title: 'Клиентская цель', audience: 'clients' });
  const int = await article(staff, { title: 'Тайная внутренняя цель', audience: 'internal' });
  const fragment = await article(staff, { title: 'Тайный фрагмент', audience: 'clients', type: 'ai_fragment' });
  const numbers = [open.number, cli.number, int.number, fragment.number, 999_999];
  await article(staff, { title: 'Статья со ссылками', audience: 'clients', doc: docWith({ links: numbers.slice(0, 4) }) });
  // Копия фрагмента клиенту видна политикой: скрывает её вид, а не аудитория.
  expect((await pools.root.query(`select audience, type from hdk_published where article_number = $1`, [fragment.number])).rows).toEqual([{ audience: 'clients', type: 'ai_fragment' }]);

  const links = await clientHelpArticleLinks(client, { numbers, locale: 'ru' });
  expect([...links.entries()].sort(([a], [b]) => a - b)).toEqual(
    [
      [open.number, { title: 'Открытая цель', href: `/ru/help/a/${open.number}-otkrytaya-tsel` }],
      [cli.number, { title: 'Клиентская цель', href: `/ru/help/a/${cli.number}-klientskaya-tsel` }],
    ].sort(([a], [b]) => (a as number) - (b as number)),
  );
  expect(JSON.stringify([...links])).not.toMatch(/Тайн|tayn/i);
  // Язык страницы в адресе, копия по цепочке языков.
  expect((await clientHelpArticleLinks(client, { numbers, locale: 'uz' })).get(open.number)).toEqual({ title: 'Открытая цель', href: `/uz/help/a/${open.number}-otkrytaya-tsel` });
  expect(await clientHelpArticleLinks(client, { numbers: [], locale: 'ru' })).toEqual(new Map());
  // Неверный ввод отклоняет схема; не клиент не читает.
  for (const input of [{ numbers: ['1'], locale: 'ru' }, { numbers: [0], locale: 'ru' }, { numbers: [1], locale: 'de' }, { numbers: [1] }, null])
    await expect(clientHelpArticleLinks(client, input)).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(clientHelpArticleLinks(staffCtx(staff.care) as unknown as ClientContext, { numbers, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
});
