import { expect } from '@playwright/test';
import pg from 'pg';

// Статьи и разделы для браузерных тестов чтения (веха K3, поток Б): строки базы под суперпользователем. Публичную копию
// приложение создаёт только из версии, согласованной по правилу Справки (решение 0212), а это три сотрудника и шесть
// экранов на каждую статью. Здесь копия кладётся напрямую с выключенными триггерами (session_replication_role в одной
// транзакции, как в tests/e2e/dates.spec.ts); поля копии заполняются так же, как их пишет публикация: slug из
// app.kb_slug, пространство и раздел статьи. Проверяются страницы чтения, а не публикация.

let pool: pg.Pool | undefined;

function getPool(): pg.Pool {
  if (pool) return pool;
  const url = new URL(process.env.DATABASE_URL_SUPERUSER ?? '');
  url.pathname = `/${process.env.HUB_DB_NAME ?? 'hub'}`;
  pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  return pool;
}

async function inTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** Пространства по умолчанию и открытые пространства отдельных справок (EXT1-4d), созданные kbHelpSite. */
export type KbSpace = 'help' | 'clients' | 'internal' | (string & {});
export type KbSection = { sectionId: string; number: number; slug: string; ref: string };
export type KbArticle = { articleId: string; number: number; slug: string; ref: string; title: string };

/** Строки индекса пишет обычный обработчик kb.index. */
export async function indexed(article: KbArticle): Promise<void> {
  const db = getPool();
  await db.query(`insert into pgboss.job (name, data, policy, singleton_key) values ('kb.index', $1::jsonb, 'stately', $2) on conflict do nothing`, [
    JSON.stringify({ articleId: article.articleId }), article.articleId,
  ]);
  await expect.poll(async () => (await db.query<{ n: number }>(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [article.articleId])).rows[0]!.n, { timeout: 30_000 }).toBeGreaterThan(0);
}

/** Раздел пространства с названием на русском (и на других языках, если заданы). */
export async function kbSection(space: KbSpace, names: { ru: string; uz?: string; en?: string }): Promise<KbSection> {
  return inTx(async (db) => {
    const { rows } = await db.query<{ section_id: string; number: string }>(
      `insert into hdk_sections (space_id) select space_id from hdk_spaces where code = $1 returning section_id, number`,
      [space],
    );
    const section = rows[0]!;
    let slug = '';
    for (const [locale, name] of Object.entries(names)) {
      if (!name) continue;
      const { rows: t } = await db.query<{ slug: string }>(
        `insert into hdk_section_translations (section_id, locale, name, slug) values ($1, $2, $3, app.kb_slug($3)) returning slug`,
        [section.section_id, locale, name],
      );
      if (locale === 'ru') slug = t[0]!.slug;
    }
    return { sectionId: section.section_id, number: Number(section.number), slug, ref: `${section.number}-${slug}` };
  });
}

/**
 * Уборка разделов теста (план IMP1, решение 7): статьи теста остаются без раздела, разделы удаляются. Строки тестов
 * меняются так же, как их кладёт kbSection, с выключенными триггерами, поэтому ссылки статей и копий снимаются явно.
 * Разделы, которые тест не убрал (упал до уборки или не убирает), снимает tests/e2e/global-setup.ts в начале прогона.
 */
export async function dropKbSections(sections: KbSection[]): Promise<void> {
  const ids = sections.map((section) => section.sectionId);
  if (ids.length === 0) return;
  await inTx(async (db) => {
    await db.query(`update hdk_articles set section_id = null where section_id = any($1::uuid[])`, [ids]);
    await db.query(`update hdk_published set section_key = '00000000-0000-0000-0000-000000000000' where section_key = any($1::uuid[])`, [ids]);
    await db.query(`delete from hdk_section_translations where section_id = any($1::uuid[])`, [ids]);
    await db.query(`delete from hdk_sections where section_id = any($1::uuid[])`, [ids]);
  });
}

type Block = Record<string, unknown>;
let serial = 0;
const id = () => `kbr${Date.now().toString(36).slice(-5)}${String(++serial).padStart(4, '0')}`;
export const paragraph = (text: string): Block => ({ type: 'paragraph', attrs: { id: id() }, content: [{ type: 'text', text }] });
/** Шаг инструкции с одним абзацем: решению и инструкции он обязателен для публикации (ARTICLE_TYPE_RULES). */
export const step = (text: string): Block => ({ type: 'step', attrs: { id: id() }, content: [paragraph(text)] } as Block);
/** Таблица: строки из ячеек с текстом, первая строка заголовков. */
export const table = (rows: string[][]): Block => ({
  type: 'table',
  attrs: { id: id() },
  content: rows.map((cells, r) => ({
    type: 'tableRow',
    content: cells.map((text) => ({ type: r === 0 ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [paragraph(text)] })),
  })),
});

export type KbArticleOptions = {
  title: string;
  section: KbSection;
  space?: KbSpace;
  /** Аудитория статьи и копии: public только в Справке. */
  audience?: 'public' | 'clients' | 'internal';
  type?: 'solution' | 'instruction' | 'faq' | 'release_note' | 'ai_fragment' | 'regulation';
  summary?: string;
  blocks?: Block[];
  /** Языки опубликованных копий с заголовками; по умолчанию одна русская копия. */
  copies?: Partial<Record<'ru' | 'uz' | 'en', string>>;
  /** Статья в архиве: опубликованная версия была, копии нет. */
  archived?: { replacedBy?: KbArticle };
  /** Версия Smartup копии ("Версия Smartup 5.12"), по умолчанию нет (поток Г, печать). */
  productVersion?: string;
  /** Языки копий с машинным переводом без вычитки (веха K5, KB-63): версия, язык и копия помечены машинными. */
  machine?: ('uz' | 'en')[];
};

/** Статья с опубликованными копиями (или архивная, без копий). */
export async function kbArticle(options: KbArticleOptions): Promise<KbArticle> {
  const space = options.space ?? 'help';
  const audience = options.audience ?? (space === 'internal' ? 'internal' : space === 'clients' ? 'clients' : 'public');
  const type = options.type ?? 'solution';
  const copies = options.copies ?? { ru: options.title };
  const doc = JSON.stringify({ version: 1, blocks: options.blocks ?? [paragraph(`Текст статьи ${options.title}`)] });
  const summary = options.summary ?? `Коротко: ${options.title}`;
  return inTx(async (db) => {
    const original = Object.keys(copies)[0]!;
    const { rows } = await db.query<{ article_id: string; number: string }>(
      `insert into hdk_articles (audience, type, original_locale, space_id, section_id, status, archived_on, replaced_by_id)
       select $1, $2, $3, space_id, $4, $5, $6, $7 from hdk_spaces where code = $8 returning article_id, number`,
      [
        audience,
        type,
        original,
        options.section.sectionId,
        options.archived ? 'archived' : 'active',
        options.archived ? new Date() : null,
        options.archived?.replacedBy?.articleId ?? null,
        space,
      ],
    );
    const a = rows[0]!;
    let slug = '';
    for (const [locale, title] of Object.entries(copies)) {
      const machine = (options.machine as string[] | undefined)?.includes(locale) === true;
      const { rows: v } = await db.query<{ version_id: string; slug: string }>(
        `insert into hdk_article_versions (article_id, locale, number, title, doc, state, summary, is_machine)
         values ($1, $2, 1, $3, $4, $5, $6, $7) returning version_id, app.kb_slug(title) as slug`,
        [a.article_id, locale, title, doc, options.archived ? 'superseded' : 'published', summary, machine],
      );
      const version = v[0]!;
      if (locale === 'ru' || !slug) slug = version.slug;
      await db.query(`insert into hdk_article_translations (article_id, locale, published_version_id, slug, status) values ($1, $2, $3, $4, $5)`, [
        a.article_id,
        locale,
        options.archived ? null : version.version_id,
        version.slug,
        machine ? 'machine' : 'reviewed',
      ]);
      if (options.archived) continue;
      await db.query(
        `insert into hdk_published (article_id, article_number, locale, version_id, type, audience, title, doc, body_text, slug, original_locale, space_id, section_key, summary, product_version, is_machine)
         select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, space_id, $12, $13, $15, $16 from hdk_spaces where code = $14`,
        [a.article_id, a.number, locale, version.version_id, type, audience, title, doc, `${title} ${summary}`, version.slug, original, options.section.sectionId, summary, space, options.productVersion ?? null, machine],
      );
    }
    return { articleId: a.article_id, number: Number(a.number), slug, ref: `${a.number}-${slug}`, title: options.title };
  });
}

/**
 * Открытое пространство с отдельной справкой (EXT1-4d, решение 0347): уровни ролей как у Справки, адрес справки равен
 * адресу пространства через дефис. Строки под суперпользователем, как статьи выше: проверяются страницы, а не экран.
 */
export async function kbHelpSite(name: string, accent = 'teal'): Promise<{ space: string; code: string; name: string }> {
  const mark = runMark();
  const space = `e2e_site_${mark}`;
  const code = `site-${mark}`;
  await inTx(async (db) => {
    const { rows } = await db.query<{ space_id: string }>(
      `insert into hdk_spaces (code, max_audience, approval_policy, position) values ($1, 'public', '{"steps": 1, "self_publish": true}', 90) returning space_id`,
      [space],
    );
    const spaceId = rows[0]!.space_id;
    await db.query(`insert into hdk_space_translations (space_id, locale, name) values ($1, 'ru', $2), ($1, 'en', $2), ($1, 'uz', $2)`, [spaceId, name]);
    // Уровни ролей как у "Справки", кроме линий: иначе пространства копятся в выборе первой линии в других тестах (kb-spaces).
    await db.query(
      `insert into hdk_space_members (space_id, role, level) select $1, role, level from hdk_space_members
        where user_id is null and role not in ('agent_l1', 'agent_l2') and space_id = (select space_id from hdk_spaces where code = 'help')`,
      [spaceId],
    );
    await db.query(`insert into hdk_help_sites (space_id, code, accent) values ($1, $2, $3)`, [spaceId, code, accent]);
  });
  return { space, code, name };
}

/** Комментарий клиента организации ACME Trade к статье в нужном состоянии (опубликованный ставится без модератора). */
export async function kbComment(article: KbArticle, body: string, status: 'pending' | 'published' = 'published'): Promise<string> {
  return inTx(async (db) => {
    const { rows } = await db.query<{ comment_id: string }>(
      `insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body, status, moderated_on)
       select m.org_id, $1, m.user_id, $2, 'ru', 'Алишер Каримов', $3, $4, case when $4 = 'pending' then null else now() end
         from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' limit 1
       returning comment_id`,
      [article.articleId, article.number, body, status],
    );
    return rows[0]!.comment_id;
  });
}

/** Метка прогона: у каждого теста свои заголовки, база браузерных тестов общая (global-setup снимает только разделы прошлых прогонов). */
export const runMark = () => Math.random().toString(36).slice(2, 8);
