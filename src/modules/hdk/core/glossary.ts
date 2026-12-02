import 'server-only';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { GlossaryTerm } from '../glossary-match';
import { type GlossaryTerms, type GlossaryVariants, kbGlossaryTerms } from '../schema';

// Модуль hdk, слой core: глоссарий статей внутри withActor (веха K5, поток Б, задача 5; KB-40; решение 0241). Что
// актору видно и что он может менять, решают политики миграции 0226: читает сотрудник с уровнем 1 хотя бы в одном
// пространстве и система, пишет управляющий (уровень 5) и система. Слой api проверяет уровень ещё раз до записи, чтобы
// ответить "нет прав", а не "не найдено".
//
// Чтение для других потоков вехи: glossaryTermsTx (все термины, все языки) и glossaryPairTx (термины пары языков без
// пояснения: вход перевода, поток А, и замечания "термин" проверки качества, поток В). Обе функции работают под любым
// актором; сотрудник без уровня и не сотрудник получают пустой список (политики).

/** Значение строки для записи: термин, варианты и пояснение (после проверки слоем api). */
export type GlossaryValue = { terms: GlossaryTerms; allowed: GlossaryVariants; forbidden: GlossaryVariants; note: string | null };

type Row = { term_id: string; terms: GlossaryTerms; allowed: GlossaryVariants; forbidden: GlossaryVariants; note: string | null };

const toTerm = (row: Row): GlossaryTerm => ({ termId: row.term_id, terms: row.terms, allowed: row.allowed, forbidden: row.forbidden, note: row.note });

/** Видимые актору термины по русскому термину без учёта регистра, со всеми языками и пояснением. */
export async function glossaryTermsTx(tx: Tx, ids?: readonly string[]): Promise<GlossaryTerm[]> {
  if (ids && ids.length === 0) return [];
  const filter = ids ? sql`where term_id in (${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})` : sql``;
  const result = await tx.execute<Row>(sql`
    select term_id, terms, allowed, forbidden, note from hdk_glossary_terms ${filter}
     order by lower(terms ->> 'ru'), term_id`);
  return result.rows.map(toTerm);
}

/** Только языки locales у термина и вариантов; пустых языков в итоге нет. */
function narrow(term: GlossaryTerm, locales: readonly Locale[], keepNote: boolean): GlossaryTerm {
  const pick = <T,>(source: Partial<Record<Locale, T>>): Partial<Record<Locale, T>> =>
    Object.fromEntries(locales.flatMap((locale) => (source[locale] !== undefined ? [[locale, source[locale]]] : []))) as Partial<Record<Locale, T>>;
  return { termId: term.termId, terms: pick(term.terms), allowed: pick(term.allowed), forbidden: pick(term.forbidden), note: keepNote ? term.note : null };
}

/**
 * Термины пары языков для перевода с from на to (поток А) и для проверки текста на одном языке (from = to, поток В):
 * термин есть на обоих языках; в итоге только эти языки у термина, допустимых и запрещённых вариантов, пояснение пусто
 * (в модель пояснения не уходят, решение 6 плана K5). Порядок: по русскому термину.
 */
export async function glossaryPairTx(tx: Tx, from: Locale, to: Locale): Promise<GlossaryTerm[]> {
  const locales = from === to ? [from] : [from, to];
  return (await glossaryTermsTx(tx)).filter((term) => locales.every((locale) => (term.terms[locale] ?? '') !== '')).map((term) => narrow(term, locales, false));
}

/** Термины, у которых есть запрещённые варианты языка locale: подсветка в редакторе, только этот язык, с пояснением. */
export async function glossaryForLocaleTx(tx: Tx, locale: Locale): Promise<GlossaryTerm[]> {
  return (await glossaryTermsTx(tx)).filter((term) => (term.forbidden[locale]?.length ?? 0) > 0).map((term) => narrow(term, [locale], true));
}

/** Занят ли русский термин другим термином (без учёта регистра, как индекс hdk_glossary_terms_u1). */
export async function glossaryTermTakenTx(tx: Tx, ru: string, exceptTermId?: string): Promise<boolean> {
  const rows = await tx.execute<{ term_id: string }>(sql`select term_id from hdk_glossary_terms where lower(terms ->> 'ru') = lower(${ru}) limit 1`);
  const found = rows.rows[0]?.term_id;
  return found !== undefined && found !== exceptTermId;
}

export async function insertGlossaryTermTx(tx: Tx, value: GlossaryValue): Promise<string> {
  const [row] = await tx.insert(kbGlossaryTerms).values(value).returning({ termId: kbGlossaryTerms.termId });
  return row!.termId;
}

export async function updateGlossaryTermTx(tx: Tx, termId: string, value: GlossaryValue): Promise<boolean> {
  const rows = await tx.update(kbGlossaryTerms).set(value).where(eq(kbGlossaryTerms.termId, termId)).returning({ termId: kbGlossaryTerms.termId });
  return rows.length > 0;
}

export async function deleteGlossaryTermTx(tx: Tx, termId: string): Promise<boolean> {
  const rows = await tx.delete(kbGlossaryTerms).where(eq(kbGlossaryTerms.termId, termId)).returning({ termId: kbGlossaryTerms.termId });
  return rows.length > 0;
}
