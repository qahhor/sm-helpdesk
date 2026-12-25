import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { publicArticlePage, publicNav, publicReleases, publicSites } from '@/modules/hdk/api/public';
import { saveHelpSite, saveSpace } from '@/modules/hdk/api/spaces';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { article, type ReaderStaff, readerStaff, section, slugOf } from './helpers/kb-reader';

// План HDK3, очередь 3: дерево справки (Е1), пометка "изменено в версии" (Г3), отбор релизов (Г1), список справок (Е3).

let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

async function release(version: string, day: string, audience: string, articleId: string, kind = 'fixed') {
  const [{ release_id: id }] = (await pools.root.query(`insert into hdk_releases (version, released_at, audience) values ($1, $2, $3) returning release_id`, [version, day, audience])).rows;
  await pools.root.query(`insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, '')`, [id, version]);
  await pools.root.query(`insert into hdk_release_items (release_id, kind, position, article_id, module_id) values ($1, $2, 0, $3, $4)`, [id, kind, articleId, staff.moduleId]);
  await pools.root.query(`update hdk_releases set status = 'published' where release_id = $1`, [id]);
}

test('дерево: только разделы и статьи, видимые посетителю, статьи у открытого раздела', async () => {
  const top = await section(staff, 'help', { ru: 'Склад' });
  const child = await section(staff, 'help', { ru: 'Остатки' }, top.sectionId);
  const closed = await section(staff, 'help', { ru: 'Закрытый' });
  const open = await article(staff, { title: 'Пересчёт остатков', sectionId: child.sectionId });
  await article(staff, { title: 'Для клиентов', sectionId: child.sectionId, audience: 'clients' });
  await article(staff, { title: 'Только клиентам', sectionId: closed.sectionId, audience: 'clients' });
  const nav = (await publicNav({ space: 'help', section: child.number, locale: 'ru' }))!;
  expect(nav.path).toEqual([top.number, child.number]);
  expect(nav.articles.map((item) => item.title)).toEqual(['Пересчёт остатков']);
  expect(nav.sections.map((item) => [item.name, item.children.map((inner) => inner.name)])).toEqual([['Склад', ['Остатки']]]);
  expect(JSON.stringify(nav)).not.toMatch(/Закрытый|клиент/i);
  expect((await publicNav({ space: 'help', section: null, locale: 'ru' }))!.articles).toEqual([]);
  for (const space of ['clients', 'internal', 'нет']) expect(await publicNav({ space, section: null, locale: 'ru' }), space).toBeNull();
  expect(open.number).toBeGreaterThan(0);
});

test('"изменено в версии" по последнему видимому посетителю выпуску, список релизов знает виды и модули', async () => {
  const place = await section(staff, 'help', { ru: 'Касса' });
  const d = await article(staff, { title: 'Закрытие смены', sectionId: place.sectionId });
  const page = async () => {
    const found = await publicArticlePage({ ref: `${d.number}-${await slugOf(d.articleId)}`, locale: 'ru' });
    return found?.kind === 'article' ? found.changedIn : undefined;
  };
  expect(await page()).toBeNull();
  await release('5.1', '2026-11-01', 'public', d.articleId);
  await release('5.2', '2026-12-01', 'public', d.articleId, 'new');
  await release('5.3', '2026-12-20', 'internal', d.articleId);
  expect(await page()).toBe('5.2');
  expect((await publicReleases({ locale: 'ru' })).map((item) => [item.version, item.kinds, item.moduleIds])).toEqual([['5.2', ['new'], [staff.moduleId]], ['5.1', ['fixed'], [staff.moduleId]]]);
});

test('список справок: только открытые, с описанием', async () => {
  const admin = staffCtx(staff.admin);
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры' }, descriptions: { ru: 'Для дилеров' }, maxAudience: 'public' });
  await saveHelpSite(admin, { code: 'partners', site: { code: 'partners', accent: 'teal' } });
  expect(await publicSites('ru')).toEqual([{ code: 'partners', name: 'Партнёры', description: 'Для дилеров', href: '/ru/kb/partners' }]);
  await pools.root.query(`update hdk_spaces set max_audience = 'clients' where code = 'partners'`);
  expect(await publicSites('ru')).toEqual([]);
});
