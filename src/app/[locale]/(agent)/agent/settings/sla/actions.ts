'use server';

import { refresh, revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdrError, parseHolidays, saveCalendar, saveHolidays } from '@/modules/hdr/api';
import { isHdtError, previewSla, saveSlaSettings, saveTimings, type SlaPreview } from '@/modules/hdt/api';
import { previewSlaRecalc, requestSlaRecalc } from '@/modules/hdt/api/sla-recalc';
import { saveCategorySettings } from '@/modules/hdt/api/sla-settings';
import { saveLineTimings } from '@/modules/hdt/api/timings';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { PRIORITIES, type PriorityKey } from './editor';

// Действия раздела "Сроки и рабочее время" (FR-SLA-01, FR-SLA-12; план UX3, решение 0316; план HDR2, 1.1). Права и
// значения проверяют модули hdr и hdt. Отказ всегда возвращается в форму: введённое остаётся, ошибка стоит у поля.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();


/** Введённые значения одного приоритета: остаются в полях после ошибки. */
export type PolicyValues = { hours: string; minutes: string; resolution: string; kind: 'minutes' | 'days'; clock: 'business' | '24x7' };
export type TargetsValues = { firstResponse: string; resolution: string };
export type PoliciesFormState = {
  values?: Record<PriorityKey, PolicyValues>;
  /** Ошибка у поля "Первый ответ" приоритета. */
  fieldErrors?: Partial<Record<PriorityKey, string>>;
  /** Ошибка у срока решения приоритета. */
  resolutionErrors?: Partial<Record<PriorityKey, string>>;
  /** Цели "в срок": введённое и ошибка у поля. */
  targets?: TargetsValues;
  targetErrors?: Partial<Record<keyof TargetsValues, string>>;
  error?: string;
  reauth?: boolean;
  saved?: number;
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

/** Пределы схемы срока приоритета (hdr, policyFields): какое из двух полей не принято. */
const FIRST_MAX = 7 * 24 * 60;
const RESOLUTION_MAX = { minutes: 60 * 24 * 60, days: 60 } as const;
const between = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max;

/** Сроки четырёх приоритетов одной кнопкой (аудит удобства, С7): ошибка порядка сроков у поля приоритета. */
export async function saveSlaPoliciesAction(_previous: PoliciesFormState, form: FormData): Promise<PoliciesFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent.settings.sla');
  const values = valuesOf(form);
  const targets: TargetsValues = { firstResponse: text(form, 'targets.firstResponse'), resolution: text(form, 'targets.resolution') };
  try {
    await saveSlaSettings(staff, policiesInput(values), targets);
  } catch (error) {
    if (!isHdtError(error) && !isHdrError(error)) throw error;
    if (error.code === 'sla_order' && isHdtError(error)) {
      const fieldErrors = Object.fromEntries((error.fields ?? []).map((p) => [p, t('errors.sla_order')]));
      return { values, targets, fieldErrors, error: t('numbers.invalid') };
    }
    const wrong = isHdtError(error) ? (['firstResponse', 'resolution'] as const).filter((key) => error.fields?.includes(`targets.${key}`)) : [];
    if (wrong.length > 0) return { values, targets, targetErrors: Object.fromEntries(wrong.map((key) => [key, t('targets.error')])), error: t('numbers.invalid') };
    if (error.code === 'invalid_input' && isHdtError(error)) {
      const named = PRIORITIES.filter((p) => error.fields?.includes(p));
      const first = named.filter((p) => !between(whole(values[p].hours) * 60 + whole(values[p].minutes), FIRST_MAX));
      const resolution = named.filter((p) => !between(whole(values[p].resolution), RESOLUTION_MAX[values[p].kind]));
      if (first.length + resolution.length > 0)
        return {
          values,
          targets,
          error: t('numbers.invalid'),
          fieldErrors: Object.fromEntries(first.map((p) => [p, t('errors.firstRange')])),
          resolutionErrors: Object.fromEntries(resolution.map((p) => [p, t('numbers.range', { min: 1, max: RESOLUTION_MAX[values[p].kind] })])),
        };
    }
    if (error.code === 'stale_session') return { values, targets, error: t('errors.stale_session'), reauth: true };
    return { values, targets, error: t(error.code === 'forbidden' ? 'errors.forbidden' : 'errors.invalid_input') };
  }
  revalidatePath('/' + await getLocale() + '/agent/settings/sla');
  return { values, targets, saved: Date.now() };
}

/** Предпросмотр сроков по введённым значениям: ничего не записывает. Неверные значения: пусто. */
export async function previewSlaAction(input: { createdAt: string; values: Record<PriorityKey, PolicyValues>; category: string }): Promise<SlaPreview | null> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    return await previewSla(staff, { createdAt: input.createdAt, policies: policiesInput(input.values), category: input.category || null });
  } catch (error) {
    if (isHdtError(error)) return null;
    throw error;
  }
}

/** Ошибка сохранения графика: сами часы держит редактор недели, они остаются на экране. */
export type CalendarFormState = { error?: string; reauth?: boolean };

/** Часовой пояс и график недели: у рабочего дня отмечен флажок и заданы время начала и конца. */
export async function saveCalendarAction(_previous: CalendarFormState, form: FormData): Promise<CalendarFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, form.get(`on${day}`) === 'on' ? [text(form, `from${day}`), text(form, `to${day}`)] : null]));
  try {
    await saveCalendar(staff, { timeZone: text(form, 'timeZone'), week });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    return refusal(error.code);
  }
  redirect(`/${await getLocale()}/agent/settings/sla?tab=calendar&done=calendar`);
}

/** Общий отказ словами: не хватает прав, вход устарел или значения негодны. */
async function refusal(code: string): Promise<{ error: string; reauth?: boolean }> {
  const t = await getTranslations('agent.settings.sla.errors');
  return { error: t(code === 'stale_session' || code === 'forbidden' ? code : 'invalid_input'), ...(code === 'stale_session' ? { reauth: true } : {}) };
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
  redirect(`/${await getLocale()}/agent/settings/sla?tab=calendar&done=holidays`);
}

// --- Числовые сроки: вкладки "Линии и каналы" и "Напоминания и автозакрытие" ---

export type NumbersFormState = { values?: Record<string, string>; fields?: string[]; error?: string; reauth?: boolean; saved?: number };

async function saveNumbers(form: FormData, save: (staff: StaffContext) => Promise<void>): Promise<NumbersFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    await save(staff);
  } catch (error) {
    if (!isHdtError(error)) throw error;
    const values = Object.fromEntries([...form].filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !entry[0].startsWith('$')));
    const t = await getTranslations('agent.settings.sla');
    if (error.code === 'invalid_input') return { values, fields: [...(error.fields ?? [])], error: t('numbers.invalid') };
    return { values, ...(await refusal(error.code)) };
  }
  refresh();
  return { saved: Date.now() };
}

/** Сроки второй линии, продаж, живого чата, перезвона и "Неопознанных", мини-игра ожидания. */
export async function saveLineTimingsAction(_previous: NumbersFormState, form: FormData): Promise<NumbersFormState> {
  return saveNumbers(form, (staff) =>
    saveLineTimings(staff, {
      pickup: Object.fromEntries(PRIORITIES.map((p) => [p, text(form, `pickup.${p}`)])),
      sales: text(form, 'sales'),
      live: text(form, 'live'),
      callback: text(form, 'callback'),
      unidentified: text(form, 'unidentified'),
      waitGame: { enabled: form.get('waitGame.enabled') === 'on', seconds: text(form, 'waitGame.seconds') },
    }),
  );
}

/** Сроки напоминаний и автозакрытия (решение 24 вехи M4). */
export async function saveTimingsAction(_previous: NumbersFormState, form: FormData): Promise<NumbersFormState> {
  return saveNumbers(form, (staff) =>
    saveTimings(staff, {
      ...Object.fromEntries((['waitingReminderDays', 'autocloseResolvedDays', 'autocloseWaitingDays', 'updateIntervalDays'] as const).map((key) => [key, text(form, key)])),
      notifySoon: form.get('notifySoon') === 'on',
    }),
  );
}

// --- Сроки по категории клиента (план SQ1, решение 0424) ---

export type TargetValues = { hours: string; minutes: string; resolution: string; kind: 'minutes' | 'days' };
export type CategoryValues = Record<PriorityKey, TargetValues>;
export type CategoryFormState = { values?: CategoryValues; fieldErrors?: Partial<Record<PriorityKey, string>>; error?: string; reauth?: boolean; saved?: number };

/** Пустой приоритет: общий срок. Заполнено только одно из двух: модуль отклонит и назовёт приоритет. */
export async function saveSlaCategoryAction(_previous: CategoryFormState, form: FormData): Promise<CategoryFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const values = Object.fromEntries(
    PRIORITIES.map((p) => [p, { hours: text(form, `${p}.hours`), minutes: text(form, `${p}.minutes`), resolution: text(form, `${p}.resolution`), kind: text(form, `${p}.kind`) === 'days' ? 'days' : 'minutes' }]),
  ) as CategoryValues;
  const target = (v: TargetValues): Record<string, unknown> | null => {
    const given = v.hours !== '' || v.minutes !== '';
    if (!given && v.resolution === '') return null;
    const first = whole(v.hours) * 60 + whole(v.minutes);
    return { firstResponseMinutes: !given || Number.isNaN(first) ? 'x' : first, ...(v.resolution === '' ? {} : v.kind === 'days' ? { resolutionDays: v.resolution } : { resolutionMinutes: v.resolution }) };
  };
  try {
    await saveCategorySettings(staff, { category: text(form, 'category'), ...Object.fromEntries(PRIORITIES.map((p) => [p, target(values[p])])) });
  } catch (error) {
    if (!isHdtError(error) && !isHdrError(error)) throw error;
    const wrong = PRIORITIES.filter((p) => error.fields?.includes(p));
    if (wrong.length > 0) {
      const t = await getTranslations('agent.settings.sla');
      const message = error.code === 'sla_order' ? t('errors.sla_order') : t('categories.both');
      return { values, error: t('categories.refused'), fieldErrors: Object.fromEntries(wrong.map((p) => [p, message])) };
    }
    return { values, ...(await refusal(error.code)) };
  }
  refresh();
  return { saved: Date.now() };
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
