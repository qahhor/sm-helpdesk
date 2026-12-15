import type { VersionState } from '@/modules/hdk/api/constants';

// Правила истории версий без отрисовки (HDK1 У1, решение 0513): проверяются без браузера.

/** "Вернуть" заменяет черновик языка текстом прежней версии: при черновике сначала вопрос, без него возврат сразу. */
export function restoreNeedsConfirm(versions: readonly { state: VersionState }[]): boolean {
  return versions.some((version) => version.state === 'draft');
}
