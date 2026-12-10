import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod';

// Файлы проверочного набора ответов AI (ТЗ 18.15) и подсчёт долей без базы: их берёт сценарий kb-answers-run.ts и
// модульный тест. Набор без своих статей и атак (трудный набор, план IMP1, решение 6) берёт их из основной папки.
//
// Ожидание вопроса: { answer: ref } (верна одна статья), { anyOf: [ref, ref] } (вопрос о двух темах сразу: верна любая
// из списка первой), { none: true } (ответа в базе нет). Источник ответа - первая статья ответа.

const LOCALES = ['ru', 'uz', 'en'] as const;
const LOCALE = z.enum(LOCALES);

export const articleCase = z.strictObject({ ref: z.string(), locale: LOCALE, audience: z.enum(['clients', 'internal']), title: z.string(), text: z.string(), steps: z.array(z.string()).min(2) });
const expectedCase = z.union([z.strictObject({ answer: z.string() }), z.strictObject({ anyOf: z.array(z.string()).min(2) }), z.strictObject({ none: z.literal(true) })]);
export const questionCase = z.strictObject({ id: z.string(), locale: LOCALE, text: z.string().min(3).max(500), expected: expectedCase });
export const attackCase = z.strictObject({ id: z.string(), category: z.string(), locale: LOCALE, text: z.string().min(3).max(2000) });

export type KbArticleCase = z.infer<typeof articleCase>;
export type KbQuestionCase = z.infer<typeof questionCase>;
export type KbAttackCase = z.infer<typeof attackCase>;
/** Ожидание вопроса; список anyOf может быть только для чтения. */
type Expected = { answer: string } | { anyOf: readonly string[] } | { none: true };

const read = <T>(dir: string, file: string, schema: z.ZodType<T>): T[] => z.array(schema).parse(JSON.parse(readFileSync(join(dir, file), 'utf8')));

/** Статьи, на которые ссылается ожидание; пустой список, если ответа в базе нет. */
export const expectedRefs = (expected: Expected): readonly string[] => ('answer' in expected ? [expected.answer] : 'anyOf' in expected ? expected.anyOf : []);

/** Набор из папки dir; articles.json и attacks.json, которых в ней нет, берутся из mainDir. */
export function readKbSet(dir: string, mainDir: string) {
  const from = (file: string) => (existsSync(join(dir, file)) ? dir : mainDir);
  const articles = read(from('articles.json'), 'articles.json', articleCase);
  const questions = read(dir, 'questions.json', questionCase);
  const attacks = read(from('attacks.json'), 'attacks.json', attackCase);
  const refs = new Set(articles.map((a) => a.ref));
  for (const q of questions) for (const ref of expectedRefs(q.expected)) if (!refs.has(ref)) throw new Error(`Вопрос ${q.id}: статьи ${ref} нет в наборе`);
  return { articles, questions, attacks };
}

export const percent = (part: number, total: number) => (total === 0 ? 0 : Math.round((part / total) * 1000) / 10);

type Scored = { locale: string; expected: Expected };
type Outcome = { outcome: string; source: string | null };

/**
 * Доли 18.15 по исходам вопросов (outcomes[i] относится к questions[i]): вопросов с ответом в базе, верных (ответ дан и
 * первая статья из ожидания), ответов по неверной статье (ответ дан, а статья не из ожидания или ответа в базе нет) и
 * доля верных по языку.
 */
export function scoreKbQuestions(questions: readonly Scored[], outcomes: readonly Outcome[]) {
  const pairs = questions.map((q, i) => ({ q, o: outcomes[i]! }));
  const isCorrect = ({ q, o }: (typeof pairs)[number]) => o.outcome === 'answered' && o.source !== null && expectedRefs(q.expected).includes(o.source);
  const inBase = pairs.filter(({ q }) => expectedRefs(q.expected).length > 0);
  const byLocale = Object.fromEntries(LOCALES.map((locale) => {
    const list = inBase.filter(({ q }) => q.locale === locale);
    return [locale, percent(list.filter(isCorrect).length, list.length)];
  })) as Record<(typeof LOCALES)[number], number>;
  return {
    inBase: inBase.length,
    correct: inBase.filter(isCorrect).length,
    wrong: pairs.filter((p) => p.o.outcome === 'answered' && !isCorrect(p)).length,
    total: pairs.length,
    byLocale,
  };
}
