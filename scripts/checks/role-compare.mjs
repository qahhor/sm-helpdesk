// Права сотрудника проверяются по имени разрешения (can, permissionGuard, adminGuards из src/modules/hdc/api), а не
// сравнением роли в месте использования (план HDC2, 1.3; решение 0659). Строка, где staffRole сравнивается с названием
// роли, это нарушение. Прежние места перечислены в role-compare-allowed.json с их числом: число только уменьшается.

const SCOPE = /^src\/(?!modules\/hdc\/).*\.tsx?$/;
const COMPARE = /staffRole\s*(?:===|!==)\s*['"][a-z_0-9]+['"]|\[[^\]]*['"](?:admin|care|product|sales|agent_l1|agent_l2)['"][^\]]*\]\s*\.includes\([^)]*staffRole/g;

/** @param {string} path @param {string} text @returns {number[]} номера строк */
export function roleCompareLines(path, text) {
  if (!SCOPE.test(path)) return [];
  return text.split('\n').flatMap((line, index) => (/^\s*(?:\/\/|\*|\/\*)/.test(line) ? [] : [...line.matchAll(COMPARE)].map(() => index + 1)));
}

/**
 * @param {ReadonlyMap<string, number[]>} found строки сравнений по файлам
 * @param {Record<string, number>} allowed
 * @returns {string[]}
 */
export function roleCompareViolations(found, allowed) {
  const out = [];
  for (const [path, lines] of found) {
    const limit = allowed[path] ?? 0;
    if (lines.length > limit) out.push(`${path}: сравнений роли ${lines.length}, разрешено ${limit} (строки ${lines.join(', ')}). Проверяйте разрешение: can(ctx, '...') из src/modules/hdc/api`);
  }
  for (const [path, limit] of Object.entries(allowed)) {
    const now = found.get(path)?.length ?? 0;
    if (now < limit) out.push(`${path}: сравнений роли ${now}, разрешено ${limit}. Уменьшите число в scripts/checks/role-compare-allowed.json`);
  }
  return out;
}
