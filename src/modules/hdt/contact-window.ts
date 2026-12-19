import * as z from 'zod';
import { nextWorkStart, type WorkCalendar } from './sla';

const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const windowSchema = z
  .strictObject({
    zone: z
      .string()
      .max(80)
      .refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone) || zone === 'UTC'),
    from: hour,
    until: hour,
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  })
  .refine((item) => item.from < item.until && new Set(item.days).size === item.days.length);
export type CallWindow = z.infer<typeof windowSchema>;
/** Левая граница включена, правая исключена. У старых кампаний окна нет. */
export function callTime(now: Date, window?: CallWindow) {
  if (!window) return now;
  const week: WorkCalendar['week'] = { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null };
  for (const day of window.days) week[day as keyof typeof week] = [window.from, window.until];
  return nextWorkStart(now, { timeZone: window.zone, week, holidays: [] }) ?? now;
}
