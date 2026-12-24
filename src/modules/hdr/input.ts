import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { cleanUserText } from '@/modules/hdc/pref';
import { TICKET_TYPES } from '@/modules/hdt/pref';
import { TAG_COLORS, TAG_DESCRIPTION_MAX, TAG_NAME_MAX } from './pref';
import { DAY_NAME_MAX, SHORTCUT_PATTERN } from './util';

// Модуль hdr: схемы Zod всего ввода модуля. Файл выгрузки модулей Smartup для команды hub modules:import (план M2,
// задача 10), сроки и календарь, памятки, шаблоны ответов, теги.

const text = z.string().trim().min(1, { error: 'пустое значение' }).max(200, { error: 'длиннее 200 знаков' });

/** Название по языкам: русское обязательно, оно запасное для остальных (ограничение hdr_product_modules_c1). */
const localized = z.strictObject({ ru: text, uz: text.optional(), en: text.optional() }, { error: 'ожидается объект с названием ru' });

const code = z
  .string({ error: 'ожидается строка' })
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/, { error: 'код: латинские буквы, цифры, _ . : -, до 100 знаков' });

export const moduleRecord = z.strictObject({
  code,
  parentCode: code.nullable().optional(),
  name: localized,
  screens: z.array(z.strictObject({ code, name: localized }), { error: 'ожидается массив экранов' }).max(500).default([]),
});

export const modulesFile = z.array(moduleRecord, { error: 'ожидается массив модулей' }).min(1, { error: 'нет ни одного модуля' }).max(5000);

export type ModuleRecord = z.infer<typeof moduleRecord>;

/** Название из формы: пустой перевод значит "перевода нет". */
const formName = z
  .strictObject({ ru: text, uz: z.string().trim().max(200).optional(), en: z.string().trim().max(200).optional() })
  .transform(({ ru, uz, en }) => ({ ru, ...(uz ? { uz } : {}), ...(en ? { en } : {}) }));

/** Модуль с экрана настроек (план HDR2, 0.1). Код задаётся один раз: по нему модуль знают Smartup, вебхуки и статьи. */
export const moduleCreateInput = z.strictObject({ code, name: formName, parentId: z.uuid().nullable() });
export const moduleUpdateInput = z.strictObject({ moduleId: z.uuid(), name: formName, parentId: z.uuid().nullable() });
export const moduleIdInput = z.strictObject({ moduleId: z.uuid() });
export const moduleStateInput = z.strictObject({ moduleId: z.uuid(), state: z.enum(['active', 'passive']) });
export const moduleMoveInput = z.strictObject({ moduleId: z.uuid(), direction: z.enum(['up', 'down']) });

/** Файл с экрана: меньше предела тела серверного действия Next.js (1 МБ). Больший файл загружает hub modules:import. */
export const MODULES_FILE_MAX_BYTES = 900 * 1024;
export const modulesImportInput = z.strictObject({
  text: z.string().refine((value) => Buffer.byteLength(value) <= MODULES_FILE_MAX_BYTES),
  mode: z.enum(['merge', 'replace']),
  digest: z.string().max(100).optional(),
});

// --- Сроки и рабочий календарь (план M3, задача 2) ---

const minutes = (max: number) => z.coerce.number().int().min(1).max(max);
const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

const policyFields = {
  firstResponseMinutes: minutes(7 * 24 * 60),
  resolutionMinutes: minutes(60 * 24 * 60).optional(),
  resolutionDays: z.coerce.number().int().min(1).max(60).optional(),
  clock: z.enum(['business', '24x7']),
};
const oneResolution = (value: { resolutionMinutes?: number; resolutionDays?: number }) => (value.resolutionMinutes === undefined) !== (value.resolutionDays === undefined);

/** Сроки приоритета: решение задаётся либо в минутах, либо в рабочих днях (ограничение hdr_sla_policies_c3). */
export const slaPolicyInput = z.strictObject({ priority: z.enum(['p1', 'p2', 'p3', 'p4']), ...policyFields }).refine(oneResolution);

/** Сроки одного приоритета без его кода: часть формы четырёх приоритетов. */
export const slaPolicyBody = z.strictObject(policyFields).refine(oneResolution);

/** Сроки четырёх приоритетов одной формой (план UX3, решение 0316): все четыре обязательны. */
export const slaPoliciesInput = z.strictObject({ p1: slaPolicyBody, p2: slaPolicyBody, p3: slaPolicyBody, p4: slaPolicyBody });

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const dayHours = z
  .tuple([hhmm, hhmm])
  .nullable()
  .refine((value) => value === null || value[0] < value[1]);

/** График недели: семь дней, хотя бы один рабочий. Ключ 0 воскресенье. */
export const calendarInput = z.strictObject({
  timeZone: z.string().trim().min(1).max(64).refine(isTimeZone),
  week: z
    .strictObject({ 0: dayHours, 1: dayHours, 2: dayHours, 3: dayHours, 4: dayHours, 5: dayHours, 6: dayHours })
    .refine((week) => Object.values(week).some((value) => value !== null)),
});

const realDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  });

/**
 * Праздники и особые дни одного года (решение 0316): даты только этого года, без повторов; особый день с часами по
 * порядку и не в праздник; название до 80 знаков и только у даты из списка праздников или особых дней.
 */
export const holidaysInput = z
  .strictObject({
    year: z.coerce.number().int().min(2024).max(2100),
    dates: z.array(realDate).max(60),
    // Открытые объекты по датам только внутри noProtoKeys: ключ __proto__ и подобные отклоняются (проверка proto-pollution).
    special: noProtoKeys(z.record(z.string(), z.tuple([hhmm, hhmm]))).default({}),
    names: noProtoKeys(z.record(z.string(), z.string().overwrite(cleanUserText).trim().min(1).max(DAY_NAME_MAX))).default({}),
  })
  .refine((value) => value.dates.every((date) => date.startsWith(`${value.year}-`)))
  .refine((value) => new Set(value.dates).size === value.dates.length)
  .refine((value) => Object.keys(value.special).length <= 60)
  .refine((value) => Object.entries(value.special).every(([date, [from, to]]) => realDate.safeParse(date).success && date.startsWith(`${value.year}-`) && from < to))
  .refine((value) => Object.keys(value.special).every((date) => !value.dates.includes(date)))
  .refine((value) => Object.keys(value.names).every((date) => value.dates.includes(date) || date in value.special));

/** Памятка первой линии (FR-LINE-10): модуль (пусто: общая для типа), тип обращения, пункты по строкам. */
export const playbookInput = z.object({
  moduleId: z.uuid().nullable(),
  type: z.enum(TICKET_TYPES),
  body: z.string().overwrite(cleanUserText).trim().min(1).max(10000),
});

const templateText = z.string().overwrite(cleanUserText).trim().max(10000);

/** Шаблон ответа (FR-AG-06): код приводится к строчным, русский текст обязателен, пустые переводы отбрасываются. */
export const templateInput = z.object({
  templateId: z.uuid().optional(),
  shortcut: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .pipe(z.string().regex(SHORTCUT_PATTERN)),
  title: z.string().overwrite(cleanUserText).trim().min(1).max(120),
  body: z
    .object({ ru: templateText.pipe(z.string().min(1)), uz: templateText.optional(), en: templateText.optional() })
    .transform(({ ru, uz, en }) => ({ ru, ...(uz ? { uz } : {}), ...(en ? { en } : {}) })),
  moduleId: z.uuid().nullable().default(null),
  isEnabled: z.boolean().default(true),
});

export const templateIdInput = z.object({ templateId: z.uuid() });
export const templateQueryInput = z.object({ q: z.string().trim().max(100).optional(), moduleId: z.uuid().nullable().optional() });

// --- Теги обращений (FR-AUTO-13; план M8, задача 1) ---

/** Название тега: одна строка без невидимых знаков, пробелы по краям и повторные убраны, до 40 знаков. */
export const tagNameInput = z
  .string()
  .overwrite(cleanUserText)
  .transform((value) => value.replace(/\s+/gu, ' ').trim())
  .pipe(z.string().min(1).max(TAG_NAME_MAX));

/** Описание одной строкой; пустое: описания нет; поля нет: прежнее описание остаётся. */
const tagDescription = z
  .string()
  .overwrite(cleanUserText)
  .transform((value) => value.replace(/\s+/gu, ' ').trim())
  .pipe(z.string().max(TAG_DESCRIPTION_MAX))
  .transform((value) => value || null)
  .optional();
export const tagUpdateInput = z.object({ tagId: z.uuid(), name: tagNameInput, color: z.enum(TAG_COLORS), description: tagDescription });
export const tagCreateInput = z.object({ name: tagNameInput, color: z.enum(TAG_COLORS), description: tagDescription });
export const tagDeleteInput = z.object({ tagId: z.uuid() });

/** Срок категории клиента для приоритета (план SQ1, решение 0424): без режима отсчёта, он берётся из общего срока. */
const slaTargetBody = z
  .strictObject({ firstResponseMinutes: policyFields.firstResponseMinutes, resolutionMinutes: policyFields.resolutionMinutes, resolutionDays: policyFields.resolutionDays })
  .refine(oneResolution)
  // Первый ответ не позже решения, когда оба в минутах (тот же смысл, что проверка порядка сроков, решение 0316).
  .refine((value) => value.resolutionMinutes === undefined || value.firstResponseMinutes <= value.resolutionMinutes);

/** Сроки одной категории: у каждого приоритета либо срок, либо null (общий срок). */
export const slaCategoryInput = z.strictObject({
  category: z.enum(['A', 'B', 'C', 'D']),
  p1: slaTargetBody.nullable(),
  p2: slaTargetBody.nullable(),
  p3: slaTargetBody.nullable(),
  p4: slaTargetBody.nullable(),
});
