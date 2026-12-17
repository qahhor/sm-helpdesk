import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Действия базы знаний возвращают на страницу с итогом в адресе, а страница снимает итог из адреса после показа
// (FocusNotice, dropParams; план HDK2, У17). Второе действие с тем же итогом ведёт на тот же адрес, и Next.js 16 без
// refresh() оставляет на экране прежние данные: второй добавленный раздел или второе закрытое замечание не видны до
// перезагрузки (план HO1, Д). Поэтому действия этих разделов переходят только через resultRedirect.

const AGENT = 'src/app/[locale]/(agent)/agent';
const ROOTS = [`${AGENT}/kb`, `${AGENT}/solutions`];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const actionFiles = ROOTS.flatMap(sources)
  .map((path) => ({ path: path.replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
  .filter((file) => /^'use server';/m.test(file.text));

test('файлы действий базы знаний найдены', () => {
  expect(actionFiles.length).toBeGreaterThan(10);
});

test('действия базы знаний не вызывают redirect напрямую: только resultRedirect с перечиткой данных', () => {
  const direct = actionFiles.filter((file) => /from 'next\/navigation'/.test(file.text) && /\bredirect\b/.test(file.text.split('\n').find((line) => line.includes("from 'next/navigation'")) ?? ''));
  expect(direct.map((file) => file.path)).toEqual([]);
});

test('resultRedirect перечитывает данные и перенаправляет', () => {
  const text = readFileSync(`${AGENT}/kb/_flow/result-redirect.ts`, 'utf8');
  expect(text).toMatch(/refresh\(\);\s+redirect\(href\);/);
});
