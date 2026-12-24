import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { HdpError } from './error';
import { PROBLEM_BODY_MAX, PROBLEM_KINDS, PROBLEM_STATUSES, PROBLEM_NUMBER_MAX, PROBLEM_TITLE_MAX, SETTABLE_PROBLEM_STATUSES } from './pref';

// Модуль hdp, слой input: схемы Zod точек входа (docs/naming.md, раздел 5).

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdpError('invalid_input');
  return parsed.data;
}

const number = z.number().int().positive().max(PROBLEM_NUMBER_MAX);
const ticketNumber = z.number().int().positive().max(999_999_999_999);
const title = z.string().trim().min(1).max(PROBLEM_TITLE_MAX);
export const signatureValue = z.string().regex(/^[0-9a-f]{32}$/);

export const problemNumberInput = number;
export const createProblemInput = z.strictObject({ internalTitle: title, moduleId: z.uuid().nullable().optional() });
export const fromTicketInput = z.strictObject({ ticketNumber });
export const saveProblemInput = z.strictObject({
  number,
  internalTitle: title,
  moduleId: z.uuid().nullable(),
  /** Номер решения обходного пути; null: без обходного пути. */
  workaroundNumber: z.number().int().positive().max(999_999_999).nullable(),
});
export const statusInput = z.strictObject({ number, status: z.enum(SETTABLE_PROBLEM_STATUSES) });
export const shownInput = z.strictObject({ number, shown: z.boolean() });
export const signatureInput = z.strictObject({ number, signature: signatureValue });
export const translationInput = z.strictObject({
  number,
  locale: z.enum(LOCALES),
  publicTitle: z.string().trim().max(PROBLEM_TITLE_MAX),
  publicBody: z.string().max(PROBLEM_BODY_MAX),
  acceptMachine: z.boolean().optional(),
});
export const requestTranslationInput = z.strictObject({ number, locale: z.enum(LOCALES) });
export const listInput = z.strictObject({
  status: z.enum([...PROBLEM_STATUSES, 'active']).optional(),
  moduleId: z.uuid().optional(),
  q: z.string().trim().max(200).optional(),
});

/** Страница списка проблем (план HDP1, Г, М2): after номер последней строки прошлой страницы. */
export const listPageInput = listInput.extend({
  original: z.boolean().optional(),
  kind: z.enum(PROBLEM_KINDS).optional(),
  visibility: z.enum(['shown', 'hidden']).optional(),
  sort: z.enum(['recent', 'impact']).optional(),
  after: z.string().regex(/^\d{1,12}$/).optional(),
});
