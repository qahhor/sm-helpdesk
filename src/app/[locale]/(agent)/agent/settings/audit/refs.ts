import { formatTicketRef } from '@/lib/ticket-ref';
import { ideaRef } from '@/modules/hdi/api/constants';
import { problemRef } from '@/modules/hdp/api';

// Номера объектов в строках журнала аудита (UX7, решение 3 плана, А4): "Обращение SUP-1234" вместо идентификатора.
// Номера подбирают модули объектов под актором сотрудника (RLS), один запрос на вид объекта для всей страницы. Модуль
// пользователей (hdu), который добавляет к строкам имена, по слоям не видит обращений, знаний, идей и проблем, поэтому
// номера собирает страница. Вид объекта без номера остаётся с идентификатором.

export type NumberKind = 'ticket' | 'article' | 'idea' | 'problem';
export type NumberLookup = (ids: string[]) => Promise<Map<string, number>>;

const KIND_OF_TYPE: Readonly<Record<string, NumberKind>> = { ticket: 'ticket', solution: 'article', article: 'article', idea: 'idea', problem: 'problem' };
const FORMAT: Readonly<Record<NumberKind, (number: number) => string>> = { ticket: formatTicketRef, article: String, idea: ideaRef, problem: problemRef };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ключ номера в ответе auditObjectRefs. */
export const refKey = (objectType: string, objectId: string): string => `${objectType}:${objectId}`;

/** Номера объектов строк журнала для показа по ключу refKey. Объекта, которого сотруднику не видно, в ответе нет. */
export async function auditObjectRefs(
  rows: readonly { objectType: string; objectId: string | null }[],
  lookups: Readonly<Record<NumberKind, NumberLookup>>,
): Promise<Map<string, string>> {
  const idsByKind = new Map<NumberKind, Set<string>>();
  for (const row of rows) {
    const kind = KIND_OF_TYPE[row.objectType];
    if (!kind || !row.objectId || !UUID.test(row.objectId)) continue;
    idsByKind.set(kind, (idsByKind.get(kind) ?? new Set()).add(row.objectId));
  }
  const numbers = new Map(await Promise.all([...idsByKind].map(async ([kind, ids]) => [kind, await lookups[kind]([...ids])] as const)));
  const refs = new Map<string, string>();
  for (const row of rows) {
    const kind = KIND_OF_TYPE[row.objectType];
    const number = kind && row.objectId ? numbers.get(kind)?.get(row.objectId) : undefined;
    if (kind && row.objectId && number !== undefined) refs.set(refKey(row.objectType, row.objectId), FORMAT[kind](number));
  }
  return refs;
}
