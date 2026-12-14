import 'server-only';
import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { isHdrError, loadSlaConfig, parseSlaPolicies, type Priority, saveSlaPolicies, type SlaCalendar, type SlaPolicy } from '@/modules/hdr/api';
import type { StaffContext } from '@/modules/hdu/api';
import { FRESH_SIGN_IN_SEC, isFresh } from '@/modules/hdu/api/session';
import { HdtError } from '../error';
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
const previewInput = z.strictObject({ createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), policies: noProtoKeys(z.unknown()) });

function requireAdmin(ctx: StaffContext): void {
  if (ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
}

/** Ошибку схемы модуля hdr показываем кодом модуля hdt: страница знает один набор кодов. */
function policiesOf(input: unknown): Record<Priority, SlaPolicy> {
  try {
    return parseSlaPolicies(input);
  } catch (error) {
    if (isHdrError(error)) throw new HdtError('invalid_input');
    throw error;
  }
}

/** Приоритеты, у которых срок первого ответа позже срока решения по календарю поддержки. */
function orderProblems(policies: Record<Priority, SlaPolicy>, calendar: Awaited<ReturnType<typeof loadSlaConfig>>['calendar']): Priority[] {
  return PRIORITIES.filter((priority) => firstAfterResolution(policies[priority], calendar));
}

/**
 * Предпросмотр сроков по несохранённым значениям четырёх приоритетов и сохранённому календарю: что получит обращение,
 * созданное в указанные местные дату и время. Ничего не записывает. Только администратор.
 */
export async function previewSla(ctx: StaffContext, input: unknown): Promise<SlaPreview> {
  requireAdmin(ctx);
  const parsed = previewInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const policies = policiesOf(parsed.data.policies);
  const { calendar } = await loadSlaConfig(ctx.actor);
  let createdOn: Date;
  try {
    createdOn = zonedToDate(parsed.data.createdAt, calendar.timeZone);
  } catch {
    throw new HdtError('invalid_input');
  }
  const priorities = Object.fromEntries(
    PRIORITIES.map((priority) => {
      const due = policyDue(createdOn, policies[priority], calendar);
      return [priority, { firstResponse: due.firstResponse.toISOString(), resolution: due.resolution.toISOString(), firstAfterResolution: firstAfterResolution(policies[priority], calendar) }];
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

/**
 * Сроки четырёх приоритетов с проверкой порядка: срок первого ответа не позже срока решения (оба от понедельника
 * 08:00). Нарушение: ошибка sla_order с приоритетами в fields, ничего не записано. Права и запись в модуле hdr.
 */
export async function saveSlaSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
  const policies = policiesOf(input);
  const problems = orderProblems(policies, (await loadSlaConfig(ctx.actor)).calendar);
  if (problems.length > 0) throw new HdtError('sla_order', { fields: problems });
  await saveSlaPolicies(ctx, input);
}
