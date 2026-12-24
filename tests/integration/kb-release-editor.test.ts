import { expect, test } from 'vitest';
import { listEditorReleases } from '@/modules/hdk/api/release-list';
import { getReleaseDraft, saveReleaseDraft } from '@/modules/hdk/api/release-editor';
import { setRoleLevel } from '@/modules/hdk/api/spaces';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { article, readerStaff } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

const draft = {
  version: '5.13', releasedAt: '2026-12-02', audience: 'public', moduleIds: [],
  translations: { ru: { title: 'Отчёты', intro: 'Стало быстрее' }, uz: { title: 'Hisobotlar', intro: '' }, en: { title: 'Reports', intro: 'Faster reports' } },
  items: [
    { kind: 'new', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: 'Экспорт', uz: 'Eksport', en: 'Export' } },
    { kind: 'improved', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: 'Скорость', uz: '', en: '' } },
    { kind: 'fixed', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: 'Фильтр', uz: '', en: '' } },
  ],
};

test('product and admin reopen three languages and update a draft with revision control', async () => {
  const product = staffCtx(await member('product'));
  const admin = staffCtx(await member('admin'));
  const { releaseId, revision } = await saveReleaseDraft(product, draft);
  const opened = await getReleaseDraft(admin, { releaseId });
  expect(opened).toMatchObject({ ...draft, releaseId, revision, status: 'draft' });
  await saveReleaseDraft(admin, { ...draft, releaseId, revision, items: [draft.items[2]] });
  await expect(saveReleaseDraft(product, { ...draft, releaseId, revision })).rejects.toMatchObject({ code: 'conflict' });
  expect((await getReleaseDraft(product, { releaseId })).items).toHaveLength(1);
  await expect(saveReleaseDraft(product, draft)).rejects.toMatchObject({ code: 'conflict' });
});

test('draft rows and every item translation are hidden from visitors and customers; only product and admin may edit', async () => {
  const product = staffCtx(await member('product'));
  const other = staffCtx(await member('agent_l2'));
  const { releaseId } = await saveReleaseDraft(product, draft);
  await expect(saveReleaseDraft(other, { ...draft, version: '5.14' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(getReleaseDraft(other, { releaseId })).rejects.toMatchObject({ code: 'forbidden' });
  for (const actor of [{ type: 'public' } as const, clientA, other.actor]) {
    await asActor(pools.app, actor, async (db) => {
      for (const table of ['hdk_releases', 'hdk_release_translations', 'hdk_release_items', 'hdk_release_item_translations']) {
        expect((await db.query(`select * from ${table}`)).rows).toEqual([]);
      }
    });
    await expect(asActor(pools.app, actor, (db) => db.query(
      "insert into hdk_releases(version,released_at,audience) values ('5.99',current_date,'public')",
    ))).rejects.toMatchObject({ code: '42501' });
    await expect(asActor(pools.app, actor, (db) => db.query(
      "insert into hdk_release_items(release_id,kind,position) values ($1,'new',8)", [releaseId],
    ))).rejects.toMatchObject({ code: '42501' });
    expect((await asActor(pools.app, actor, (db) => db.query(
      "update hdk_releases set audience='public' where release_id=$1 returning release_id", [releaseId],
    ))).rows).toEqual([]);
  }
  await expect(saveReleaseDraft(product, { ...draft, releasedAt: '2026-02-31' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('a draft links an idea in development and reports an unavailable idea before publication', async () => {
  const staff = staffCtx(await member('product'));
  const f = await seedTwoOrgs();
  const active = await addIdea(f.orgA.orgId, f.aUser, 'in_development');
  const open = await addIdea(f.orgA.orgId, f.aUser, 'open');
  const { releaseId, revision } = await saveReleaseDraft(staff, { ...draft, items: [{ ...draft.items[0], ideaNumber: active.number }] });
  await expect(saveReleaseDraft(staff, { ...draft, releaseId, revision, audience: 'internal', items: [{ ...draft.items[0], ideaNumber: active.number }] })).rejects.toMatchObject({ code: 'release_audience_conflict' });
  await expect(saveReleaseDraft(staff, { ...draft, releaseId, revision, items: [{ ...draft.items[0], ideaNumber: open.number }] })).rejects.toMatchObject({ code: 'idea_not_in_development' });
  expect((await getReleaseDraft(staff, { releaseId })).items[0]?.ideaNumber).toBe(active.number);
});

test('an editor who cannot see the linked article can reopen the release without exposing or removing that link', async () => {
  const people = await readerStaff();
  const admin = staffCtx(people.admin);
  const product = staffCtx(await member('product'));
  const hidden = await article(people, { title: 'Закрытый регламент', space: 'internal', audience: 'internal', publish: false });
  await setRoleLevel(admin, { code: 'internal', role: 'product', level: 0 });
  const { releaseId, revision } = await saveReleaseDraft(admin, { ...draft, items: [{ ...draft.items[0], articleNumber: hidden.number }] });
  const opened = await getReleaseDraft(product, { releaseId });
  expect(opened).toMatchObject({ readOnlyLinks: true, items: [{ articleNumber: null }] });
  await expect(saveReleaseDraft(product, { ...draft, releaseId, revision, items: opened.items })).rejects.toMatchObject({ code: 'release_hidden_link' });
  expect((await getReleaseDraft(admin, { releaseId })).items[0]?.articleNumber).toBe(hidden.number);
});

test('реестр релизов учитывает переводы и пункты, считает весь отбор и закрыт для первой линии', async () => {
  const editor = staffCtx(await member('product'));
  const saved = await saveReleaseDraft(editor, { ...draft, version: '72.381', audience: 'clients' });
  const query = { q: '72.381 REPORTS Фильтр', audience: 'clients', kind: 'fixed' };
  const rows = await listEditorReleases(editor, query);
  expect(rows.counts).toEqual({ all: 1, draft: 1, published: 0 });
  expect(rows.items).toMatchObject([{ ...saved, titles: { ru: 'Отчёты', en: 'Reports' }, total: 3 }]);
  const published = await listEditorReleases(editor, { ...query, state: 'published' });
  expect(published.items).toHaveLength(0);
  expect(published.counts).toEqual(rows.counts);
  for (const extra of [{ audience: 'public' }, { q: '72.381 %' }, { q: '72.381 _' }, { page: 1 }]) {
    expect((await listEditorReleases(editor, { ...query, ...extra })).items).toEqual([]);
  }
  await expect(listEditorReleases(staffCtx(await member('agent_l1')), {})).rejects.toMatchObject({ code: 'forbidden' });
});
