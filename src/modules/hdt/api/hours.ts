import 'server-only';
import { loadSlaConfig } from '@/modules/hdr/api';
import type { ClientContext } from '@/modules/hdu/api';
import { type ReturnDay, returnDayIn, staffReturn } from '../sla';

export { returnDayIn };

// Модуль hdt, слой api: текст "чего ждать" вне рабочего времени (UX-C-04; план U1, решение 10; решение 0302). График
// работы сотрудников берётся из настроек сроков (рабочий календарь раздела 7.4), читает его актор клиента. Входа из
// запроса нет: только актор и время сервера.

export type SupportReturn = { day: ReturnDay; at: string; timeZone: string } | null;

/** Сейчас рабочее время: null. Иначе когда сотрудник начнёт работу: день относительно сейчас, момент и часовой пояс. */
export async function supportReturn(ctx: Pick<ClientContext, 'actor'>, now: Date = new Date()): Promise<SupportReturn> {
  const config = await loadSlaConfig(ctx.actor);
  const found = staffReturn(now, config.calendar);
  return found ? { day: found.day, at: found.at.toISOString(), timeZone: config.calendar.timeZone } : null;
}
