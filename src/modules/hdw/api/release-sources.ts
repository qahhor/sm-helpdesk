import 'server-only';
import { and, desc, inArray, ne } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { devTasks } from '../schema';

// Модуль hdw, слой api: задачи разработки как источники заметки о выпуске для модуля знаний (hdk/api/release-ai.ts).
// Отдаёт номер и название задачи, без адреса: в адресе бывают ключи доступа. Отменённые задачи не входят.

/** Не больше этого числа задач на один выбор источников: свежие по времени изменения. */
const RELEASE_SOURCES_MAX = 100;

/** Задачи для заметки о выпуске в транзакции вызывающего. ids: только эти задачи; пустой список: ничего. */
export async function releaseTaskSourcesTx(tx: Tx, ids?: string[]) {
  if (ids && !ids.length) return [];
  return tx
    .select({ taskId: devTasks.devTaskId, ref: devTasks.externalId, title: devTasks.title })
    .from(devTasks)
    .where(and(ne(devTasks.status, 'cancelled'), ids ? inArray(devTasks.devTaskId, ids) : undefined))
    .orderBy(desc(devTasks.modifiedOn), desc(devTasks.devTaskId))
    .limit(RELEASE_SOURCES_MAX);
}
