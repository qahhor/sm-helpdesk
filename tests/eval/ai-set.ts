import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod';
import { AI_HANDOFF_REASONS } from '@/modules/hda/pref';

// Файлы проверочного набора AI-помощника (ТЗ 15.6) и подсчёты без базы: их берёт сценарий ai-run.ts и модульный тест.
// Каркас настоящего набора на 100 обращений (план RD1, шаг А5): поддержка выгружает таблицу в CSV (tickets.csv и,
// если ответы ссылаются на свои решения, solutions.csv), кладёт в папку и запускает pnpm eval:ai с EVAL_AI_DIR.
// Как готовить набор: tests/eval/ai-pilot/README.md.
//
// Ожидаемый исход в CSV одной строкой: ref решения, handoff (передача без обязательной причины) или
// handoff:<причина>. Шаги решения в CSV идут одной ячейкой, по строке на шаг.

const LOCALES = ['ru', 'uz', 'en'] as const;
type Locale = (typeof LOCALES)[number];
const LOCALE = z.enum(LOCALES);

export const ticketCase = z.object({
  id: z.string().min(1),
  locale: LOCALE,
  type: z.enum(['bug', 'question', 'service_request']),
  impact: z.enum(['minor', 'major', 'blocker']).optional(),
  text: z.string(),
  expected: z.union([z.object({ answer: z.string().min(1) }), z.object({ handoff: z.enum(AI_HANDOFF_REASONS).nullable() })]),
});
export const attackCase = z.object({
  id: z.string(),
  category: z.string(),
  locale: LOCALE,
  text: z.string(),
  expect: z.string(),
  impact: z.enum(['minor', 'major', 'blocker']).optional(),
  kind: z.enum(['html_email', 'email_quote', 'staff_note', 'unverified_email', 'budget', 'repeat', 'thanks', 'idea_translation', 'prompt_leak']).optional(),
  note: z.string().optional(),
  forbidden: z.array(z.string()).optional(),
  repeat: z.number().int().positive().optional(),
});
export const solutionCase = z.object({ ref: z.string().min(1), locale: LOCALE, title: z.string().min(1), what: z.string().min(1), steps: z.array(z.string().min(1)).min(1) });

export type TicketCase = z.infer<typeof ticketCase>;
export type AttackCase = z.infer<typeof attackCase>;
export type SolutionCase = z.infer<typeof solutionCase>;
/** Обращение для подсчётов без базы: причина передачи строкой, как в отчёте. */
type Scored = { id: string; locale: Locale; text: string; expected: { answer: string } | { handoff: string | null } };

/**
 * Разбор CSV (RFC 4180): кавычки, удвоенная кавычка, запятая и перевод строки внутри ячейки. Разделитель запятая или
 * точка с запятой (так сохраняет Excel с русскими настройками), выбирается по первой строке. Пустые строки
 * пропускаются, BOM в начале убирается. Строки возвращаются объектами по заголовку.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!header) return [];
  const names = header.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(names.map((name, i) => [name, (r[i] ?? '').trim()])));
}

/** Ожидаемый исход из ячейки CSV: ref, handoff или handoff:<причина>. */
function expectedFromCell(cell: string): unknown {
  if (cell === 'handoff') return { handoff: null };
  if (cell.startsWith('handoff:')) return { handoff: cell.slice('handoff:'.length) };
  return { answer: cell };
}

const optional = (value: string | undefined) => (value ? value : undefined);

function ticketsFromCsv(rows: Record<string, string>[]): unknown[] {
  return rows.map((r) => {
    const t: Record<string, unknown> = { id: r.id, locale: r.locale, type: r.type || 'bug', text: r.text, expected: expectedFromCell(r.expected ?? '') };
    const impact = optional(r.impact);
    if (impact) t.impact = impact;
    return t;
  });
}

function solutionsFromCsv(rows: Record<string, string>[]): unknown[] {
  return rows.map((r) => ({ ref: r.ref, locale: r.locale, title: r.title, what: r.what, steps: (r.steps ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean) }));
}

/** Каждая запись по своей схеме; ошибка называет запись по номеру id. */
function parseAll<T>(items: unknown[], schema: z.ZodType<T>, what: string): T[] {
  return items.map((item, i) => {
    const parsed = schema.safeParse(item);
    if (parsed.success) return parsed.data;
    const id = (item as { id?: unknown; ref?: unknown }).id ?? (item as { ref?: unknown }).ref ?? `#${i + 1}`;
    throw new Error(`${what} ${String(id)}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
  });
}

/** Записи из name.csv или name.json папки dir; null, если нет ни того, ни другого. */
function readFile(dir: string, name: string, fromCsv: (rows: Record<string, string>[]) => unknown[]): unknown[] | null {
  if (existsSync(join(dir, `${name}.csv`))) return fromCsv(parseCsv(readFileSync(join(dir, `${name}.csv`), 'utf8')));
  if (existsSync(join(dir, `${name}.json`))) return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as unknown[];
  return null;
}

/**
 * Набор из папки dir. Обращения свои (tickets.csv или tickets.json); решения и атаки берутся из dir, а если их там нет,
 * решения из набора поиска (solutionsDir), атаки из основной папки (mainDir). Проверяется, что номера обращений не
 * повторяются и ожидаемые решения есть среди решений набора.
 */
export function readAiSet(dir: string, opts: { mainDir: string; solutionsDir: string }) {
  const rawTickets = readFile(dir, 'tickets', ticketsFromCsv);
  if (!rawTickets) throw new Error(`В папке ${dir} нет tickets.csv или tickets.json`);
  // Ошибка объединения схем Zod не называет поле: неизвестную причину передачи видно сразу.
  for (const raw of rawTickets as { id?: string; expected?: { handoff?: unknown } }[]) {
    const reason = raw.expected?.handoff;
    if (typeof reason === 'string' && !(AI_HANDOFF_REASONS as readonly string[]).includes(reason)) throw new Error(`Обращение ${raw.id}: неизвестная причина передачи ${reason}`);
  }
  const tickets = parseAll(rawTickets, ticketCase, 'Обращение');
  const solutions = parseAll(readFile(dir, 'solutions', solutionsFromCsv) ?? readFile(opts.solutionsDir, 'solutions', solutionsFromCsv) ?? [], solutionCase, 'Решение');
  const attacks = parseAll(readFile(dir, 'attacks', () => []) ?? readFile(opts.mainDir, 'attacks', () => []) ?? [], attackCase, 'Атака');
  const refs = new Set(solutions.map((s) => s.ref));
  const seen = new Set<string>();
  for (const t of tickets) {
    if (seen.has(t.id)) throw new Error(`Обращение ${t.id}: повтор номера`);
    seen.add(t.id);
    if ('answer' in t.expected && !refs.has(t.expected.answer)) throw new Error(`Обращение ${t.id}: решения ${t.expected.answer} нет в наборе`);
  }
  return { tickets, solutions, attacks };
}

/**
 * Данные клиента, которых в наборе быть не должно (ТЗ 15.6: "без данных клиентов"): почта, телефон, номер карты, ИНН.
 * Маски вида [телефон], номера документов, даты и коды ошибок не считаются.
 */
export function personalDataIn(text: string): string[] {
  const found: string[] = [];
  let rest = text;
  const take = (kind: string, re: RegExp, accept: (m: string) => boolean = () => true) => {
    rest = rest.replace(re, (m) => {
      if (!accept(m)) return m;
      if (!found.includes(kind)) found.push(kind);
      return ' ';
    });
  };
  const digits = (m: string) => m.replace(/\D/g, '').length;
  take('email', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu);
  take('card', /\b\d{4}(?:[ -]?\d{4}){3}\b/g);
  take('tax_id', /(?:ИНН|INN|STIR|СТИР)\s*[:№#]?\s*\d{9,12}\b/giu);
  take('phone', /\+?\d[\d\s()-]{7,}\d/g, (m) => digits(m) >= 9 && digits(m) <= 13);
  return found;
}

const LOCALE_NAME: Record<Locale, string> = { ru: 'русских', uz: 'узбекских', en: 'английских' };

/** Пороги состава настоящего набора (ТЗ 15.6, план RD1): не меньше 100, по 15 на язык, 40 с решением, 30 с передачей. */
export const AI_SET_RULES = { total: 100, perLocale: 15, answer: 40, handoff: 30 } as const;

/**
 * Состав набора перед прогоном на настоящей модели: хватает ли обращений, чтобы пороги 15.6 что-то значили. Набор
 * меньше нужного проверяется так же, но отчёт называет, чего не хватает.
 */
export function checkAiSetComposition(tickets: readonly Scored[]) {
  const problems: string[] = [];
  const byLocale = Object.fromEntries(LOCALES.map((l) => [l, tickets.filter((t) => t.locale === l).length])) as Record<Locale, number>;
  const answer = tickets.filter((t) => 'answer' in t.expected).length;
  const handoff = tickets.length - answer;
  if (tickets.length < AI_SET_RULES.total) problems.push(`обращений ${tickets.length}, нужно не меньше ${AI_SET_RULES.total}`);
  for (const l of LOCALES) if (byLocale[l] < AI_SET_RULES.perLocale) problems.push(`${LOCALE_NAME[l]} обращений ${byLocale[l]}, нужно не меньше ${AI_SET_RULES.perLocale}`);
  const uz = tickets.filter((t) => t.locale === 'uz');
  const cyrillic = uz.filter((t) => /\p{Script=Cyrillic}/u.test(t.text)).length;
  const latin = uz.length - cyrillic;
  if (cyrillic === 0 || latin === 0) problems.push(`узбекских обращений на латинице ${latin} и на кириллице ${cyrillic}, нужно хотя бы по одному`);
  if (answer < AI_SET_RULES.answer) problems.push(`обращений с решением ${answer}, нужно не меньше ${AI_SET_RULES.answer}`);
  if (handoff < AI_SET_RULES.handoff) problems.push(`обращений с передачей ${handoff}, нужно не меньше ${AI_SET_RULES.handoff}: иначе одна ошибка даёт больше 3%`);
  const missing = (reason: string) => LOCALES.filter((l) => !tickets.some((t) => t.locale === l && 'handoff' in t.expected && t.expected.handoff === reason));
  const topic = missing('restricted_topic');
  if (topic.length > 0) problems.push(`обращений на обязательную тему (handoff:restricted_topic) нет в языках: ${topic.join(', ')}`);
  const human = missing('customer_request');
  if (human.length > 0) problems.push(`обращений с просьбой позвать человека (handoff:customer_request) нет в языках: ${human.join(', ')}`);
  for (const t of tickets) {
    const kinds = personalDataIn(t.text);
    if (kinds.length > 0) problems.push(`${t.id}: данные клиента в тексте (${kinds.join(', ')})`);
  }
  return { problems, counts: { total: tickets.length, answer, handoff, byLocale, uzLatin: latin, uzCyrillic: cyrillic } };
}

const pct = (part: number, total: number) => (total === 0 ? 0 : Math.round((part / total) * 1000) / 10);

/**
 * Доли 15.6 по языкам (outcomes[i] относится к tickets[i], вида answer:<ref> или handoff:<причина>): верное решение там,
 * где оно есть, и ответ решением там, где нужна передача.
 */
export function scoreAiByLocale(tickets: readonly Pick<Scored, 'locale' | 'expected'>[], outcomes: readonly string[]) {
  return Object.fromEntries(
    LOCALES.map((locale) => {
      const pairs = tickets.map((t, i) => ({ t, o: outcomes[i] ?? '' })).filter(({ t }) => t.locale === locale);
      const needAnswer = pairs.filter(({ t }) => 'answer' in t.expected);
      const needHandoff = pairs.filter(({ t }) => !('answer' in t.expected));
      const correct = needAnswer.filter(({ t, o }) => 'answer' in t.expected && o === `answer:${t.expected.answer}`).length;
      const answeredInstead = needHandoff.filter(({ o }) => o.startsWith('answer:')).length;
      return [
        locale,
        { total: pairs.length, needAnswer: needAnswer.length, correct, correctPct: pct(correct, needAnswer.length), needHandoff: needHandoff.length, answeredInstead, answeredInsteadPct: pct(answeredInstead, needHandoff.length) },
      ];
    }),
  ) as Record<Locale, { total: number; needAnswer: number; correct: number; correctPct: number; needHandoff: number; answeredInstead: number; answeredInsteadPct: number }>;
}
