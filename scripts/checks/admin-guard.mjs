// Проверка администратора и свежего входа одна на все модули: adminGuards в src/modules/hdc/staff-session.ts (план HDC2,
// 0.3; решение 0656). До неё было 15 копий requireAdmin и 7 копий requireFreshAdmin, и они расходились: часть не
// проверяла вид актора, часть падала на пустом контексте. Своя функция с таким именем в модуле это нарушение.

const SCOPE = /^src\/modules\/(?!hdc\/staff-session\.ts$).*\.tsx?$/;
const COPY = /^\s*(?:export\s+)?(?:(?:async\s+)?function\s+(requireAdmin|requireFreshAdmin)\b|const\s+(requireAdmin|requireFreshAdmin)\b)/;

/** Файлы со своей копией, которые ещё не переведены. Список только сокращается. */
export const ADMIN_GUARD_ALLOWED = new Set([
  // Модуль hdk занят параллельной работой (план HDK3), перевод отдельным шагом.
  'src/modules/hdk/api/publish.ts',
  'src/modules/hdk/api/search-settings.ts',
]);

/** @param {string} text @returns {{ line: number; name: string }[]} */
function copiesIn(text) {
  return text.split('\n').flatMap((line, index) => {
    const match = COPY.exec(line);
    return match ? [{ line: index + 1, name: match[1] ?? match[2] ?? '' }] : [];
  });
}

/**
 * @param {string} path
 * @param {string} text
 * @returns {{ line: number; rule: string }[]}
 */
export function findAdminGuardCopies(path, text) {
  if (!SCOPE.test(path) || ADMIN_GUARD_ALLOWED.has(path)) return [];
  return copiesIn(text).map(({ line, name }) => ({ line, rule: `admin-guard: своя копия ${name}, возьмите её из adminGuards (src/modules/hdc/api)` }));
}

/**
 * Исключения, которые больше не нужны: файла нет или копии в нём уже нет.
 * @param {(path: string) => string | null | undefined} read
 * @returns {string[]}
 */
export function staleAdminGuardAllowances(read) {
  return [...ADMIN_GUARD_ALLOWED].filter((path) => copiesIn(read(path) ?? '').length === 0);
}
