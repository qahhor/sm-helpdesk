import 'server-only';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import type { ClientContext } from '@/modules/hdu/api';
import { type ReturnDay, returnDayIn, staffReturn } from '../sla';

export { returnDayIn };

// Модуль hdt, слой api: текст "чего ждать" вне рабочего времени (UX-C-04; план U1, решение 10; решение 0302). График
// работы сотрудников берётся из настроек сроков (рабочий календарь раздела 7.4), читает его актор клиента. Входа из
// запроса нет: только актор и время сервера.

export type SupportReturn = { day: ReturnDay; at: string; timeZone: string } | null;

/** Группа дней недели с одинаковыми часами работы: дни 0-6 (0 воскресенье), время календаря поддержки. */
export type SupportHours = { days: number[]; from: string; to: string }[];

/** Неделя с понедельника; дни подряд с одинаковыми часами одной группой, выходной разрывает группу (UX6, К12). */
export function groupWeek(week: Record<0 | 1 | 2 | 3 | 4 | 5 | 6, [string, string] | null>): SupportHours {
  const groups: SupportHours = [];
  let open: SupportHours[number] | null = null;
  for (const day of [1, 2, 3, 4, 5, 6, 0] as const) {
    const hours = week[day];
    if (!hours) {
      open = null;
      continue;
    }
    if (open && open.from === hours[0] && open.to === hours[1]) open.days.push(day);
    else {
      open = { days: [day], from: hours[0], to: hours[1] };
      groups.push(open);
    }
  }
  return groups;
}

/** Часы работы сотрудников из календаря сроков (UX6, К12, решение 0319): строку часов собирает страница. */
export async function supportHours(ctx: Pick<ClientContext, 'actor'>): Promise<SupportHours> {
  return groupWeek((await loadSlaConfigForRequest(ctx.actor)).calendar.week);
}

/** Сейчас рабочее время: null. Иначе когда сотрудник начнёт работу: день относительно сейчас, момент и часовой пояс. */
export async function supportReturn(ctx: Pick<ClientContext, 'actor'>, now: Date = new Date()): Promise<SupportReturn> {
  const config = await loadSlaConfigForRequest(ctx.actor);
  const found = staffReturn(now, config.calendar);
  return found ? { day: found.day, at: found.at.toISOString(), timeZone: config.calendar.timeZone } : null;
}
