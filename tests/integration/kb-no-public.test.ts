import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { saveSpace } from '@/modules/hdk/api/spaces';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedPublicArticle } from './isolation/seed-everything';

// До согласования вехи K2 публичных статей нет (решение 0188, пункт 5): база отклоняет аудиторию public у статьи и
// max_audience public у пространства, кроме Справки по умолчанию (независимая проверка K0, находки B2 и B6; решение
// 0199). Публичную статью тестов ставит только суперпользователь в обход триггеров (seedPublicArticle).

const SYSTEM = { type: 'system', job: 'integration-test' } as const;
const run = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params));

test('no actor sets audience public on an article: staff, system and the owner of the database are refused', async () => {
  const admin = (await staffWithRole('admin')).actor;
  await expect(run(admin, `insert into hdk_articles (audience, original_locale) values ('public', 'ru')`)).rejects.toThrow(/public/);
  const a = (await run(admin, `insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0].article_id as string;
  await expect(run(admin, `update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/public/);
  await expect(run(SYSTEM, `update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/public/);
  await expect(pools.root.query(`insert into hdk_articles (audience, original_locale) values ('public', 'ru')`)).rejects.toThrow(/public/);
  expect((await pools.root.query(`select audience from hdk_articles where article_id = $1`, [a])).rows).toEqual([{ audience: 'clients' }]);
});

test('the seeded public article bypasses the rule only as superuser without triggers and lands in Help', async () => {
  const pub = await seedPublicArticle();
  const row = (await pools.root.query(`select a.audience, s.code from hdk_articles a join hdk_spaces s using (space_id) where a.article_id = $1`, [pub.articleId])).rows[0];
  expect(row).toEqual({ audience: 'public', code: 'help' });
  // Правка такой статьи без смены аудитории не отклоняется: правило ловит только установку public.
  await run(SYSTEM, `update hdk_articles set module_id = null where article_id = $1`, [pub.articleId]);
  // Сузить её можно.
  await run(SYSTEM, `update hdk_articles set audience = 'clients' where article_id = $1`, [pub.articleId]);
});

test('max_audience public only for the default Help space; saveSpace refuses public for any other space', async () => {
  const admin = (await staffWithRole('admin')).actor;
  await expect(run(admin, `insert into hdk_spaces (code, max_audience) values ('open', 'public')`)).rejects.toThrow(/public/);
  await expect(run(admin, `update hdk_spaces set max_audience = 'public' where code = 'clients'`)).rejects.toThrow(/public/);
  // Справка остаётся public, её можно править; повтор пространств по умолчанию проходит.
  expect((await run(admin, `update hdk_spaces set position = 7 where code = 'help'`)).rowCount).toBe(1);
  await pools.root.query(`select app.hdk_default_spaces()`);

  const ctx = staffCtx(await staffWithRole('admin'));
  await expect(saveSpace(ctx, { code: 'open', names: { ru: 'Открытое' }, maxAudience: 'public' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveSpace(ctx, { code: 'internal', names: { ru: 'Внутреннее' }, maxAudience: 'public' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_spaces where max_audience = 'public'`)).rows[0].n).toBe(1);
  // Экран Справки передаёт её аудиторию без изменения (решение 0193, пункт 3).
  await saveSpace(ctx, { code: 'help', names: { ru: 'Справка' }, maxAudience: 'public' });
  expect((await pools.root.query(`select max_audience from hdk_spaces where code = 'help'`)).rows[0].max_audience).toBe('public');
});
