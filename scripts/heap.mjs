// Предел кучи V8 для проверки типов. Проект вместе с тестами это больше 6000 файлов, холодный проход tsc занимает
// 4,3 ГБ, а обычный предел около 4 ГБ: без кеша tsconfig.tsbuildinfo проверка падала с "heap out of memory".
// Предел это потолок, а не занятая память: при тёплом кеше проход занимает столько же, сколько раньше.

/** Потолок кучи для tsc и для проверки типов внутри next build, МБ. */
export const TYPECHECK_HEAP_MB = 8192;

/**
 * NODE_OPTIONS с пределом кучи. Предел, заданный снаружи, остаётся как есть.
 * @param {string | undefined} options
 * @returns {string}
 */
export function withHeapLimit(options) {
  const current = (options ?? '').trim();
  if (/--max[-_]old[-_]space[-_]size/.test(current)) return current;
  return `${current} --max-old-space-size=${TYPECHECK_HEAP_MB}`.trim();
}
