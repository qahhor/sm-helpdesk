import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { freshnessSweep } from '@/modules/hdk/api/freshness';
import { helpSiteChoices, helpSiteCodeById } from '@/modules/hdk/api/help-sites';
import { addRedirect, redirectsPage } from '@/modules/hdk/api/redirects';
import { publicArticlePage, publicFeedback, publicHelpSite, publicHome, publicPopular, publicRedirect } from '@/modules/hdk/api/public';
import { listSpaces, setSpaceArchived, spaceDetail } from '@/modules/hdk/api/spaces';
import { nightlyVersionsTx } from '@/modules/hdk/core/link-checks';
import { withActor } from '@/db/with-actor';
import { rootWithoutTriggers } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { audit } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, section } from './helpers/kb-reader';

// План HDK3, Ж2 (решение 0677): архив базы и возврат через модуль. Права на строки проверяет isolation/space-archive.test.ts, пути
// чтения kb-leak-paths.test.ts, здесь действие, журнал, сброс кеша и фоновые задачи.

const SYSTEM = { type: 'system', job: 'test' } as const;
let staff: ReaderStaff;
let admin: ReturnType<typeof staffCtx>;
let made: { articleId: string; number: number };

/** Открытая база "Дилеры" с опубликованной статьёй: статью Справки переносит база, без повторного согласования. */
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
  admin = staffCtx(staff.admin);
  const s = await section(staff, 'help', { ru: 'Дилерам' });
  made = await article(staff, { title: 'Скидки дилера', sectionId: s.sectionId });
  await pools.root.query(`insert into hdk_spaces (code, max_audience, approval_policy, position) values ('dilery', 'public', '{"steps":1,"self_publish":false}', 40)`);
  await pools.root.query(`insert into hdk_space_translations (space_id, locale, name) select space_id, 'ru', 'Дилеры' from hdk_spaces where code = 'dilery'`);
  await pools.root.query(`insert into hdk_space_members (space_id, role, level) select space_id, r, l from hdk_spaces cross join (values ('agent_l1', 2), ('care', 5)) v(r, l) where code = 'dilery'`);
  await pools.root.query(`insert into hdk_help_sites (space_id, code) select space_id, 'dilery' from hdk_spaces where code = 'dilery'`);
  for (const table of ['hdk_articles', 'hdk_published', 'hdk_search_documents', 'hdk_sections'])
    await rootWithoutTriggers(`update ${table} set space_id = (select space_id from hdk_spaces where code = 'dilery') where ${table === 'hdk_sections' ? `section_id = $1` : table === 'hdk_search_documents' ? `ref_id = $1` : `article_id = $1`}`, [table === 'hdk_sections' ? s.sectionId : made.articleId]);
  await pools.root.query(`delete from hdk_cdn_purges`);
});
afterEach(() => setJobQueueForTests(null));

const queued = async () => (await pools.root.query(`select kind, count(*)::int as n from hdk_cdn_purges group by kind order by kind`)).rows;
const page = () => publicArticlePage({ ref: String(made.number), locale: 'ru' });

test('архив закрывает статью, сайт, "Популярное", оценку и старый адрес; возврат открывает без новой публикации', async () => {
  await addRedirect(admin, { from: '/kb/skidki', to: String(made.number) });
  const site = (await helpSiteChoices()).find((row) => row.code === 'dilery')!;
  expect(await page()).not.toBeNull();
  await setSpaceArchived(admin, { code: 'dilery', archived: true });
  expect(await page()).toBeNull();
  expect(await publicHelpSite({ code: 'dilery', locale: 'ru' })).toBeNull();
  expect(JSON.stringify([await publicHome({ locale: 'ru' }), await publicPopular({ locale: 'ru' })])).not.toContain('Скидки');
  expect(await publicRedirect({ path: '/ru/kb/skidki' })).toBeNull();
  expect((await redirectsPage(admin)).rows[0]).toMatchObject({ from: '/kb/skidki', opens: false });
  await expect(publicFeedback({ number: made.number, locale: 'ru', helpful: true }, { hash: 'a'.repeat(64), reader: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'not_found' });
  expect((await helpSiteChoices()).map((row) => row.code)).not.toContain('dilery');
  expect(await helpSiteCodeById(site.siteId)).toBeNull();
  // Страницы базы уходят из кеша Cloudflare той же транзакцией.
  expect(await queued()).toEqual([{ kind: 'article', n: 1 }, { kind: 'home', n: 1 }, { kind: 'section', n: 1 }]);
  await setSpaceArchived(admin, { code: 'dilery', archived: false });
  expect(await page()).not.toBeNull();
  expect(await publicRedirect({ path: '/ru/kb/skidki' })).toContain(`/ru/kb/a/${made.number}-`);
  expect((await audit('kb.space_archived')).map((row) => row.diff)).toEqual([{ code: 'dilery', articles: 1 }]);
  expect((await audit('kb.space_restored')).map((row) => row.diff)).toEqual([{ code: 'dilery', articles: 1 }]);
});

test('только администратор со свежим входом; повтор и базы по умолчанию', async () => {
  for (const person of [staff.care, staff.author]) await expect(setSpaceArchived(staffCtx(person), { code: 'dilery', archived: true })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setSpaceArchived({ ...admin, freshAuthAt: new Date(Date.now() - 60 * 60_000) }, { code: 'dilery', archived: true })).rejects.toMatchObject({ code: 'stale_session' });
  for (const code of ['help', 'clients', 'internal']) await expect(setSpaceArchived(admin, { code, archived: true })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(setSpaceArchived(admin, { code: 'nobase', archived: true })).rejects.toMatchObject({ code: 'not_found' });
  await setSpaceArchived(admin, { code: 'dilery', archived: true });
  await setSpaceArchived(admin, { code: 'dilery', archived: true });
  expect(await audit('kb.space_archived')).toHaveLength(1);
  // Управляющий видит базу с отметкой, автор базы её больше не находит.
  expect(await spaceDetail(staffCtx(staff.care), { code: 'dilery' })).toMatchObject({ level: 5, archivedOn: expect.any(Date), activeArticles: 1 });
  expect((await listSpaces(staffCtx(staff.author))).map((space) => space.code)).not.toContain('dilery');
});

test('фоновые задачи архивную базу пропускают', async () => {
  await rootWithoutTriggers(`update hdk_articles set verified_until = current_date - 5 where article_id = $1`, [made.articleId]);
  await setSpaceArchived(admin, { code: 'dilery', archived: true });
  expect((await freshnessSweep(SYSTEM)).marked).toBe(0);
  expect(await withActor(SYSTEM, (tx) => nightlyVersionsTx(tx, 100))).toEqual([]);
  await setSpaceArchived(admin, { code: 'dilery', archived: false });
  expect((await freshnessSweep(SYSTEM)).marked).toBe(1);
  expect(await withActor(SYSTEM, (tx) => nightlyVersionsTx(tx, 100))).toHaveLength(1);
});
