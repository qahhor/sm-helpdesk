// Модуль hdr, слой util: чистые функции без обращения к базе (docs/naming.md, раздел 5).

const MARKER = /^(?:[-*•]\s+|\[[ xX]?\]\s*|\d{1,3}[.)]\s+)/;

/** Пункты памятки первой линии (FR-LINE-10): строки текста без маркеров списка и флажков, пустые пропущены. */
export function playbookItems(body: string): string[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim().replace(MARKER, '').trim())
    .filter((line) => line.length > 0);
}

/** Роли, которые ведут памятки первой линии (FR-LINE-10, 10.5). */
export const PLAYBOOK_KEEPERS = ['agent_l2', 'care', 'admin'] as const;

/**
 * Ведёт ли сотрудник памятки первой линии: вторая линия, Customer Care, администратор и руководитель линии (ТЗ, роль
 * "Руководитель линии"; план HDR1, Б3, решение 0542). С вехи K4 памятки стали регламентами базы знаний: привязку
 * регламента всё равно проверяет уровень 4 в пространстве статьи (решение 0237).
 */
export function canKeepPlaybooks(staff: { staffRole: string; isLead: boolean }): boolean {
  return staff.isLead || (PLAYBOOK_KEEPERS as readonly string[]).includes(staff.staffRole);
}

/** Код шаблона после "/": латинские буквы, цифры и дефис, с буквы или цифры, до 40 знаков (FR-AG-06). */
export const SHORTCUT_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

// Поиск по "/" нужен и полю ответа в браузере: общие функции лежат в src/lib/templates.ts.
export { filterTemplates, searchTemplates, slashQuery } from '@/lib/templates';

/** Текст шаблона на языке обращения; перевода нет: русский и отметка для агента (FR-AG-06). */
export function renderTemplate(template: { body: Record<string, string | undefined> }, locale: string): { text: string; fallback: boolean } {
  const own = template.body[locale];
  if (own) return { text: own, fallback: false };
  return { text: template.body.ru ?? '', fallback: true };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DOTTED_DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
/** Часы особого дня: ЧЧ:ММ-ЧЧ:ММ с ведущими нулями. */
const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
/** Похоже на часы, но не по образцу (9:00-17:00, 09:00-25:00): ошибка строки, а не название дня. */
const HOURS_LIKE = /^\d{1,2}:\d/;
/** Название праздника или особого дня, знаков (ограничение модуля, решение 0316). */
export const DAY_NAME_MAX = 80;

export type ParsedHolidays = { ok: true; dates: string[]; special: Record<string, [string, string]>; names: Record<string, string> } | { ok: false; line: number };

/**
 * Праздники и особые дни года вставкой списка (решение 25 вехи M4; решение 0316, аудит удобства С6 и С9): дата
 * ГГГГ-ММ-ДД или ДД.ММ.ГГГГ через строку, запятую или точку с запятой. Одна дата: праздник. Дата и часы
 * "ЧЧ:ММ-ЧЧ:ММ": особый день (перенос выходного или сокращённый день) с этими часами работы. Текст после даты и часов:
 * название дня. Дата другого года, несуществующая дата, не дата, неверные часы, одна дата и праздником, и особым днём,
 * особый день дважды, название длиннее 80 знаков: ошибка с номером строки, ничего не принимается. Повторы праздника
 * убираются, даты по порядку.
 */
export function parseHolidays(text: string, year: number): ParsedHolidays {
  const dates = new Set<string>();
  const special: Record<string, [string, string]> = {};
  const names: Record<string, string> = {};
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    for (const part of line.split(/[,;]/)) {
      const item = part.trim();
      if (!item) continue;
      const fail = { ok: false as const, line: index + 1 };
      const tokens = item.split(/\s+/);
      const token = tokens[0] ?? '';
      const iso = ISO_DATE.exec(token);
      const dotted = DOTTED_DATE.exec(token);
      const date = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : dotted ? `${dotted[3]}-${dotted[2]}-${dotted[1]}` : null;
      const parsed = date === null ? Number.NaN : Date.parse(`${date}T00:00:00Z`);
      const real = date !== null && !Number.isNaN(parsed) && new Date(parsed).toISOString().startsWith(date);
      if (!date || !real || !date.startsWith(`${year}-`)) return fail;
      let rest = tokens.slice(1);
      const hours = HOURS.exec(rest[0] ?? '');
      if (hours) {
        const from = `${hours[1]}:${hours[2]}`;
        const to = `${hours[3]}:${hours[4]}`;
        if (from >= to || dates.has(date) || special[date]) return fail;
        special[date] = [from, to];
        rest = rest.slice(1);
      } else {
        if (HOURS_LIKE.test(rest[0] ?? '') || special[date]) return fail;
        dates.add(date);
      }
      const name = rest.join(' ').trim();
      if (name.length > DAY_NAME_MAX) return fail;
      if (name) names[date] = name;
    }
  }
  return { ok: true, dates: [...dates].sort(), special, names };
}
