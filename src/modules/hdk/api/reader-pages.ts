import 'server-only';
import { type Actor, type SystemActor, withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import type { KbAudience } from '../pref';
import { parseSolutionRef } from '../slug';
import { parseSectionRef } from '../urls';
import { articleByNumberTx, type ReaderArticle, readerAddressByIdTx, readerLocales, type ReaderSection, sectionByNumberTx } from '../core/reader';
import { archivedArticleTx } from '../core/redirects';

// Модуль hdk, слой api: адрес страницы справки в действующую страницу (веха K3, задача А2; KB-42; решения 2-4 плана
// K3, решение 0230). Одно правило для открытой зоны и кабинета: статья и раздел ищутся по номеру актором читателя,
// slug сверяется; не совпал: перенаправление на действующий адрес. Зоны различаются только актором, построителем
// адресов и тем, архив какой аудитории зона признаёт. Актора сюда передаёт вызывающий: посетителя строит только
// api/public.ts, клиента даёт сессия. Файл перенесён из core в api (HDK1 К9): здесь открываются транзакции.
//
// Признак архивной статьи и её замену читает система (клиент и посетитель не читают hdk_articles), а саму замену
// читает актор читателя: замена ему не видна, значит её нет.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.reader', wide: 'portal' };

/** Зона чтения: кто читает и как строятся её адреса. */
export type ReaderZone = {
  reader: Actor;
  articlePath(locale: Locale, number: number, slug: string): string;
  sectionPath(locale: Locale, number: number, slug: string): string;
  /** Архивную статью каких аудиторий зона признаёт существовавшей. Остальные номера для неё не существуют. */
  archivedAudiences: readonly KbAudience[];
};

export type Moved = { kind: 'moved'; to: string };
/** Статья этой зоны снята в архив. replacement: замена, если она видна читателю. */
export type Archived = { kind: 'archived'; number: number; replacement: { number: number; slug: string; title: string } | null };

/** Раздел по части адреса после /s/. Не адрес раздела и раздел, не видимый читателю: null. */
export async function resolveSection(zone: ReaderZone, ref: string, locale: Locale): Promise<ReaderSection | Moved | null> {
  const parsed = parseSectionRef(ref);
  if (!parsed) return null;
  const section = await withActor(zone.reader, (tx) => sectionByNumberTx(tx, parsed.number, locale));
  if (!section) return null;
  return parsed.slug === section.slug ? section : { kind: 'moved', to: zone.sectionPath(locale, section.number, section.slug) };
}

/**
 * Статья по части адреса после /a/ на языке страницы или по цепочке языков. Копии, видимой читателю, нет: архивная
 * статья аудитории зоны отвечает archived, всё остальное (неверный номер, черновик, закрытая аудитория) неотличимо: null.
 */
export async function resolveArticle(zone: ReaderZone, ref: string, locale: Locale): Promise<ReaderArticle | Moved | Archived | null> {
  const parsed = parseSolutionRef(ref);
  if (!parsed) return null;
  const article = await withActor(zone.reader, (tx) => articleByNumberTx(tx, parsed.number, readerLocales(locale)));
  if (article) return parsed.slug === article.slug ? article : { kind: 'moved', to: zone.articlePath(locale, article.number, article.slug) };
  const archived = await withActor(SYSTEM, (tx) => archivedArticleTx(tx, parsed.number, zone.archivedAudiences));
  if (!archived) return null;
  const replacedById = archived.replacedById;
  const replacement = replacedById ? await withActor(zone.reader, (tx) => readerAddressByIdTx(tx, replacedById, locale)) : null;
  return { kind: 'archived', number: parsed.number, replacement };
}
