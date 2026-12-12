import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { saveSpace } from '@/modules/hdk/api/spaces';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedPublicArticle } from './isolation/seed-everything';

// До вехи K2 публичных статей не было (решение 0188, пункт 5; решение 0199): триггеры t_hdk_articles_no_public и
// t_hdk_spaces_no_public отклоняли аудиторию public у любого актора. Веха K2 (задача 4, решение 13 плана K2, решение
// 0212) снимает их и ставит вместо них инвариант копии для читателей: публичная копия появляется только из версии,
// согласованной по правилу пространства не автором. Публичная статья без согласования по-прежнему не появляется ни у
// кого, кроме суперпользователя в обход инварианта (seedPublicArticle). Согласованный путь проверяет
// kb-public-audience.test.ts.

const SYSTEM = { type: 'system', job: 'integration-test' } as const;
const run = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params));

/** Опубликованная копия статьи для клиентов из черновика без согласования (как на этапе 1). */
async function clientsCopy(articleId: string) {
  const a = (await pools.root.query(`select number from hdk_articles where article_id = $1`, [articleId])).rows[0];
  const v = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Справка', '{"version":1,"blocks":[]}', 'published') returning version_id`, [articleId]))
    .rows[0].version_id;
  await pools.root.query(
    `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
     values ($1, $2, 'ru', $3, 'clients', 'Справка', '{"version":1,"blocks":[]}', 'Справка', 'spravka', 'ru')`,
    [articleId, a.number, v],
  );
}

test('no actor makes a copy public without approval: staff, system and the owner of the database are refused', async () => {
  const admin = (await staffWithRole('admin')).actor;
  // Аудитория public у статьи без копии больше не запрещена: она ничего не открывает, пока нет согласованной версии.
  const draftOnly = (await run(admin, `insert into hdk_articles (audience, original_locale) values ('public', 'ru') returning article_id`)).rows[0].article_id as string;
  expect((await pools.root.query(`select s.code from hdk_articles a join hdk_spaces s using (space_id) where a.article_id = $1`, [draftOnly])).rows).toEqual([{ code: 'help' }]);
  // Статья Справки с опубликованной копией без согласования публичной не становится ни у кого.
  const a = (await run(admin, `insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0].article_id as string;
  await pools.root.query(`update hdk_articles set space_id = (select space_id from hdk_spaces where code = 'help') where article_id = $1`, [a]);
  await clientsCopy(a);
  await expect(run(admin, `update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/Публичная копия/);
  await expect(run(SYSTEM, `update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/Публичная копия/);
  await expect(pools.root.query(`update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/Публичная копия/);
  expect((await pools.root.query(`select audience from hdk_articles where article_id = $1`, [a])).rows).toEqual([{ audience: 'clients' }]);
  expect((await pools.root.query(`select count(*)::int as n from hdk_published where audience = 'public'`)).rows[0].n).toBe(0);
});

test('the seeded public article bypasses the invariant only as superuser without the trigger and lands in Help', async () => {
  const pub = await seedPublicArticle();
  const row = (await pools.root.query(`select a.audience, s.code from hdk_articles a join hdk_spaces s using (space_id) where a.article_id = $1`, [pub.articleId])).rows[0];
  expect(row).toEqual({ audience: 'public', code: 'help' });
  // Правка такой статьи без смены аудитории и версии копии не отклоняется: инвариант ловит только новую публичную копию.
  await run(SYSTEM, `update hdk_articles set module_id = null where article_id = $1`, [pub.articleId]);
  // Сузить её можно.
  await run(SYSTEM, `update hdk_articles set audience = 'clients' where article_id = $1`, [pub.articleId]);
  // Открыть снова без согласованной версии нельзя.
  await expect(run(SYSTEM, `update hdk_articles set audience = 'public' where article_id = $1`, [pub.articleId])).rejects.toThrow(/Публичная копия/);
});

test('saveSpace refuses public for the default client and internal spaces; a public space shows nothing without an approved version', async () => {
  const ctx = staffCtx(await staffWithRole('admin'));
  // Отдельная справка (EXT1-4d, решение 0347): новое пространство может быть открытым, пространства по умолчанию для
  // клиентов и сотрудников нет.
  await expect(saveSpace(ctx, { code: 'internal', names: { ru: 'Внутреннее' }, maxAudience: 'public' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveSpace(ctx, { code: 'clients', names: { ru: 'Клиенты' }, maxAudience: 'public' })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveSpace(ctx, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'public' });
  expect((await pools.root.query(`select max_audience from hdk_spaces where code = 'partners'`)).rows[0].max_audience).toBe('public');
  // Экран Справки передаёт её аудиторию без изменения (решение 0193, пункт 3).
  await saveSpace(ctx, { code: 'help', names: { ru: 'Справка' }, maxAudience: 'public' });
  expect((await pools.root.query(`select max_audience from hdk_spaces where code = 'help'`)).rows[0].max_audience).toBe('public');
  // Пространство public в базе (запрет 0147 снят): копия его статьи без согласования публичной не становится.
  const admin = (await staffWithRole('admin')).actor;
  const space = (await run(admin, `insert into hdk_spaces (code, max_audience) values ('open', 'public') returning space_id`)).rows[0].space_id as string;
  const a = (await run(admin, `insert into hdk_articles (audience, original_locale, space_id) values ('clients', 'ru', $1) returning article_id`, [space])).rows[0].article_id as string;
  await clientsCopy(a);
  await expect(run(admin, `update hdk_articles set audience = 'public' where article_id = $1`, [a])).rejects.toThrow(/Публичная копия/);
  await pools.root.query(`select app.hdk_default_spaces()`);
});
