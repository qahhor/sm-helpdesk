import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { homeTx, type ReaderArticle, type ReaderHome, type ReaderSection } from '../core/reader';
import { type ReaderZone, resolveArticle, resolveSection } from '../core/reader-pages';
import { HdkError } from '../error';
import { CLIENT_AUDIENCES } from '../pref';
import { helpArticlePath, helpSectionPath } from '../urls';
import type { ReaderMoved } from './public';

// Модуль hdk, слой api: справка в кабинете клиента (веха K3, задачи А1 и А2; KB-42, KB-64). То же ядро чтения, что у
// открытой зоны (core/reader.ts, core/reader-pages.ts): зону задаёт актор клиента из сессии, политики hdk_published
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

/** Раздел по адресу /help/s/{ref}. Не адрес раздела и раздел, не видимый клиенту: null; другой slug: moved. */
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
