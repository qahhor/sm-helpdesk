'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdrError, parseHolidays, saveCalendar, saveHolidays, saveSlaCategory } from '@/modules/hdr/api';
import { isHdtError, previewSla, savePickup, saveSalesSla, saveSlaSettings, saveTimings, saveWaitGame, type SlaPreview } from '@/modules/hdt/api';
import { previewSlaRecalc, requestSlaRecalc } from '@/modules/hdt/api/sla-recalc';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';

// Действия раздела "Сроки и рабочее время" (FR-SLA-01, FR-SLA-12; план UX3, решение 0316). Права и значения проверяют
// модули hdr и hdt. Сроки приоритетов возвращают ошибку у поля в форму, остальные формы показывают итог кодом в адресе.

async function run(action: (staff: StaffContext) => Promise<void>, done: string): Promise<never> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = `/${await getLocale()}/agent/settings/sla`;
  try {
    await action(staff);
  } catch (error) {
    // Сроки "взять в работу" и напоминаний хранит модуль обращений: его ошибки показываются теми же кодами.
    if (!isHdrError(error) && !isHdtError(error)) throw error;
    redirect(`${page}?error=${error.code}`);
  }
  redirect(`${page}?done=${done}`);
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

const PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
type PriorityKey = (typeof PRIORITIES)[number];

/** Введённые значения одного приоритета: остаются в полях после ошибки. */
export type PolicyValues = { hours: string; minutes: string; resolution: string; kind: 'minutes' | 'days'; clock: 'business' | '24x7' };
export type PoliciesFormState = {
  values?: Record<PriorityKey, PolicyValues>;
  /** Ошибка у поля "Первый ответ" приоритета. */
  fieldErrors?: Partial<Record<PriorityKey, string>>;
  error?: string;
  reauth?: boolean;
  saved?: boolean;
};

function valuesOf(form: FormData): Record<PriorityKey, PolicyValues> {
  return Object.fromEntries(
    PRIORITIES.map((p) => [
      p,
      {
        hours: text(form, `${p}.hours`),
        minutes: text(form, `${p}.minutes`),
        resolution: text(form, `${p}.resolution`),
        kind: text(form, `${p}.kind`) === 'days' ? 'days' : 'minutes',
        clock: text(form, `${p}.clock`) === '24x7' ? '24x7' : 'business',
      },
    ]),
  ) as Record<PriorityKey, PolicyValues>;
}

/** Целое неотрицательное число из поля или NaN: пустое поле минут значит 0, пустые часы тоже. */
const whole = (value: string) => (value === '' ? 0 : /^\d{1,6}$/.test(value) ? Number(value) : Number.NaN);

/** Значения формы в вид модуля: первый ответ часами и минутами в минуты, решение в минутах или рабочих днях. */
function policiesInput(values: Record<PriorityKey, PolicyValues>): Record<PriorityKey, Record<string, unknown>> {
  const policy = (v: PolicyValues): Record<string, unknown> => {
    const first = whole(v.hours) * 60 + whole(v.minutes);
    // Не число в часах или минутах: строка, которую схема модуля отклонит.
    return { firstResponseMinutes: Number.isNaN(first) ? 'x' : first, clock: v.clock, ...(v.kind === 'days' ? { resolutionDays: v.resolution } : { resolutionMinutes: v.resolution }) };
  };
  return { p1: policy(values.p1), p2: policy(values.p2), p3: policy(values.p3), p4: policy(values.p4) };
}

/** Сроки четырёх приоритетов одной кнопкой (аудит удобства, С7): ошибка порядка сроков у поля приоритета. */
export async function saveSlaPoliciesAction(_previous: PoliciesFormState, form: FormData): Promise<PoliciesFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent.settings.sla');
  const values = valuesOf(form);
  try {
    await saveSlaSettings(staff, policiesInput(values));
  } catch (error) {
    if (!isHdtError(error) && !isHdrError(error)) throw error;
    if (error.code === 'sla_order' && isHdtError(error)) {
      const fieldErrors = Object.fromEntries((error.fields ?? []).map((p) => [p, t('errors.sla_order')]));
      return { values, fieldErrors };
    }
    if (error.code === 'stale_session') return { values, error: t('errors.stale_session'), reauth: true };
    return { values, error: t(error.code === 'forbidden' ? 'errors.forbidden' : 'errors.invalid_input') };
  }
  revalidatePath('/' + await getLocale() + '/agent/settings/sla');
  return { values, saved: true };
}

/** Предпросмотр сроков по введённым значениям: ничего не записывает. Неверные значения: пусто. */
export async function previewSlaAction(input: { createdAt: string; values: Record<PriorityKey, PolicyValues> }): Promise<SlaPreview | null> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    return await previewSla(staff, { createdAt: input.createdAt, policies: policiesInput(input.values) });
  } catch (error) {
    if (isHdtError(error)) return null;
    throw error;
  }
}

/** Часовой пояс и график недели: у рабочего дня отмечен флажок и заданы время начала и конца. */
export async function saveCalendarAction(form: FormData): Promise<void> {
  await run(async (staff) => {
    const week = Object.fromEntries(
      [0, 1, 2, 3, 4, 5, 6].map((day) => [day, form.get(`on${day}`) === 'on' ? [text(form, `from${day}`), text(form, `to${day}`)] : null]),
    );
    await saveCalendar(staff, { timeZone: text(form, 'timeZone'), week });
  }, 'calendar');
}

/** Форма праздников года: вставленный список и ошибка остаются в форме (план HDR1, Б). */
export type HolidaysFormState = { text?: string; error?: string; reauth?: boolean };

/**
 * Праздники и особые дни года вставкой списка (решение 25 вехи M4; решение 0316): дата, при особом дне часы
 * "ЧЧ:ММ-ЧЧ:ММ", затем название. Ошибочная строка называется, ничего не сохраняется, а вставленный список остаётся в
 * поле (план HDR1, Б). Удача: переход на экран с итогом.
 */
export async function saveHolidaysAction(_previous: HolidaysFormState, form: FormData): Promise<HolidaysFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent.settings.sla.errors');
  const year = Number(text(form, 'year'));
  // Браузер отправляет строки формы с CRLF. В редакторе у тех же строк разделитель LF.
  const dates = String(form.get('dates') ?? '').replace(/\r\n?/g, '\n');
  const parsed = parseHolidays(dates, year);
  if (!parsed.ok) return { text: dates, error: t('holidaysLine', { line: parsed.line }) };
  try {
    await saveHolidays(staff, { year, dates: parsed.dates, special: parsed.special, names: parsed.names });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    if (error.code === 'stale_session') return { text: dates, error: t('stale_session'), reauth: true };
    return { text: dates, error: t(error.code === 'forbidden' ? 'forbidden' : 'invalid_input') };
  }
  redirect(`/${await getLocale()}/agent/settings/sla?done=holidays`);
}

/** Срок "взять в работу" после передачи на вторую линию, рабочих минут по приоритетам (FR-LINE-06). */
export async function savePickupAction(form: FormData): Promise<void> {
  await run((staff) => savePickup(staff, { p1: text(form, 'p1'), p2: text(form, 'p2'), p3: text(form, 'p3'), p4: text(form, 'p4') }), 'pickup');
}

/** Срок первого ответа линии продаж (EXT1-5, решение 0348). */
export async function saveSalesSlaAction(form: FormData): Promise<void> {
  await run((staff) => saveSalesSla(staff, { minutes: text(form, 'minutes') }), 'sales');
}

/** Сроки напоминаний и автозакрытия (решение 24 вехи M4; с UX3 на этом экране, аудит удобства Н3). */
export async function saveTimingsAction(form: FormData): Promise<void> {
  await run(
    (staff) =>
      saveTimings(staff, {
        waitingReminderDays: text(form, 'waitingReminderDays'),
        autocloseResolvedDays: text(form, 'autocloseResolvedDays'),
        autocloseWaitingDays: text(form, 'autocloseWaitingDays'),
        updateIntervalDays: text(form, 'updateIntervalDays'),
      }),
    'timings',
  );
}

/**
 * Сроки одной категории клиента (план SQ1, решение 0424). Пустые первый ответ и решение у приоритета: общий срок.
 * Заполнено только одно из двух: схема модуля отклонит строку, итог кодом в адресе.
 */
export async function saveSlaCategoryAction(form: FormData): Promise<void> {
  const target = (p: PriorityKey): Record<string, unknown> | null => {
    const first = text(form, `${p}.first`);
    const resolution = text(form, `${p}.resolution`);
    if (first === '' && resolution === '') return null;
    return { firstResponseMinutes: first === '' ? 'x' : first, ...(text(form, `${p}.kind`) === 'days' ? { resolutionDays: resolution } : { resolutionMinutes: resolution }) };
  };
  await run((staff) => saveSlaCategory(staff, { category: text(form, 'category'), p1: target('p1'), p2: target('p2'), p3: target('p3'), p4: target('p4') }), 'category');
}

/** Мини-игра при ожидании ответа в чате (план GAME1, решение 0460): включение и порог в секундах. */
export async function saveWaitGameAction(form: FormData): Promise<void> {
  await run((staff) => saveWaitGame(staff, { enabled: form.get('enabled') === 'on', seconds: text(form, 'seconds') }), 'waitGame');
}

/** Итог проверки или запуска пересчёта строками на языке страницы. confirm: текст подтверждения, есть что пересчитывать. */
export type RecalcView = { tone: 'info' | 'success' | 'danger'; lines: string[]; confirm?: string; reauth?: boolean };

async function recalc(run: (staff: StaffContext, t: Awaited<ReturnType<typeof getTranslations<'agent.settings.sla.recalc'>>>) => Promise<RecalcView>): Promise<RecalcView> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    return await run(staff, await getTranslations('agent.settings.sla.recalc'));
  } catch (error) {
    if (!isHdtError(error)) throw error;
    const t = await getTranslations('agent.settings.sla.errors');
    return { tone: 'danger', lines: [t(error.code === 'stale_session' ? 'stale_session' : 'forbidden')], reauth: error.code === 'stale_session' };
  }
}

/** Сколько открытых обращений затронет пересчёт (план HDR2, 0.3). Ничего не меняет. */
export async function previewRecalcAction(): Promise<RecalcView> {
  return recalc(async (staff, t) => {
    const { checked, changed, late, more } = await previewSlaRecalc(staff);
    if (changed === 0 && !more) return { tone: 'success', lines: [t('nothing', { count: checked })] };
    return {
      tone: 'info',
      confirm: t('confirmText', { count: changed }) + (more ? ' ' + t('more', { count: checked }) : ''),
      lines: [t('changed', { changed, checked }), ...(late > 0 ? [t('late', { count: late })] : []), ...(more ? [t('more', { count: checked })] : [])],
    };
  });
}

export async function startRecalcAction(): Promise<RecalcView> {
  return recalc(async (staff, t) => {
    await requestSlaRecalc(staff);
    return { tone: 'success', lines: [t('started')] };
  });
}
