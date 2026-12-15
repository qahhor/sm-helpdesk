import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { brandFileDrift } from '../../../scripts/checks/brand-files.mjs';

// Сверка public/brand с docs/brand (план HDK1, Д13; CLAUDE.md: Тез и логотип только из docs/brand).
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), 'brand-'));
  dirs.push(dir);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

test('одинаковые файлы проходят, лишние файлы docs/brand не мешают', () => {
  const docs = tree({ 'tez/tez-main.svg': '<svg/>', 'logo/mark.png': Buffer.from([1, 2, 3]), 'BRAND-GUIDE.md': 'x' });
  const pub = tree({ 'tez/tez-main.svg': '<svg/>', 'logo/mark.png': Buffer.from([1, 2, 3]) });
  expect(brandFileDrift(pub, docs)).toEqual([]);
});

test('нет папки public/brand или она пуста: проверка проходит', () => {
  const docs = tree({ 'tez/tez-main.svg': '<svg/>' });
  expect(brandFileDrift(join(docs, 'no-such-dir'), docs)).toEqual([]);
  expect(brandFileDrift(tree({}), docs)).toEqual([]);
});

test('изменённый файл и файл без пары в docs/brand не проходят', () => {
  const docs = tree({ 'tez/tez-main.svg': '<svg/>', 'logo/mark.png': Buffer.from([1, 2, 3]) });
  const pub = tree({ 'tez/tez-main.svg': '<svg fill="red"/>', 'logo/mark.png': Buffer.from([1, 2, 4]), 'tez/new-pose.svg': '<svg/>' });
  expect(brandFileDrift(pub, docs)).toEqual([
    'public/brand/logo/mark.png: отличается от docs/brand/logo/mark.png, скопируйте файл из docs/brand',
    'public/brand/tez/new-pose.svg: нет такого файла в docs/brand, Тез и логотип берутся только из docs/brand',
    'public/brand/tez/tez-main.svg: отличается от docs/brand/tez/tez-main.svg, скопируйте файл из docs/brand',
  ]);
});
