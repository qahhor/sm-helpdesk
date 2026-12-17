import 'server-only';
import type { z } from 'zod';
import { logEvent } from '@/lib/log';

// Модуль hdk, слой api: данные задачи очереди (план HDK2, К23). Неверные данные не исправит повтор: задача не бросает
// ZodError (очередь повторила бы её три раза), а пишет событие kb.job_invalid без самих данных и выходит.

/** Данные задачи по схеме или null с событием kb.job_invalid (только имя очереди). */
export function jobInputOrNull<T>(schema: z.ZodType<T>, data: unknown, job: string): T | null {
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  logEvent('warn', 'kb.job_invalid', { job });
  return null;
}
