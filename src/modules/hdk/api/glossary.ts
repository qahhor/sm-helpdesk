import 'server-only';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { deleteGlossaryTermTx, glossaryForLocaleTx, glossaryPairTx, glossaryTermsTx, glossaryTermTakenTx, type GlossaryValue, insertGlossaryTermTx, updateGlossaryTermTx } from '../core/glossary';
import { hasLevelAnywhereTx } from '../core/tags';
import { stripInvisible } from '../doc-rules';
import { HdkError } from '../error';
import { parseGlossaryCsv } from '../glossary-csv';
import { type GlossaryPair, glossaryForSegments } from '../translation-glossary';
import type { GlossaryTerm } from '../glossary-match';
import { KB_LEVELS } from '../pref';
import type { GlossaryTerms, GlossaryVariants } from '../schema';
import { GLOSSARY_NOTE_MAX, GLOSSARY_QUERY_MAX, GLOSSARY_TERM_MAX, GLOSSARY_VARIANTS_MAX, glossaryKey } from './glossary-rules';

// Модуль hdk, слой api: глоссарий статей (веха K5, поток Б, задачи 5-7; KB-40, UX-W-15; решения 8-10 плана K5,
// решение 0241). Экран глоссария: читает сотрудник с уровнем 1 хотя бы в одном пространстве, пишет управляющий
// (уровень 5 хотя бы в одном пространстве). Права проверяет и код (ответ "нет прав"), и база (политики миграции 0226).
// Каждая правка пишет журнал аудита той же транзакцией. Перенос glossary.csv (задача 7, вопрос 6 плана) идёт от
// системы командой hub kb:glossary-import: повтор безвреден, правки управляющего не затираются, журнал одной записью.

export type { GlossaryTerm } from '../glossary-match';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/** Повтор русского термина: конфликт; нарушение ограничения: неверный ввод; отказ политики: нет прав. */
function mapDbError(error: unknown): never {
  if (error instanceof HdkError) throw error;
  const pg = pgCode(error);
  if (pg === '23505') throw new HdkError('conflict');
  if (pg === '23514' || pg === '22P02') throw new HdkError('invalid_input');
  if (pg === '42501') throw new HdkError('forbidden');
  throw error;
}

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

// Сырой ввод формы: длины с запасом, настоящие пределы проверяет normalize после очистки пробелов и невидимых знаков.
const rawText = z.string().max(GLOSSARY_TERM_MAX * 4);
const rawList = z.array(rawText).max(GLOSSARY_VARIANTS_MAX * 4);
const rawVariants = z.strictObject({ ru: rawList.optional(), uz: rawList.optional(), en: rawList.optional() } satisfies Record<Locale, unknown>);
const saveInput = z.strictObject({
  termId: z.uuid().optional(),
  terms: z.strictObject({ ru: rawText, uz: rawText.optional(), en: rawText.optional() } satisfies Record<Locale, unknown>),
  allowed: rawVariants.optional(),
  forbidden: rawVariants.optional(),
  note: z
    .string()
    .max(GLOSSARY_NOTE_MAX * 4)
    .nullable()
    .optional(),
});
const termInput = z.strictObject({ termId: z.uuid() });
const listInput = z.strictObject({ q: z.string().max(GLOSSARY_QUERY_MAX).optional() }).optional();
const editorInput = z.strictObject({ locale: z.enum(LOCALES) });

type RawTerm = { terms: Partial<Record<Locale, string>>; allowed?: Partial<Record<Locale, string[]>>; forbidden?: Partial<Record<Locale, string[]>>; note?: string | null };

/** Пробелы одним пробелом, без невидимых знаков и пробелов по краям. */
const clean = (text: string) => stripInvisible(text).replace(/\s+/gu, ' ').trim();

/**
 * Значение термина для записи или null (неверный ввод): русский термин обязателен, термин и вариант до 80 знаков, до 10
 * вариантов на язык без повторов, вариант не равен термину своего языка и не бывает одновременно допустимым и
 * запрещённым, пояснение до 500 знаков. Пустые языки, пустые варианты и пустое пояснение не хранятся.
 */
function normalize(raw: RawTerm): GlossaryValue | null {
  const terms: Partial<Record<Locale, string>> = {};
  for (const locale of LOCALES) {
    const value = clean(raw.terms[locale] ?? '');
    if (value.length > GLOSSARY_TERM_MAX) return null;
    if (value !== '') terms[locale] = value;
  }
  if (!terms.ru) return null;
  const variants = (source: Partial<Record<Locale, string[]>> | undefined): GlossaryVariants | null => {
    const out: GlossaryVariants = {};
    for (const locale of LOCALES) {
      const list = (source?.[locale] ?? []).map(clean).filter((value) => value !== '');
      if (list.length === 0) continue;
      const keys = list.map(glossaryKey);
      if (list.length > GLOSSARY_VARIANTS_MAX || list.some((value) => value.length > GLOSSARY_TERM_MAX) || new Set(keys).size !== keys.length) return null;
      if (terms[locale] && keys.includes(glossaryKey(terms[locale]))) return null;
      out[locale] = list;
    }
    return out;
  };
  const allowed = variants(raw.allowed);
  const forbidden = variants(raw.forbidden);
  if (!allowed || !forbidden) return null;
  for (const locale of LOCALES) {
    const taken = new Set((allowed[locale] ?? []).map(glossaryKey));
    if ((forbidden[locale] ?? []).some((value) => taken.has(glossaryKey(value)))) return null;
  }
  const note = clean(raw.note ?? '');
  if (note.length > GLOSSARY_NOTE_MAX) return null;
  return { terms: terms as GlossaryTerms, allowed, forbidden, note: note === '' ? null : note };
}

/** Термин без идентификатора: прежнее значение в журнале аудита. */
const valueOf = (term: GlossaryTerm): GlossaryValue => ({ terms: term.terms as GlossaryTerms, allowed: term.allowed, forbidden: term.forbidden, note: term.note });

/** Найден ли текст q (без учёта регистра) в термине, варианте или пояснении любого языка. */
function matches(term: GlossaryTerm, q: string): boolean {
  const needle = glossaryKey(q);
  if (needle === '') return true;
  const texts = [...Object.values(term.terms), ...Object.values(term.allowed).flat(), ...Object.values(term.forbidden).flat(), term.note ?? ''];
  return texts.some((text) => text !== undefined && glossaryKey(text).includes(needle));
}

/** Глоссарий для экрана: все термины по русскому термину, поиск по любому языку. Сотрудник без уровня: нет прав. */
export async function listGlossary(ctx: StaffContext, input?: unknown): Promise<GlossaryTerm[]> {
  requireStaff(ctx);
  const data = parse(listInput, input);
  return withActor(ctx.actor, async (tx) => {
    if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.reader))) throw new HdkError('forbidden');
    const terms = await glossaryTermsTx(tx);
    return data?.q ? terms.filter((term) => matches(term, data.q!)) : terms;
  });
}

/** Может ли сотрудник править глоссарий (уровень 5 хотя бы в одном пространстве): экран показывает форму. */
export async function canEditGlossary(ctx: StaffContext): Promise<boolean> {
  if (ctx.actor.type !== 'staff') return false;
  return withActor(ctx.actor, (tx) => hasLevelAnywhereTx(tx, KB_LEVELS.manager));
}

/** Новый термин или правка термина (управляющий). Повтор русского термина без учёта регистра: конфликт. */
export async function saveGlossaryTerm(ctx: StaffContext, input: unknown): Promise<{ termId: string }> {
  requireStaff(ctx);
  const data = parse(saveInput, input);
  const value = normalize(data);
  if (!value) throw new HdkError('invalid_input');
  try {
    return await withActor(ctx.actor, async (tx) => {
      if (!data.termId) {
        if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
        if (await glossaryTermTakenTx(tx, value.terms.ru)) throw new HdkError('conflict');
        const termId = await insertGlossaryTermTx(tx, value);
        await writeAudit(tx, { action: 'kb.glossary_term_saved', objectType: 'kb_glossary_term', objectId: termId, diff: { created: true, ...value } });
        return { termId };
      }
      const [current] = await glossaryTermsTx(tx, [data.termId]);
      if (!current) throw new HdkError('not_found');
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      if (await glossaryTermTakenTx(tx, value.terms.ru, current.termId)) throw new HdkError('conflict');
      if (!(await updateGlossaryTermTx(tx, current.termId, value))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.glossary_term_saved', objectType: 'kb_glossary_term', objectId: current.termId, diff: { created: false, ...value, from: valueOf(current) } });
      return { termId: current.termId };
    });
  } catch (error) {
    mapDbError(error);
  }
}

/** Удаление термина (управляющий). */
export async function deleteGlossaryTerm(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(termInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const [current] = await glossaryTermsTx(tx, [data.termId]);
      if (!current) throw new HdkError('not_found');
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      if (!(await deleteGlossaryTermTx(tx, current.termId))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.glossary_term_deleted', objectType: 'kb_glossary_term', objectId: current.termId, diff: valueOf(current) });
    });
  } catch (error) {
    mapDbError(error);
  }
}

/**
 * Термины для подсветки в редакторе языка locale (задача 6): только термины с запрещёнными вариантами этого языка,
 * только этот язык, с пояснением для подсказки. Сотрудник без уровня получает пусто (политики).
 */
export async function glossaryForEditor(ctx: StaffContext, input: unknown): Promise<GlossaryTerm[]> {
  requireStaff(ctx);
  const data = parse(editorInput, input);
  return withActor(ctx.actor, (tx) => glossaryForLocaleTx(tx, data.locale));
}

/** Строки файла глоссария, проверенные тем же правилом, что и экран; неверная строка: её номер (заголовок 1). */
function glossaryRows(csv: string): { ok: true; values: (GlossaryValue & { line: number })[] } | { ok: false; line: number } {
  const parsed = parseGlossaryCsv(csv);
  if (!parsed.ok) return parsed;
  const values: (GlossaryValue & { line: number })[] = [];
  for (const row of parsed.rows) {
    const value = normalize({ terms: { ru: row.ru, uz: row.uz, en: row.en }, note: row.note });
    if (!value) return { ok: false, line: row.line };
    values.push({ ...value, line: row.line });
  }
  return { ok: true, values };
}

/** Проверка файла глоссария до записи (команда kb:glossary-import): число строк или номер неверной строки. */
export function checkGlossaryCsv(csv: string): { ok: true; rows: number } | { ok: false; line: number } {
  const result = glossaryRows(csv);
  return result.ok ? { ok: true, rows: result.values.length } : result;
}

/**
 * Перенос glossary.csv в глоссарий статей (задача 7; вопрос 6 плана K5, решение 0245): только система (команда hub
 * kb:glossary-import). Нового термина нет: создаётся. Термин уже есть (русский без учёта регистра): дописываются
 * только пустые языки и пустое пояснение, правки управляющего и варианты остаются; дописывать нечего: пропуск.
 * Повторный запуск ничего не меняет. Строка, термин которой спорит с вариантами управляющего (например, узбекский
 * термин файла равен запрещённому варианту), не пишется и называется номером в conflicts (решение 0244, B-M11). Файл с
 * неверным заголовком или строкой: неверный ввод, база не меняется.
 * dryRun считает те же числа без записи и без журнала. Журнал kb.glossary_imported одной записью на запуск.
 */
export async function importGlossary(
  system: SystemActor,
  csv: string,
  opts: { dryRun?: boolean } = {},
): Promise<{ created: number; updated: number; skipped: number; conflicts: number[] }> {
  if (system.type !== 'system') throw new HdkError('forbidden');
  const rows = glossaryRows(csv);
  if (!rows.ok) throw new HdkError('invalid_input');
  try {
    return await withActor(system, async (tx) => {
      const known = new Map((await glossaryTermsTx(tx)).map((term) => [glossaryKey(term.terms.ru ?? ''), term]));
      const counts = { created: 0, updated: 0, skipped: 0 };
      const conflicts: number[] = [];
      for (const { line, ...value } of rows.values) {
        const key = glossaryKey(value.terms.ru);
        const current = known.get(key);
        if (!current) {
          const termId = opts.dryRun ? `dry-${counts.created}` : await insertGlossaryTermTx(tx, value);
          known.set(key, { termId, ...value });
          counts.created++;
          continue;
        }
        const merged = normalize({
          terms: { ...value.terms, ...current.terms },
          allowed: current.allowed,
          forbidden: current.forbidden,
          note: current.note ?? value.note,
        });
        // Порядок ключей jsonb из базы другой, поэтому сравнение по языкам.
        const changed = merged !== null && (LOCALES.some((locale) => merged.terms[locale] !== current.terms[locale]) || merged.note !== current.note);
        if (!merged) {
          conflicts.push(line);
          continue;
        }
        if (!changed) {
          counts.skipped++;
          continue;
        }
        if (!opts.dryRun) await updateGlossaryTermTx(tx, current.termId, merged);
        known.set(key, { termId: current.termId, ...merged });
        counts.updated++;
      }
      if (!opts.dryRun) await writeAudit(tx, { action: 'kb.glossary_imported', objectType: 'kb_glossary_term', diff: { ...counts, conflicts: conflicts.length, rows: rows.values.length } });
      return { ...counts, conflicts };
    });
  } catch (error) {
    mapDbError(error);
  }
}

const pairsInput = z.strictObject({ from: z.enum(LOCALES), to: z.enum(LOCALES), text: z.string().max(20_000) });

/**
 * Пары глоссария для перевода ответа сотрудника на язык клиента (веха CMP1-1, часть В; решение 0350): термины,
 * найденные в тексте, у которых есть термин языка перевода, как у перевода статьи (KB-40). Только система.
 */
export async function glossaryPairsForText(system: SystemActor, input: unknown): Promise<GlossaryPair[]> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const parsed = pairsInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { from, to, text } = parsed.data;
  if (from === to || text.trim() === '') return [];
  const terms = await withActor(system, (tx) => glossaryPairTx(tx, from, to));
  return glossaryForSegments([{ id: 'reply', text }], from, to, terms);
}
