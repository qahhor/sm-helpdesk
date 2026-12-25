import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { homeTx, latestClientArticlesTx, type ReaderArticle, type ReaderHome, type ReaderNav, readerNavTx, readerLinkTargetsTx, type ReaderPopularCard, type ReaderSection } from '../core/reader';
import { type ReaderZone, resolveArticle, resolveSection } from './reader-pages';
import { ARTICLE_LINK_MAX, MAX_BLOCKS } from '../doc-rules';
import { HdkError } from '../error';
import { CLIENT_AUDIENCES } from '../pref';
import { helpArticlePath, helpSectionPath } from '../urls';
import type { ReaderMoved } from './public';

// Модуль hdk, слой api: справка в кабинете клиента (веха K3, задачи А1 и А2; KB-42, KB-64). То же ядро чтения, что у
// открытой зоны (core/reader.ts, api/reader-pages.ts): зону задаёт актор клиента из сессии, политики hdk_published
// отдают ему копии public и clients. Адреса кабинета /{locale}/help/... строит urls.ts. Перенаправление на действующий
// адрес страница кабинета делает кодом 307, как на этапе 1.

/** Статья кабинета снята в архив: страница "больше не действует" со ссылкой на замену, если она видна клиенту. */
export type HelpArchived = { kind: 'archived'; number: number; replacement: { title: string; href: string } | null };

const localeInput = z.strictObject({ locale: z.enum(LOCALES) });
const refInput = z.strictObject({ ref: z.string().max(200), locale: z.enum(LOCALES) });

/** Кабинет читает клиент: архивной признаётся статья, бывшая открытой клиентам (public или clients). */
function helpZone(ctx: Pick<ClientContext, 'actor'>): ReaderZone {
  if (ctx.actor.type !== 'client') throw new HdkError('forbidden');
  return { reader: ctx.actor, articlePath: helpArticlePath, sectionPath: helpSectionPath, archivedAudiences: CLIENT_AUDIENCES };
}

/** Главная справки кабинета: пространства, открытые клиенту, и их разделы со счётчиками видимых ему статей. */
export async function clientHelpHome(ctx: Pick<ClientContext, 'actor'>, input: { locale: Locale }): Promise<ReaderHome> {
  const zone = helpZone(ctx);
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(zone.reader, (tx) => homeTx(tx, parsed.data.locale));
}

/** До четырёх последних статей, включая инструкции без раздела. Права читателя действуют на оба запроса. */
export async function clientHelpLatest(ctx: Pick<ClientContext, 'actor'>, input: { locale: Locale }): Promise<ReaderPopularCard[]> {
  const zone = helpZone(ctx);
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(zone.reader, (tx) => latestClientArticlesTx(tx, parsed.data.locale));
}

/** Раздел по адресу /help/s/{ref}. Не адрес раздела и раздел, не видимый клиенту: null; другой slug: moved. */
const navInput = z.strictObject({ space: z.string().max(40), section: z.number().int().positive().nullable(), locale: z.enum(LOCALES) });

/** Дерево справки в кабинете (план HDK3, Е1): разделы и статьи, видимые клиенту. */
export async function clientHelpNav(ctx: Pick<ClientContext, 'actor'>, input: z.input<typeof navInput>): Promise<ReaderNav | null> {
  const zone = helpZone(ctx);
  const parsed = navInput.safeParse(input);
  return parsed.success ? withActor(zone.reader, (tx) => readerNavTx(tx, parsed.data)) : null;
}

export async function clientHelpSection(ctx: Pick<ClientContext, 'actor'>, input: { ref: string; locale: Locale }): Promise<ReaderSection | ReaderMoved | null> {
  const zone = helpZone(ctx);
  const parsed = refInput.safeParse(input);
  if (!parsed.success) return null;
  return resolveSection(zone, parsed.data.ref, parsed.data.locale);
}

/**
 * Статья по адресу /help/a/{ref} на языке страницы или по цепочке языков. Другой slug: moved. Статья, бывшая открытой
 * клиентам и снятая в архив: archived со ссылкой на замену, если замена видна клиенту. Внутренняя статья, черновик и
 * неверный номер неотличимы: null.
 */
export async function clientHelpArticle(ctx: Pick<ClientContext, 'actor'>, input: { ref: string; locale: Locale }): Promise<ReaderArticle | ReaderMoved | HelpArchived | null> {
  const zone = helpZone(ctx);
  const parsed = refInput.safeParse(input);
  if (!parsed.success) return null;
  const { ref, locale } = parsed.data;
  const found = await resolveArticle(zone, ref, locale);
  if (found?.kind !== 'archived') return found;
  const replacement = found.replacement;
  return { kind: 'archived', number: found.number, replacement: replacement ? { title: replacement.title, href: helpArticlePath(locale, replacement.number, replacement.slug) } : null };
}

const linksInput = z.strictObject({ numbers: z.array(z.int().min(1).max(ARTICLE_LINK_MAX)).max(MAX_BLOCKS), locale: z.enum(LOCALES) });

/**
 * Ссылки-блоки на статьи в документе страницы кабинета (веха K3, поток Б; решение 0231): вход { numbers, locale },
 * заголовок и адрес только у статей вида для чтения, копия которых видна клиенту. Невидимой статьи и статьи скрытого
 * вида (фрагмент для AI, решение 0229, пункт 3) в ответе нет: страница показывает "Статья недоступна" без заголовка.
 */
export async function clientHelpArticleLinks(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<Map<number, { title: string; href: string }>> {
  const zone = helpZone(ctx);
  const parsed = linksInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { numbers, locale } = parsed.data;
  const targets = await withActor(zone.reader, (tx) => readerLinkTargetsTx(tx, numbers, locale));
  return new Map([...targets].map(([number, target]) => [number, { title: target.title, href: helpArticlePath(locale, number, target.slug) }]));
}

// Адреса кабинета строит только urls.ts: страницы кабинета берут построитель отсюда (как открытая зона из api/public).
export { absoluteUrl, helpArticlePath, helpPrintPath, helpSectionPath } from '../urls';
