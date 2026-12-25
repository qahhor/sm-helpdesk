import 'server-only';
import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { withActor } from '@/db/with-actor';
import { adminGuards, readSettings, writeSettingTx } from '@/modules/hdc/api';
import { CLIENT_CATEGORIES, isHdrError, loadSlaConfig, parseSlaCategory, parseSlaPolicies, type Priority, saveSlaCategory, saveSlaPolicies, type SlaCalendar, type SlaPolicy, slaPolicyFor } from '@/modules/hdr/api';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { FIRST_RESPONSE_TARGET_DEFAULT, FIRST_RESPONSE_TARGET_SETTING, RESOLUTION_TARGET_DEFAULT, RESOLUTION_TARGET_SETTING, SLA_TARGET_MIN } from '../pref';
import { firstAfterResolution, policyDue, zonedToDate } from '../sla';

// Модуль hdt, слой api: экран "Сроки и рабочее время" после третьей очереди аудита удобства (план UX3, решение 0316;
// аудит 06.12.2026, С7). Расчёт сроков живёт в модуле hdt, а модуль hdr по слоям его взять не может (решение 0039),
// поэтому проверка порядка сроков и предпросмотр здесь, а запись сроков в hdr.

const PRIORITIES: readonly Priority[] = ['p1', 'p2', 'p3', 'p4'];

export type SlaPreview = {
  timeZone: string;
  priorities: Record<Priority, { firstResponse: string; resolution: string; firstAfterResolution: boolean }>;
};

// Сроки приоритетов разбирает схема модуля hdr: здесь они открытым значением, поэтому только внутри noProtoKeys.
const previewInput = z.strictObject({ createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), policies: noProtoKeys(z.unknown()), category: z.enum(CLIENT_CATEGORIES).nullable().default(null) });

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin, requireFreshAdmin } = adminGuards(HdtError);

/** Ошибку схемы модуля hdr показываем кодом модуля hdt: страница знает один набор кодов. */
function policiesOf(input: unknown): Record<Priority, SlaPolicy> {
  try {
    return parseSlaPolicies(input);
  } catch (error) {
    if (isHdrError(error)) throw new HdtError('invalid_input', { fields: error.fields });
    throw error;
  }
}

/** Приоритеты, у которых срок первого ответа позже срока решения по календарю поддержки. */
function orderProblems(policies: Record<Priority, SlaPolicy>, calendar: Awaited<ReturnType<typeof loadSlaConfig>>['calendar']): Priority[] {
  return PRIORITIES.filter((priority) => firstAfterResolution(policies[priority], calendar));
}

/**
 * Предпросмотр сроков по несохранённым значениям четырёх приоритетов и сохранённому календарю: что получит обращение,
 * созданное в указанные местные дату и время. category: сохранённые сроки категории клиента заменяют общие. Ничего не
 * записывает. Только администратор.
 */
export async function previewSla(ctx: StaffContext, input: unknown): Promise<SlaPreview> {
  requireAdmin(ctx);
  const parsed = previewInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const policies = policiesOf(parsed.data.policies);
  const { calendar, categories } = await loadSlaConfig(ctx.actor);
  let createdOn: Date;
  try {
    createdOn = zonedToDate(parsed.data.createdAt, calendar.timeZone);
  } catch {
    throw new HdtError('invalid_input');
  }
  const priorities = Object.fromEntries(
    PRIORITIES.map((priority) => {
      const policy = slaPolicyFor({ policies, calendar, categories }, priority, parsed.data.category);
      const due = policyDue(createdOn, policy, calendar);
      return [priority, { firstResponse: due.firstResponse.toISOString(), resolution: due.resolution.toISOString(), firstAfterResolution: firstAfterResolution(policy, calendar) }];
    }),
  ) as SlaPreview['priorities'];
  return { timeZone: calendar.timeZone, priorities };
}

/**
 * Приоритеты, у которых первый ответ позже срока решения, без записи: команда hub seed:pilot проверяет файл тем же
 * правилом, что экран, до того как что-либо пишет (план HDR1, Д). Календарь сохранённый; часовой пояс и неделя из
 * файла, если файл их задаёт. Только администратор.
 */
export async function slaOrderProblems(ctx: StaffContext, input: unknown, week?: Pick<SlaCalendar, 'timeZone' | 'week'>): Promise<Priority[]> {
  requireAdmin(ctx);
  const policies = policiesOf(input);
  const { calendar } = await loadSlaConfig(ctx.actor);
  return orderProblems(policies, week ? { ...calendar, ...week } : calendar);
}

const percent = z.preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(SLA_TARGET_MIN).max(100));
const targetsInput = z.strictObject({ firstResponse: percent, resolution: percent });
export type SlaTargets = z.infer<typeof targetsInput>;

/** Цели "в срок" в процентах (план ST1, Б4; план HDR2, 1.2). С ними сравнивает сводка пилота. Читает система. */
export async function slaTargets(): Promise<SlaTargets> {
  const values = await readSettings([FIRST_RESPONSE_TARGET_SETTING, RESOLUTION_TARGET_SETTING]);
  return {
    firstResponse: percent.safeParse(values.get(FIRST_RESPONSE_TARGET_SETTING)).data ?? FIRST_RESPONSE_TARGET_DEFAULT,
    resolution: percent.safeParse(values.get(RESOLUTION_TARGET_SETTING)).data ?? RESOLUTION_TARGET_DEFAULT,
  };
}

/**
 * Сроки четырёх приоритетов с проверкой порядка: срок первого ответа не позже срока решения (оба от понедельника
 * 08:00). Нарушение: ошибка sla_order с приоритетами в fields, ничего не записано. Права и запись в модуле hdr.
 * targets: цели "в срок" той же формы; негодная цель называется в fields (targets.resolution) до записи сроков.
 */
export async function saveSlaSettings(ctx: StaffContext, input: unknown, targets?: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const policies = policiesOf(input);
  const goals = targets === undefined ? null : targetsInput.safeParse(targets);
  if (goals && !goals.success) throw new HdtError('invalid_input', { fields: [...new Set(goals.error.issues.map((issue) => `targets.${issue.path.join('.')}`))] });
  const problems = orderProblems(policies, (await loadSlaConfig(ctx.actor)).calendar);
  if (problems.length > 0) throw new HdtError('sla_order', { fields: problems });
  await saveSlaPolicies(ctx, input);
  if (goals)
    await withActor(ctx.actor, async (tx) => {
      await writeSettingTx(tx, FIRST_RESPONSE_TARGET_SETTING, goals.data.firstResponse);
      await writeSettingTx(tx, RESOLUTION_TARGET_SETTING, goals.data.resolution);
    });
}

/**
 * Сроки одной категории клиента с той же проверкой порядка (план HDR2, 1.1): режим отсчёта берётся у общего срока
 * приоритета. invalid_input и sla_order называют приоритеты в fields.
 */
export async function saveCategorySettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  try {
    const { targets } = parseSlaCategory(input);
    const { policies, calendar } = await loadSlaConfig(ctx.actor);
    const problems = PRIORITIES.filter((priority) => targets[priority] !== null && firstAfterResolution({ ...policies[priority], ...targets[priority] }, calendar));
    if (problems.length > 0) throw new HdtError('sla_order', { fields: problems });
    await saveSlaCategory(ctx, input);
  } catch (error) {
    if (isHdrError(error) && error.code === 'invalid_input') throw new HdtError('invalid_input', { fields: error.fields });
    throw error;
  }
}
