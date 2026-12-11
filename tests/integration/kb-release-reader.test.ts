import { expect, test } from 'vitest';
import { publicRelease, publicReleases } from '@/modules/hdk/api/public';
import { clientRelease, clientReleases, markReleaseRead, setReleaseSubscription, unreadReleaseCount } from '@/modules/hdk/api/release-reader';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { seedPublicArticle } from './isolation/seed-everything';

async function release(version: string, audience: string, status = 'published') {
  const r = await pools.root.query('insert into hdk_releases (version, released_at, audience) values ($1,current_date,$2) returning release_id', [version, audience]);
  const id = r.rows[0].release_id as string;
  await pools.root.query("insert into hdk_release_translations (release_id, locale, title, intro) values ($1,'ru',$2,'')", [id, version]);
  if (status === 'published') await pools.root.query("update hdk_releases set status='published' where release_id=$1", [id]);
  return id;
}

test('список и чтение релиза учитывают аудиторию, язык и собственный статус каждого клиента', async () => {
  const f = await seedTwoOrgs();
  const api = { locale: 'en' } as const;
  const id = await release('5.1', 'public', 'draft');
  const published = await seedPublicArticle('Правила оформления заказа');
  const hidden = (await pools.root.query("insert into hdk_articles (audience,original_locale) values ('internal','ru') returning article_id")).rows[0].article_id;
  const target = await pools.root.query(`insert into hdr_product_modules (code,name) values ('trade','{"ru":"Торговля"}') returning module_id`);
  for (const [position, module, text] of [[0, null, 'Общие изменения'], [1, target.rows[0].module_id, 'Заказы']] as const) {
    const item = await pools.root.query("insert into hdk_release_items (release_id,module_id,kind,position,article_id) values ($1,$2,'new',$3,$4) returning item_id", [id, module, position, position === 0 ? hidden : published.articleId]);
    await pools.root.query("insert into hdk_release_item_translations (item_id,locale,text) values ($1,'ru',$2)", [item.rows[0].item_id,text]);
  }
  await pools.root.query("update hdk_releases set status='published' where release_id=$1", [id]);
  await release('5.2', 'clients');
  await release('5.3', 'internal');
  await release('5.4', 'public', 'draft');
  expect((await publicReleases(api)).map((r) => r.version)).toEqual(['5.1']);
  const open = await publicRelease({ ...api, version: '5.1' });
  expect(open?.items[0]?.links).toEqual([]);
  expect(open?.items[1]?.links[0]?.href).toContain('/en/kb/a/');
  expect(JSON.stringify(open)).not.toContain(hidden);
  for (const version of ['5.2', '5.3', '5.4']) expect(await publicRelease({ ...api, version })).toBeNull();
  expect((await clientReleases(f.aUser, api)).unread).toBe(2);
  expect((await clientRelease(f.aUser, { ...api, version: '5.1', module: 'trade' }))?.items.map((i) => i.text)).toEqual(['Заказы', 'Общие изменения']);
  await clientRelease(f.aUser, { ...api, version: '5.1' });
  expect((await clientReleases(f.aUser, api)).unread).toBe(1);
  expect((await clientReleases(f.bUser, api)).unread).toBe(2);
  expect(await clientRelease(f.aUser, { ...api, version: '5.4' })).toBeNull();
  expect((await asActor(pools.app, f.bUser.actor, (c) => c.query('select * from hdk_release_reads'))).rows).toEqual([]);
});

test('подписка принадлежит клиенту, повторное включение и отключение безопасны', async () => {
  const f = await seedTwoOrgs();
  await Promise.all([setReleaseSubscription(f.aUser, { subscribed: true }), setReleaseSubscription(f.aUser, { subscribed: true })]);
  expect((await clientReleases(f.aUser, { locale: 'ru' })).subscribed).toBe(true);
  expect((await clientReleases(f.bUser, { locale: 'ru' })).subscribed).toBe(false);
  await expect(asActor(pools.app, f.bUser.actor, (c) => c.query('insert into hdk_release_subscriptions (user_id) values ($1)', [f.aAdmin.userId]))).rejects.toThrow(/row-level security/);
  await setReleaseSubscription(f.aUser, { subscribed: false });
  expect((await clientReleases(f.aUser, { locale: 'ru' })).subscribed).toBe(false);
});

// Счётчик непрочитанных релизов в меню кабинета и отметка "прочитано" (разбор модуля hdk, план MR2, пункт Д): только
// опубликованные с названием, у каждого клиента свой; повтор отметки ничего не меняет, черновик не отмечается.
test('непрочитанные релизы клиента: счётчик, отметка, повтор и черновик', async () => {
  const f = await seedTwoOrgs();
  await release('6.1', 'clients');
  await release('6.2', 'public');
  await release('6.3', 'clients', 'draft');
  expect(await unreadReleaseCount(f.aUser)).toBe(2);
  await markReleaseRead(f.aUser, { version: '6.1' });
  await markReleaseRead(f.aUser, { version: '6.1' });
  await markReleaseRead(f.aUser, { version: '6.3' });
  expect(await unreadReleaseCount(f.aUser)).toBe(1);
  expect(await unreadReleaseCount(f.bUser)).toBe(2);
  await expect(markReleaseRead(f.aUser, { version: 'не версия' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(unreadReleaseCount({ actor: { type: 'public' } } as never)).rejects.toMatchObject({ code: 'forbidden' });
});
