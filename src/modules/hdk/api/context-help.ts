import 'server-only';
import { asc, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { moduleCatalog } from '@/modules/hdr/api';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { articleByNumberTx } from '../core/editor';
import { requireLevel } from '../core/levels';
import { readerLocales } from '../core/reader';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, READER_TYPES } from '../pref';
import { kbContextLinks, kbPublished } from '../schema';
import { searchKb } from './kb-search';
import { CONTEXT_LINKS_MAX, CONTEXT_POSITION_MAX } from './constants';

export type ContextLink = { moduleCode: string; screenCode: string | null; position: number };
export type ContextHelpItem = { number: number; slug: string; title: string; summary: string; locale: Locale; group: 'screen' | 'module' | 'popular' };

const code = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);
const number = z.int().positive().max(ARTICLE_NUMBER_MAX);
const locale = z.enum(LOCALES);
const links = z.array(z.strictObject({ moduleCode: code, screenCode: code.nullable(), position: z.int().min(0).max(CONTEXT_POSITION_MAX) })).max(CONTEXT_LINKS_MAX);
const writeInput = z.strictObject({ number, links, expectedLinks: links });
const editorInput = z.strictObject({ number, locale });
const helpInput = z.strictObject({ locale, module: code.optional(), form: code.optional() });

function articleLinksTx(tx: Tx, articleId: string) {
  return tx.select({ moduleCode: kbContextLinks.moduleCode, screenCode: kbContextLinks.screenCode, position: kbContextLinks.position })
    .from(kbContextLinks).where(eq(kbContextLinks.articleId, articleId))
    .orderBy(asc(kbContextLinks.moduleCode), asc(kbContextLinks.screenCode), asc(kbContextLinks.position));
}

function sameLinks(stored: ContextLink[], submitted: ContextLink[]) {
  return stored.length === submitted.length && stored.every((link) => submitted.some((entry) =>
    link.moduleCode === entry.moduleCode && link.screenCode === entry.screenCode && link.position === entry.position));
}

/** Связи статьи вместе со справочником действующих модулей и экранов на языке редактора. */
export async function getContextLinks(ctx: StaffContext, input: unknown) {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = editorInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  const links = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    return articleLinksTx(tx, article.articleId);
  });
  const catalog = await moduleCatalog(ctx.actor);
  const label = (name: Record<string, string>, code: string) => name[data.locale] ?? name.ru ?? code;
  const modules = catalog.filter((m) => m.state === 'active').map((m) => ({
    code: m.code, name: label(m.name, m.code), screens: m.screens.map((s) => ({ code: s.code, name: label(s.name, s.code) })),
  }));
  return { links, modules };
}

/** Заменяет связи целиком под блокировкой статьи. Неизвестный экран и дубликаты откатывают всю запись. */
export async function setContextLinks(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = writeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  try {
    await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number, { lock: true });
      if (!article) throw new HdkError((await articleByNumberTx(tx, data.number)) ? 'forbidden' : 'not_found');
      await requireLevel(tx, article.spaceId, KB_LEVELS.author);
      if (article.status !== 'active') throw new HdkError('forbidden');
      const [published] = await tx.select({ id: kbPublished.articleId }).from(kbPublished).where(eq(kbPublished.articleId, article.articleId)).limit(1);
      if (!published) throw new HdkError('not_ready');
      const stored = await articleLinksTx(tx, article.articleId);
      if (sameLinks(stored, data.links)) return;
      if (!sameLinks(stored, data.expectedLinks)) throw new HdkError('conflict');
      await tx.delete(kbContextLinks).where(eq(kbContextLinks.articleId, article.articleId));
      if (data.links.length) await tx.insert(kbContextLinks).values(data.links.map((link) => ({ articleId: article.articleId, ...link })));
      // Связи решают, где клиент видит статью в Smartup: изменение пишется в журнал той же транзакцией (план HDK2, К26).
      const place = (link: { moduleCode: string; screenCode: string | null }) => (link.screenCode ? `${link.moduleCode}/${link.screenCode}` : link.moduleCode);
      await writeAudit(tx, { action: 'kb.context_links_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, from: stored.map(place), to: data.links.map(place) } });
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && ['23503', '23505', '23514'].includes(String(error.code))) throw new HdkError('invalid_input');
    throw error;
  }
}

/** KB-39. Коды из подсказок влияют на порядок. Все копии, включая переводы, читает актор клиента. */
export async function clientContextHelp(ctx: Pick<ClientContext, 'actor'>, input: { locale: Locale; module?: string; form?: string }): Promise<ContextHelpItem[]> {
  if (ctx.actor.type !== 'client') throw new HdkError('forbidden');
  const parsed = helpInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { locale, module, form } = parsed.data;
  return withActor(ctx.actor, async (tx) => {
    const result = await tx.execute<ContextHelpItem>(sql`
      with candidates as (
        select article_id, case when screen_code is null then 2 else 1 end as tier, position
          from hdk_context_links
         where module_code = ${module ?? null} and (screen_code is null or screen_code = ${form ?? null})
           and app.kb_context_target_active(module_code, screen_code)
        union all
        select article_id, 3, position from app.kb_context_popular() with ordinality as popular(article_id, position)
      ), ranked as (
        select distinct on (article_id) article_id, tier, position from candidates order by article_id, tier, position
      )
      select p.article_number::float8 as number, p.slug, p.title, p.summary, p.locale,
             case ranked.tier when 1 then 'screen' when 2 then 'module' else 'popular' end as "group"
        from ranked
        join lateral (
          select article_number, slug, title, summary, locale from hdk_published
           where article_id = ranked.article_id and type = any(${sql.param(READER_TYPES)}::text[])
           order by array_position(${sql.param(readerLocales(locale))}::text[], locale) limit 1
        ) p on true
       order by ranked.tier, ranked.position, p.article_number
    `);
    return result.rows;
  });
}

/** Строк поиска на главной виджета (план GAP1, CR-3; решение 0523). */
export const HELP_SEARCH_LIMIT = 8;

/**
 * Поиск по справке с главной виджета (CR-3, решение 0523): тот же поиск клиента, что в кабинете (searchKb под актором
 * клиента, только kb_published его аудитории), без внутренних видов. Строки в виде подборки справки с группой search.
 */
export async function clientHelpSearch(ctx: Pick<ClientContext, 'actor'>, input: { locale: Locale; q: string }): Promise<(Omit<ContextHelpItem, 'group'> & { group: 'search' })[]> {
  if (ctx.actor.type !== 'client') throw new HdkError('forbidden');
  const { articles } = await searchKb(ctx.actor, { text: input.q, locale: input.locale, limit: HELP_SEARCH_LIMIT * 2 });
  return articles
    .filter((a) => (READER_TYPES as readonly string[]).includes(a.type))
    .slice(0, HELP_SEARCH_LIMIT)
    .map((a) => ({ number: a.number, slug: a.slug, title: a.title, summary: a.summary, locale: a.locale, group: 'search' as const }));
}
