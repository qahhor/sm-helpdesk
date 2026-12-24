import 'server-only';
import { and, desc, eq, inArray, isNotNull, ne, or } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { containsText } from '@/db/contains';
import { searchText } from '@/db/search';
import { devTaskLinks, devTasks } from '../schema';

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

// Внутренние ссылки выпуска существуют и после закрытия задачи. Отменённые не предлагаем по версии.
export function releaseTaskRefsTx(tx: Tx, word: string) {
  return tx.select({ id: devTasks.devTaskId }).from(devTasks).where(containsText(devTasks.externalId, word));
}

export async function releaseTasksTx(tx: Tx, input: { ids: string[] } | { version: string } | { words: string[] }) {
  if ('ids' in input && !input.ids.length) return [];
  const match = 'ids' in input ? inArray(devTasks.devTaskId, input.ids)
    : 'version' in input ? and(eq(devTasks.version, input.version), ne(devTasks.status, 'cancelled'))
    : and(...input.words.map(word => or(containsText(devTasks.externalId, word), searchText(devTasks.title, word))));
  return tx.select({ id: devTasks.devTaskId, ref: devTasks.externalId, title: devTasks.title, version: devTasks.version, status: devTasks.status })
    .from(devTasks).where(match).orderBy(desc(devTasks.modifiedOn), desc(devTasks.devTaskId)).limit('ids' in input ? input.ids.length : 10);
}

export async function releaseTicketIdsTx(tx: Tx, taskId: string) {
  const rows = await tx.select({ id: devTaskLinks.ticketId }).from(devTaskLinks)
    .innerJoin(devTasks, eq(devTasks.devTaskId, devTaskLinks.devTaskId))
    .where(and(eq(devTaskLinks.devTaskId, taskId), isNotNull(devTaskLinks.ticketId)))
    .orderBy(desc(devTaskLinks.linkId)).limit(100);
  return rows.flatMap(row => row.id ? [row.id] : []);
}
