import { cpSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { runCli } from '@/cli/commands';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { clientSolutionPage } from '@/modules/hdk/api/client';
import { freshnessSweep } from '@/modules/hdk/api/freshness';
import { migrate } from '../../scripts/db/migrate.mjs';
import { clientCtx } from './helpers/auth';
import { dropMigratedObjects, pools } from './helpers/db';
import { editPublished, publish, READY, writeSummary } from './helpers/kb-flow';
import { staffCtx, staffWithRole } from './helpers/auth';
import { memoryMailerPerTest } from './helpers/mail';
import { seedTwoOrgs } from './isolation/fixture';

// Волна W15, B2.2 (долг задачи 9 вехи K2; решение 0227): миграции K1 и K2 (0148 и дальше) на базе пилотного вида.
// База доводится до 0147 (конец этапа 1 и K0), в неё прямыми запросами кладутся начальные данные пилота и решения этапа 1
// в том виде, в каком их писал код этапа 1. Команда hub seed:pilot до миграций не запускается: нынешний код читает и
// пишет колонки, которых в базе 0147 ещё нет (порядок модулей 0604, описание тега 0614). Решения: опубликованное, опубликованное с
// черновиком поверх, внутреннее, черновик и архивное. Затем применяются остальные миграции. Данные этапа 1 остаются
// как были, новые колонки получают значения по правилам миграций, новый код читает и правит старые статьи.
//
// Откат кода по docs/runbooks/rollback.md (прежний код на новой базе) этим тестом не проверяется: прежний код в тест
// не загрузить. Он проигран отдельно, итог в docs/archive/plans/K2-report.md.

memoryMailerPerTest();
const ADMIN_EMAIL = 'pilot-admin@smartup.example';

beforeEach(() => setJobQueueForTests(new MemoryJobQueue()));
afterEach(() => setJobQueueForTests(null));

const upTo = async (prefix: string): Promise<void> => {
  const partial = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(partial, name));
  await migrate({ dir: partial });
};
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pools.root.query(sql, params)).rows as T[];

/** Начальные данные пилота из примера: их же после миграций дописывает hub seed:pilot. */
const SEED_FILE = 'docs/pilot/seed.example.json';
type PilotFile = {
  modules: { code: string; name: unknown; screens: unknown }[];
  templates: { shortcut: string; title: string; body: unknown; module: string | null; enabled: boolean }[];
  playbooks: { module: string; type: string; body: string }[];
  tags: { name: string; color: string }[];
};

/** Справочники пилота в колонках базы 0147, как их записал код этапа 1. */
async function stageOneData(adminId: string): Promise<void> {
  const file = JSON.parse(readFileSync(SEED_FILE, 'utf8')) as PilotFile;
  for (const row of file.modules)
    await rows(`insert into hdr_product_modules (code, name, screens, created_by, modified_by) values ($1, $2, $3, $4, $4)`, [row.code, JSON.stringify(row.name), JSON.stringify(row.screens), adminId]);
  for (const row of file.templates)
    await rows(
      `insert into hdr_reply_templates (shortcut, title, body, module_id, is_enabled, created_by, modified_by) values ($1, $2, $3, (select module_id from hdr_product_modules where code = $4), $5, $6, $6)`,
      [row.shortcut, row.title, JSON.stringify(row.body), row.module, row.enabled, adminId],
    );
  for (const row of file.playbooks)
    await rows(
      `insert into hdr_l1_playbooks (module_id, ticket_type, body, owner_id, created_by, modified_by) values ((select module_id from hdr_product_modules where code = $1), $2, $3, $4::uuid, $4::text, $4::text)`,
      [row.module, row.type, row.body, adminId],
    );
  for (const row of file.tags) await rows(`insert into hdr_tags (name, color, created_by, modified_by) values ($1, $2, $3, $3)`, [row.name, row.color, adminId]);
}
async function seed(path: string) {
  const lines: string[] = [];
  const errors: string[] = [];
  const code = await runCli(['seed:pilot', '--file', path, '--admin', ADMIN_EMAIL], { env: process.env, out: (line) => void lines.push(line), err: (line) => void errors.push(line), readSecret: async () => '' });
  return { code, lines, errors };
}

/** Колонки таблицы на момент снимка: после миграций сверяются только они. */
const columnsOf = async (table: string) => (await rows<{ c: string }>(`select column_name::text as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [table])).map((r) => r.c);
/** Строки таблицы по заданным колонкам, в устойчивом порядке. */
const dump = async (table: string, columns: string[]) =>
  (await rows<{ j: Record<string, unknown> }>(`select to_jsonb(t) as j from (select ${columns.map((c) => `"${c}"`).join(', ')} from ${table}) t order by to_jsonb(t)::text`)).map((r) => r.j);

// Таблицы с данными пилота, которые миграции K1 и K2 не должны менять в прежних колонках. hdk_spaces и
// hdk_space_members здесь нет намеренно: 0161 и 0163 переводят правило согласования и уровни ролей (проверено ниже).
const KEPT = [
  'hdk_articles',
  'hdk_article_versions',
  'hdk_article_translations',
  'hdk_published',
  'hdk_article_files',
  'hdr_product_modules',
  'hdr_reply_templates',
  'hdr_l1_playbooks',
  'hdr_tags',
  'hdr_sla_policies',
  'hdr_business_calendars',
  'hdu_invitations',
  'hdu_staff',
  'hdu_organizations',
  'hdu_memberships',
] as const;

// Свой предел: под нагрузкой полного прогона 23 с при пределе набора 30 с (план AU2, И3-4).
test('migrations after 0147 keep pilot data of stage 1; new code reads, edits and publishes old articles', async () => {
  await dropMigratedObjects();
  await upTo('0148');
  // Если тест упадёт до миграций, база воркера останется на 0147 и сломает подготовку следующих тестов: доводим её.
  onTestFinished(async () => void (await migrate()));
  expect((await rows<{ last: string }>(`select max(name) as last from migrations.applied`))[0]!.last).toBe('0147_kb_review_fixes.sql');

  // Начальные данные пилота: администратор и справочники. Клиенты пилота: две организации с пользователями.
  const [admin] = await rows<{ id: string }>(`insert into auth."user" (name, email, "emailVerified") values ('Администратор', $1, true) returning id`, [ADMIN_EMAIL]);
  await pools.root.query(`insert into hdu_staff (user_id, role) values ($1, 'admin')`, [admin!.id]);
  await stageOneData(admin!.id);
  const orgs = await seedTwoOrgs();
  const author = await staffWithRole('agent_l1');
  const publisher = await staffWithRole('agent_l2');
  const [module] = await rows<{ module_id: string }>(`select module_id from hdr_product_modules where code = 'warehouse'`);

  // Решения этапа 1, как их писал код этапа 1 (колонки базы 0147).
  type Kind = { audience: 'clients' | 'internal'; status?: 'archived'; published: boolean; draft: boolean };
  const article = async (title: string, kind: Kind) => {
    const [a] = await rows<{ article_id: string; number: number; space_id: string }>(
      `insert into hdk_articles (audience, original_locale, module_id, owner_id, created_by, modified_by) values ($1, 'ru', $2, $3::uuid, $3::text, $3::text) returning article_id, number, space_id`,
      [kind.audience, module!.module_id, author.userId],
    );
    const version = async (number: number, state: 'published' | 'draft', text: string) =>
      (
        await rows<{ version_id: string }>(
          `insert into hdk_article_versions (article_id, locale, number, title, doc, state, created_by, modified_by) values ($1, 'ru', $2, $3, $4, $5, $6, $6) returning version_id`,
          [a!.article_id, number, text, READY, state, author.userId],
        )
      )[0]!.version_id;
    const slug = `reshenie-${a!.number}`;
    const published = kind.published ? await version(1, 'published', title) : null;
    const draft = kind.draft ? await version(kind.published ? 2 : 1, 'draft', `${title}: правка`) : null;
    await pools.root.query(`insert into hdk_article_translations (article_id, locale, published_version_id, draft_version_id, slug, status) values ($1, 'ru', $2, $3, $4, 'reviewed')`, [a!.article_id, published, draft, slug]);
    if (published && kind.status !== 'archived')
      await pools.root.query(
        `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, module_ids, created_by, modified_by)
         values ($1, $2, 'ru', $3, $4, $5, $6, 'Остаток не списывается при проведении\nОткройте раздел Склад\nПроведите документ', $7, 'ru', $8, $9, $9)`,
        [a!.article_id, a!.number, published, kind.audience, title, READY, slug, [module!.module_id], publisher.userId],
      );
    if (kind.status === 'archived') await pools.root.query(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [a!.article_id]);
    return { articleId: a!.article_id, number: Number(a!.number), published, draft };
  };
  const plain = await article('Остаток не списывается', { audience: 'clients', published: true, draft: false });
  const edited = await article('Накладная не печатается', { audience: 'clients', published: true, draft: true });
  const internal = await article('Сверка для первой линии', { audience: 'internal', published: true, draft: false });
  const draftOnly = await article('Черновик о возвратах', { audience: 'clients', published: false, draft: true });
  const archived = await article('Старый отчёт', { audience: 'clients', status: 'archived', published: true, draft: false });

  // Снимок прежних колонок, затем миграции K1, K2 и всё, что добавлено после них.
  const columns = new Map<string, string[]>();
  const before = new Map<string, unknown[]>();
  for (const table of KEPT) {
    columns.set(table, await columnsOf(table));
    before.set(table, await dump(table, columns.get(table)!));
  }
  expect(before.get('hdk_published')).toHaveLength(3);
  // Справочники не пустые: иначе сверка после миграций ничего не проверяла бы.
  for (const [table, count] of [['hdr_product_modules', 2], ['hdr_reply_templates', 3], ['hdr_l1_playbooks', 1], ['hdr_tags', 1]] as const) expect(before.get(table)!.length, table).toBeGreaterThanOrEqual(count);
  const applied = await migrate();
  expect(applied.applied).toBeGreaterThanOrEqual(18);
  for (const table of KEPT) expect(await dump(table, columns.get(table)!), table).toEqual(before.get(table));

  // Новые колонки. Версии: состояние прежнее, даты публикации нет, срочных нет, "Коротко" пустое.
  expect(await rows(`select state, count(*)::int as n from hdk_article_versions where scheduled_at is null and not is_urgent and summary = '' group by 1 order by 1`)).toEqual([
    { state: 'draft', n: 2 },
    { state: 'published', n: 4 },
  ]);
  // Срок актуальности получили действующие статьи с копией; черновик и архивная без срока; пометок нет.
  const until = await rows<{ number: string; set: boolean; reason: string | null }>(`select number, verified_until is not null as set, needs_review_reason as reason from hdk_articles order by number`);
  expect(until.map((r) => [Number(r.number), r.set, r.reason])).toEqual([
    [plain.number, true, null],
    [edited.number, true, null],
    [internal.number, true, null],
    [draftOnly.number, false, null],
    [archived.number, false, null],
  ]);
  const [span] = await rows<{ min: number; max: number }>(
    `select min(verified_until - (now() at time zone 'Asia/Tashkent')::date)::int as min, max(verified_until - (now() at time zone 'Asia/Tashkent')::date)::int as max from hdk_articles where verified_until is not null`,
  );
  expect(span!.min).toBeGreaterThanOrEqual(150);
  expect(span!.max).toBeLessThanOrEqual(210);
  // Согласований у статей этапа 1 нет; правило Справки стало двухшаговым с последним шагом Customer Care.
  expect(await rows(`select count(*)::int as n from hdk_reviews`)).toEqual([{ n: 0 }]);
  expect((await rows<{ p: unknown }>(`select approval_policy as p from hdk_spaces where code = 'help'`))[0]!.p).toMatchObject({ steps: 2, final_roles: ['care'], self_publish: false });

  // Ежедневная задача актуальности после обновления никого не помечает: сроки впереди.
  expect(await freshnessSweep({ type: 'system', job: 'kb.freshness' })).toMatchObject({ marked: 0, escalated: 0 });

  // Новый код читает статью этапа 1 для клиента: текст прежний.
  const client = await clientCtx(orgs.aUser);
  const page = await clientSolutionPage(client, { ref: String(plain.number), locale: 'ru' });
  expect(page).toMatchObject({ kind: 'solution', solution: { title: 'Остаток не списывается' }, notTranslated: false });
  // Внутренняя статья и черновик клиенту не видны, архивная показывает "больше не действует", как до обновления.
  expect(await clientSolutionPage(client, { ref: String(internal.number), locale: 'ru' })).toBeNull();
  expect(await clientSolutionPage(client, { ref: String(draftOnly.number), locale: 'ru' })).toBeNull();
  expect(await clientSolutionPage(client, { ref: String(archived.number), locale: 'ru' })).toEqual({ kind: 'archived', number: archived.number });

  // Новый код правит статью этапа 1 поверх опубликованной версии и публикует вторую версию.
  const d = { articleId: plain.articleId, number: plain.number, versionId: plain.published! };
  const v2 = await editPublished(publisher, d, 'Остаток не списывается: шаги');
  await writeSummary(staffCtx(publisher), plain.number);
  expect(await publish(publisher, d, v2)).toMatchObject({ status: 'published' });
  expect((await rows<{ title: string }>(`select title from hdk_published where article_id = $1`, [plain.articleId]))[0]!.title).toBe('Остаток не списывается: шаги');
  expect(await clientSolutionPage(client, { ref: String(plain.number), locale: 'ru' })).toMatchObject({ kind: 'solution', solution: { title: 'Остаток не списывается: шаги' } });

  // hub seed:pilot новым кодом поверх данных этапа 1: дописывает черновик, второй запуск ничего не меняет.
  const full = await seed(SEED_FILE);
  expect(full.errors).toEqual([]);
  expect(full.code).toBe(0);
  const again = await seed(SEED_FILE);
  expect(again.code).toBe(0);
  expect(again.lines.join('\n')).toContain('Изменений нет');
}, 120_000);

test('migrate on the upgraded database is a no-op', async () => {
  // База после полного набора миграций (её оставил прошлый тест или общая подготовка): повтор ничего не применяет.
  expect((await migrate()).applied).toBe(0);
});
