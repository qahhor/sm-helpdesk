import type { PoolClient } from 'pg';
import { expect, test } from 'vitest';
import { seedAgentToken } from '../helpers/agent';
import { asActor, pools } from '../helpers/db';
import { seedEverything, seedPublicArticle } from './seed-everything';
import { DOMAIN_OBJECTS, type Write } from './tables';

const releaseColumn = (name: string) => name === 'hdk_release_item_translations' ? 'item_id' : 'release_id';
async function expectedReleaseRows(name: string, audiences: string[]) {
  const joins = name === 'hdk_releases' ? 'hdk_releases x' : name === 'hdk_release_item_translations'
    ? `${name} x join hdk_release_items i using (item_id) join hdk_releases r using (release_id)`
    : `${name} x join hdk_releases r using (release_id)`;
  return (await pools.root.query(`select x.${releaseColumn(name)} as id from ${joins} where status='published' and audience=any($1)`, [audiences])).rows.map((r) => r.id).sort();
}

/** Опубликованная идея (решение 2 плана M7): видна клиентам всех организаций. */
const PUBLISHED = (alias: string) => `(${alias}.status not in ('pending_review', 'declined') and ${alias}.published_on is not null)`;

/**
 * Вид published-or-own (веха M7): какие строки клиент видит законно. column: что читается под клиентом; violations:
 * запрос суперпользователя, который из прочитанных строк ($1) возвращает те, что клиенту ($2) видеть нельзя.
 */
const PUBLISHED_OR_OWN: Record<string, { column: string; violations: string }> = {
  hdi_ideas: {
    column: 'idea_id as id',
    violations: `select x.idea_id from hdi_ideas x where x.idea_id = any($1::uuid[]) and not (${PUBLISHED('x')} or x.author_id = $2::uuid)`,
  },
  hdi_idea_translations: {
    column: 'translation_id as id',
    violations: `select x.translation_id from hdi_idea_translations x join hdi_ideas i on i.idea_id = x.idea_id
                  where x.translation_id = any($1::uuid[]) and (x.status in ('outdated', 'rejected') or not (${PUBLISHED('i')} or i.author_id = $2::uuid))`,
  },
  hdi_comments: {
    column: 'comment_id as id',
    violations: `select x.comment_id from hdi_comments x join hdi_ideas i on i.idea_id = x.idea_id
                  where x.comment_id = any($1::uuid[]) and not (x.author_id = $2::uuid or (x.status = 'published' and (${PUBLISHED('i')} or i.author_id = $2::uuid)))`,
  },
  hdi_attachments: {
    column: 'attachment_id as id',
    violations: `select x.attachment_id from hdi_attachments x left join hdi_ideas i on i.idea_id = x.idea_id
                  where x.attachment_id = any($1::uuid[]) and not (x.uploader_id = $2::uuid or (x.scan_status = 'clean' and i.published_on is not null))`,
  },
  // Комментарии к статьям (веха K3, задача В2; K-I12): из таблицы только свои; в представлении только опубликованные
  // к статье, копия которой на языке комментария видна клиенту.
  hdk_comments: {
    column: 'comment_id as id',
    violations: `select x.comment_id from hdk_comments x where x.comment_id = any($1::uuid[]) and x.author_id <> $2::uuid`,
  },
  hdk_comments_shown: {
    column: 'comment_id as id',
    violations: `select x.comment_id from hdk_comments x
                  where x.comment_id = any($1::uuid[]) and $2::uuid is not null
                    and not (x.status = 'published'
                             and exists (select 1 from hdk_published p where p.article_id = x.article_id and p.locale = x.locale and p.audience in ('public', 'clients')))`,
  },
};

const rowsOrDenied = (query: Promise<{ rows: Record<string, unknown>[] }>) =>
  query.then(
    (result) => result.rows,
    (error) => {
      expect(String(error)).toMatch(/permission denied/);
      return [] as Record<string, unknown>[];
    },
  );

test('у каждой таблицы и представления предметной области есть строка в наборе изоляции', async () => {
  const r = await pools.owner.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') order by 1`);
  expect(r.rows.map((x) => x.relname)).toEqual(Object.keys(DOMAIN_OBJECTS).sort());
});

test('в каждой таблице набора есть данные для проверки', async () => {
  const f = await seedEverything();
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS)) {
    // Представление само отбирает строки по актору, поэтому без актора пусто даже у суперпользователя.
    // Представления агента (веха M8b) отдают строки только актору agent с действующим токеном.
    const found =
      rule.agent === 'via-view'
        ? await asActor(pools.app, f.agent, (c) => c.query(`select 1 from ${name} limit 1`))
        : name === 'hdu_user_profiles' || name === 'hdp_problems_public'
          ? await asActor(pools.app, { type: 'system', job: 'test' }, (c) => c.query(`select 1 from ${name} limit 1`))
          : // Представление первой линии (веха M8c) отдаёт строки только сотрудникам.
            name === 'hda_code_checks'
            ? await asActor(pools.app, f.l1.actor, (c) => c.query(`select 1 from ${name} limit 1`))
            : await pools.root.query(`select 1 from ${name} limit 1`);
    expect(found.rowCount, name).toBe(1);
  }
});

test('запрос без актора не возвращает ни одной строки ни под одной ролью приложения', async () => {
  await seedEverything();
  for (const name of Object.keys(DOMAIN_OBJECTS))
    for (const [role, pool] of [
      ['hub_app', pools.app],
      ['hub_auth', pools.auth],
    ] as const)
      expect(await rowsOrDenied(pool.query(`select * from ${name}`)), `${name} без актора под ролью ${role}`).toEqual([]);
});

test('клиент видит в каждой таблице ровно то, что записано в наборе', async () => {
  const f = await seedEverything();
  // Публичная статья: клиент видит и её (веха K0, задача 1), вид published-audience проверяет обе аудитории.
  await seedPublicArticle();
  const people = new Set(
    (await pools.root.query(`select user_id from hdu_memberships where org_id = $1 union select user_id from hdu_staff where state = 'active'`, [f.orgA.orgId])).rows.map(
      (row) => row.user_id as string,
    ),
  );
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS)) {
    let seen = 0;
    for (const actor of [f.aUser.actor, f.aAdmin.actor]) {
      // Столбец, по которому видно принадлежность. Не select *: у hub_app нет права на секретные столбцы
      // (например, хеш токена приглашения), и отказ выглядел бы как "клиент ничего не видит".
      const column =
        rule.client === 'published-or-own'
          ? PUBLISHED_OR_OWN[name]!.column
          : rule.client === 'space-audience'
            ? SPACE_AUDIENCE[name]!.column
            : rule.client === 'release-audience' ? releaseColumn(name) + ' as id'
            : rule.client === 'published-tag'
              ? 'tag_id'
              : { none: '1', all: '1', 'own-category': 'category', 'own-org': 'org_id', 'org-people': 'user_id', 'own-user': 'user_id', 'published-audience': 'audience', 'published-link': 'article_id', 'decided-only': 'status', 'shown-only': 'number, locale', 'active-audience': 'announcement_id' }[rule.client];
      const selected = name === 'hdk_exports' ? 'requested_by as user_id' : column;
      const rows = await rowsOrDenied(asActor(pools.app, actor, (c) => c.query(`select ${selected} from ${name}`)));
      seen += rows.length;
      const label = `${name} для ${actor.orgRole}`;
      if (rule.client === 'release-audience') expect(rows.map((r) => r.id).sort(), label).toEqual(await expectedReleaseRows(name, ['clients','public']));
      if (rule.client === 'none') expect(rows, label).toEqual([]);
      if (rule.client === 'all') expect(rows.length, label).toBeGreaterThan(0);
      if (rule.client === 'own-category') {
        const own = (await pools.root.query(`select category from hdu_organizations where org_id = $1`, [actor.orgId])).rows[0]?.category as string | null;
        expect(own, label).not.toBeNull();
        expect(rows.length, label).toBeGreaterThan(0);
        expect(rows.filter((row) => row.category !== own), label).toEqual([]);
      }
      if (rule.client === 'own-org') expect(rows.filter((row) => row.org_id !== f.orgA.orgId), label).toEqual([]);
      if (rule.client === 'org-people') expect(rows.filter((row) => !people.has(row.user_id as string)), label).toEqual([]);
      if (rule.client === 'own-user') expect(rows.filter((row) => row.user_id !== actor.userId), label).toEqual([]);
      if (rule.client === 'published-audience') {
        expect(rows.filter((row) => row.audience !== 'clients' && row.audience !== 'public'), label).toEqual([]);
        for (const audience of ['public', 'clients']) expect(rows.filter((row) => row.audience === audience).length, `${label}: ${audience}`).toBeGreaterThan(0);
      }
      if (rule.client === 'decided-only') expect(rows.filter((row) => row.status !== 'decided' && row.status !== 'lapsed'), label).toEqual([]);
      if (rule.client === 'shown-only') {
        // Суперпользователь проверяет по таблицам, что каждая прочитанная строка показана законно (решение 2).
        const bad = await pools.root.query(
          `select p.number, t.locale from hdp_problems p join hdp_problem_translations t on t.problem_id = p.problem_id
            where (p.number, t.locale) in (select (x ->> 'number')::bigint, x ->> 'locale' from jsonb_array_elements($1::jsonb) x)
              and not (p.show_to_clients and p.status <> 'closed' and (p.status <> 'fixed' or p.fixed_on > now() - interval '30 days')
                       and t.public_title <> '' and (not t.is_machine or t.accepted_by is not null))`,
          [JSON.stringify(rows)],
        );
        expect(bad.rows, label).toEqual([]);
      }
      if (rule.client === 'active-audience') {
        // Суперпользователь проверяет, что каждое прочитанное объявление начато, не старше архива и своей аудитории.
        const bad = await pools.root.query(
          `select a.announcement_id from hdp_announcements a
            where a.announcement_id = any($1::uuid[])
              and not (a.starts_on <= now() and a.ends_on > now() - interval '90 days'
                       and (a.audience <> 'server' or a.server_id = (select o.server_id from hdu_organizations o where o.org_id = $2)))`,
          [rows.map((row) => row.announcement_id), actor.orgId],
        );
        expect(bad.rows, label).toEqual([]);
        // Непринятый машинный перевод клиенту не виден ни одной строкой.
        if (name === 'hdp_announcement_translations')
          expect((await asActor(pools.app, actor, (c) => c.query(`select 1 from hdp_announcement_translations where is_machine and accepted_by is null`))).rows, label).toEqual([]);
      }
      if (rule.client === 'space-audience') expect(await spaceAudienceViolations(name, rows), label).toEqual([]);
      if (rule.client === 'published-tag') expect(await tagViolations(rows, ['public', 'clients']), label).toEqual([]);
      if (rule.client === 'published-link') {
        const bad = await pools.root.query(
          `select id from unnest($1::uuid[]) id where not exists (
             select 1 from hdk_published p where p.article_id = id and p.audience in ('public', 'clients')
               and p.type in ('solution', 'instruction', 'faq', 'release_note'))`, [rows.map((row) => row.article_id)],
        );
        expect(bad.rows, label).toEqual([]);
      }
      if (rule.client === 'published-or-own') {
        const probe = PUBLISHED_OR_OWN[name];
        expect(probe, `${name}: нет проверки published-or-own`).toBeDefined();
        const bad = await pools.root.query(probe!.violations, [rows.map((row) => row.id), actor.userId]);
        expect(bad.rows, label).toEqual([]);
      }
    }
    // Проверка "только своё" ничего не значит, если клиент не видит вообще ничего (проверка main, Q2).
    if (rule.client !== 'none') expect(seen, `${name}: клиент видит свои строки`).toBeGreaterThan(0);
  }
});

/**
 * Знания из кода (веха M8c; независимая проверка, находка I5): что агент может основным токеном и токеном запуска.
 * Основной токен читает каталог, пишет записи, шаблоны и заметки о модулях, строку сканирования только вставляет,
 * удаляет только шаблоны. Токен запуска читает выводы, историю сканирований не читает и ничего не пишет.
 */
type CodeAccess = { read: boolean; update: boolean; delete: boolean };
const CODE_AGENT: Record<string, { main: CodeAccess; run: CodeAccess }> = {
  hda_code_scans: { main: { read: true, update: false, delete: false }, run: { read: false, update: false, delete: false } },
  hda_code_error_entries: { main: { read: true, update: true, delete: false }, run: { read: true, update: false, delete: false } },
  hda_code_error_templates: { main: { read: true, update: true, delete: true }, run: { read: true, update: false, delete: false } },
  hda_code_module_notes: { main: { read: true, update: true, delete: false }, run: { read: true, update: false, delete: false } },
};

test('агент с действующим токеном не читает ни одной строки, кроме своих представлений, и ничего не меняет и не удаляет', async () => {
  const f = await seedEverything();
  // Основной токен и токен запуска по обращению организации A (веха M8b, решения 5, 15).
  const main = await seedAgentToken();
  const run = await seedAgentToken({ userId: main.userId, parentTokenId: main.tokenId, ticketId: f.tickets.aOrg.ticketId });
  const firstColumn = new Map(
    (
      await pools.owner.query(`select table_name, column_name from information_schema.columns where table_schema = 'public' and ordinal_position = 1`)
    ).rows.map((row) => [row.table_name as string, row.column_name as string]),
  );
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS)) {
    if (rule.agent === 'via-view') continue;
    for (const actor of [main.actor, run.actor]) {
      const label = `${name} для агента${actor.ticketId ? ' (токен запуска)' : ''}`;
      const seen = await rowsOrDenied(asActor(pools.app, actor, (c) => c.query(`select 1 from ${name}`)));
      // Знания из кода (веха M8c; независимая проверка, находка I5): явная таблица ожиданий CODE_AGENT. Чтение и
      // каждое изменение, которого нет в таблице, проверяются так же, как у остальных таблиц.
      const code = rule.agent === 'code-catalog' ? CODE_AGENT[name] : undefined;
      if (rule.agent === 'code-catalog') expect(code, `${name}: нет строки CODE_AGENT`).toBeDefined();
      const may = code ? (actor.ticketId ? code.run : code.main) : null;
      if (may) {
        const all = (await pools.root.query(`select 1 from ${name}`)).rowCount;
        if (may.read) expect(seen.length, label).toBe(all);
        else expect(seen, label).toEqual([]);
      } else if (rule.agent === 'reference') expect(seen.length, label).toBe((await pools.root.query(`select 1 from ${name}`)).rowCount);
      else expect(seen, label).toEqual([]);
      // Изменение и удаление: отказ правом или ни одной строки по политике.
      for (const [write, statement] of [
        ['update', `update ${name} set ${firstColumn.get(name)} = ${firstColumn.get(name)}`],
        ['delete', `delete from ${name}`],
      ] as const) {
        if (may?.[write]) continue;
        const changed = await asActor(pools.app, actor, (c) => c.query(statement)).then(
          (r) => r.rowCount ?? 0,
          (error) => {
            expect(String(error), `${statement} под агентом`).toMatch(/permission denied|cannot (update|delete from) view/);
            return 0;
          },
        );
        expect(changed, `${statement} под агентом`).toBe(0);
      }
      continue;
    }
  }
});

const WRITES: Write[] = ['insert', 'update', 'delete'];

test('права ролей приложения на изменение совпадают с набором', async () => {
  const actual = await pools.owner.query(`select c.relname as name, r.role, lower(p.priv) as priv
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('hub_app'), ('hub_auth')) r(role) cross join (values ('INSERT'), ('UPDATE'), ('DELETE')) p(priv)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege(r.role, c.oid, p.priv)`);
  const granted = (name: string, role: string) =>
    actual.rows.filter((row) => row.name === name && row.role === role).map((row) => row.priv as Write).sort();
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS)) {
    expect(granted(name, 'hub_app'), `${name} hub_app`).toEqual([...(rule.app ?? [])].sort());
    expect(granted(name, 'hub_auth'), `${name} hub_auth`).toEqual([...(rule.auth ?? [])].sort());
  }
});

test('изменения, которых нет в наборе, закрыты при любом акторе', async () => {
  const f = await seedEverything();
  const actors = [f.aAdmin.actor, f.adminStaff.actor, { type: 'system', job: 'test' } as const];
  // Первый столбец каждого объекта: обновление без изменения значения, только проверка права.
  const firstColumn = new Map(
    (
      await pools.owner.query(`select table_name, column_name from information_schema.columns where table_schema = 'public' and ordinal_position = 1`)
    ).rows.map((row) => [row.table_name as string, row.column_name as string]),
  );
  const statement = {
    update: (t: string) => `update ${t} set ${firstColumn.get(t)} = ${firstColumn.get(t)}`,
    delete: (t: string) => `delete from ${t}`,
  };
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS))
    for (const [role, pool, allowed] of [
      ['hub_app', pools.app, rule.app ?? []],
      ['hub_auth', pools.auth, rule.auth ?? []],
    ] as const)
      for (const write of WRITES.filter((w) => w !== 'insert' && !allowed.includes(w)) as ('update' | 'delete')[])
        for (const actor of actors)
          await expect(
            asActor(pool, actor, (c) => c.query(statement[write](name))),
            `${write} ${name} под ${role}`,
          ).rejects.toThrow(/permission denied|cannot (update|delete from) view/);
  expect(f.orgA.orgId).not.toBe(f.orgB.orgId);
});

/**
 * Вид space-audience (веха K0, задача 2): клиент видит строки только пространств с max_audience clients или public.
 * column: что читается под клиентом; space: запрос суперпользователя, который находит пространство прочитанной строки.
 */
const SPACE_AUDIENCE: Record<string, { column: string; space: string }> = {
  hdk_spaces: { column: 'space_id as id', space: `select x.space_id as id, x.space_id from hdk_spaces x` },
  hdk_space_translations: { column: 'translation_id as id', space: `select x.translation_id as id, x.space_id from hdk_space_translations x` },
  hdk_sections: { column: 'section_id as id', space: `select x.section_id as id, x.space_id from hdk_sections x` },
  hdk_section_translations: { column: 'translation_id as id', space: `select x.translation_id as id, s.space_id from hdk_section_translations x join hdk_sections s using (section_id)` },
  hdk_help_sites: { column: 'site_id as id', space: `select x.site_id as id, x.space_id from hdk_help_sites x` },
};

async function spaceAudienceViolations(name: string, rows: Record<string, unknown>[], allowed: readonly string[] = ['clients', 'public']): Promise<unknown[]> {
  const probe = SPACE_AUDIENCE[name];
  expect(probe, `${name}: нет проверки space-audience`).toBeDefined();
  const bad = await pools.root.query(
    `select r.id from (${probe!.space}) r join hdk_spaces sp on sp.space_id = r.space_id where r.id = any($1::uuid[]) and not (sp.max_audience = any($2::text[]))`,
    [rows.map((row) => row.id), allowed],
  );
  return bad.rows;
}

/**
 * Актор public (веха K0, задача 1; ТЗ 18.10, K-T1): посетитель без входа проходит по каждому объекту схемы public, включая
 * таблицы идентичности hdu_*, под обеими ролями приложения. Читает только то, что записано в поле public набора (и только
 * под hub_app), ничего не вставляет, не меняет и не удаляет нигде, в том числе в справочнике, который читает. Схема auth
 * библиотеки входа роли hub_app недоступна; под hub_auth актор public не открывается: withIdentity его не принимает
 * (kb-public-actor.test.ts).
 */
/** Запрос под ролью приложения от актора public без триггеров (только права и политики RLS); всегда откатывается. */
async function policyOnly(role: 'hub_app' | 'hub_auth', fn: (c: PoolClient) => Promise<unknown>): Promise<unknown> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    await client.query(`set local role ${role}`);
    await client.query(`select set_config('app.actor_type', 'public', true)`);
    return await fn(client);
  } finally {
    await client.query('rollback').catch(() => {});
    client.release();
  }
}

test('актор public читает только опубликованное для всех и справочник модулей и ничего не пишет ни под одной ролью', async () => {
  await seedEverything();
  await seedPublicArticle();
  const visitor = { type: 'public' } as const;
  const columns = await pools.owner.query(`select table_name, column_name, ordinal_position from information_schema.columns where table_schema = 'public' order by ordinal_position`);
  const firstColumn = new Map<string, string>();
  for (const row of columns.rows) if (!firstColumn.has(row.table_name)) firstColumn.set(row.table_name as string, row.column_name as string);
  for (const [name, rule] of Object.entries(DOMAIN_OBJECTS)) {
    const access = rule.public ?? 'none';
    for (const [role, pool] of [
      ['hub_app', pools.app],
      ['hub_auth', pools.auth],
    ] as const) {
      const label = `${name} для public под ${role}`;
      const column = access === 'public-audience' ? 'audience' : access === 'public-space' ? SPACE_AUDIENCE[name]!.column : access === 'public-tag' ? 'tag_id' : '1';
      const seen = await rowsOrDenied(asActor(pool, visitor, (c) => c.query(`select ${access === 'release-audience' ? releaseColumn(name) + ' as id' : column} from ${name}`)));
      if (role === 'hub_auth' || access === 'none') expect(seen, label).toEqual([]);
      else if (access === 'release-audience') {
        expect(seen.length, label).toBeGreaterThan(0);
        expect(seen.map((r) => r.id).sort(), label).toEqual(await expectedReleaseRows(name, ['public']));
      } else if (access === 'public-audience') {
        expect(seen.length, label).toBeGreaterThan(0);
        expect(seen.filter((row) => row.audience !== 'public'), label).toEqual([]);
      } else if (access === 'reference') expect(seen.length, label).toBe((await pools.root.query(`select 1 from ${name}`)).rowCount);
      else if (access === 'public-space') {
        // Пространства знаний (веха K0, задача 2): только Справка (max_audience public) и её разделы, и хотя бы одна строка.
        expect(seen.length, label).toBeGreaterThan(0);
        expect(await spaceAudienceViolations(name, seen, ['public']), label).toEqual([]);
      } else if (access === 'public-tag') {
        // Теги (веха K0, задача 4): только теги публичных опубликованных статей, и хотя бы один.
        expect(seen.length, label).toBeGreaterThan(0);
        expect(await tagViolations(seen, ['public']), label).toEqual([]);
      } else throw new Error(`${name}: вид ${access} проверяет тест своей таблицы`);

      // Вставка копии настоящей строки (только столбцы, на которые у роли есть право): отказ правом или политикой,
      // а не ограничением таблицы. Ограничение после политики означало бы, что политика строку пропустила. Триггеры
      // защиты срабатывают раньше политики и закрыли бы её собой, поэтому вставка идёт с выключенными триггерами
      // (session_replication_role = replica ставит суперпользователь, затем роль приложения): проверяется сама политика.
      const writable = (
        await pools.owner.query(
          `select column_name from information_schema.columns
            where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' and identity_generation is null
              and has_column_privilege($2, format('public.%I', table_name), column_name, 'INSERT')`,
          [name, role],
        )
      ).rows.map((row) => row.column_name as string);
      if (writable.length > 0) {
        const list = writable.map((c) => `"${c}"`).join(', ');
        const sample = (await pools.root.query(`select to_jsonb(t) as row from ${name} t limit 1`)).rows[0]?.row ?? {};
        await expect(
          policyOnly(role, (c) => c.query(`insert into ${name} (${list}) select ${list} from jsonb_populate_record(null::${name}, $1)`, [sample])),
          `insert ${label}`,
        ).rejects.toThrow(/permission denied|row-level security|cannot insert into view/);
      }
      for (const statement of [`update ${name} set ${firstColumn.get(name)} = ${firstColumn.get(name)}`, `delete from ${name}`]) {
        const changed = await asActor(pool, visitor, (c) => c.query(statement)).then(
          (r) => r.rowCount ?? 0,
          (error) => {
            expect(String(error), `${statement} под ${role}`).toMatch(/permission denied|cannot (update|delete from) view/);
            return 0;
          },
        );
        expect(changed, `${statement} под ${role} от public`).toBe(0);
      }
    }
  }
  // Схема auth (учётные записи, сессии библиотеки входа) роли hub_app закрыта целиком.
  const authTables = (await pools.owner.query(`select table_name from information_schema.tables where table_schema = 'auth'`)).rows.map((row) => row.table_name as string);
  expect(authTables.length).toBeGreaterThan(0);
  for (const table of authTables)
    await expect(asActor(pools.app, visitor, (c) => c.query(`select 1 from auth."${table}"`)), `auth.${table} под hub_app`).rejects.toThrow(/permission denied/);
});

/**
 * Виды published-tag и public-tag (веха K0, задача 4; решение 0192): прочитанный тег законен, только если он есть в
 * tag_ids копии опубликованного с аудиторией из allowed. Возвращает прочитанные теги, для которых такой копии нет.
 */
async function tagViolations(rows: Record<string, unknown>[], allowed: readonly string[]): Promise<unknown[]> {
  const bad = await pools.root.query(
    `select t.tag_id from hdk_tags t where t.tag_id = any($1::uuid[])
        and not exists (select 1 from hdk_published p where t.tag_id = any(p.tag_ids) and p.audience = any($2::text[]))`,
    [rows.map((row) => row.tag_id), allowed],
  );
  return bad.rows;
}
