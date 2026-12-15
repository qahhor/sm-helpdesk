// Сверка файлов бренда (план HDK1, Д13; CLAUDE.md, ТЗ 8.13): Тез и логотип берутся только из docs/brand. Каждый файл
// public/brand (тез, logo, app-icons) побайтно совпадает с файлом по тому же пути в docs/brand. Нет папки
// public/brand или она пуста: проверка проходит.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Файлы папки рекурсивно, пути через "/" от корня папки, по алфавиту.
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {string[]}
 */
function listTree(dir, prefix = '') {
  /** @type {string[]} */
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) files.push(...listTree(full, rel));
    else files.push(rel);
  }
  return files;
}

/**
 * @param {string} publicDir папка public/brand
 * @param {string} docsDir папка docs/brand
 * @returns {string[]} описания расхождений
 */
export function brandFileDrift(publicDir, docsDir) {
  if (!existsSync(publicDir)) return [];
  /** @type {string[]} */
  const problems = [];
  for (const rel of listTree(publicDir)) {
    const source = join(docsDir, rel);
    if (!existsSync(source)) {
      problems.push(`public/brand/${rel}: нет такого файла в docs/brand, Тез и логотип берутся только из docs/brand`);
      continue;
    }
    if (!readFileSync(join(publicDir, rel)).equals(readFileSync(source)))
      problems.push(`public/brand/${rel}: отличается от docs/brand/${rel}, скопируйте файл из docs/brand`);
  }
  return problems;
}
