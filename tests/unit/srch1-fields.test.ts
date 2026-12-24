import { readFileSync, readdirSync } from 'node:fs';
import { inventory, controlRows } from '../helpers/srch1-inventory';
import { expect, test } from 'vitest';

const read = (file: string) => readFileSync(file, 'utf8');
const screens = read('docs/design/hub-screens.md');
const fields = read('docs/plans/SRCH1-fields.md');
const files = readdirSync('src', { recursive: true }).map(String).filter(file => file.endsWith('.tsx'))
  .map(file => 'src/' + file.replaceAll('\\', '/')).sort();
const pages = (text: string) => [...text.matchAll(/^\| \[(p\d+)\]\(<\.\.\/\.\.\/(src\/.+?\/page\.tsx)>\)/gm)]
  .map(([, code, file]) => ({ code, file })).sort((a, b) => a.code!.localeCompare(b.code!));

test('маршруты, реестр полей и лист приёмки используют одни и те же коды страниц', () => {
  const map = pages(screens);
  expect(map.map(p => p.file).sort()).toEqual(files.filter(file => file.startsWith('src/app/') && file.endsWith('/page.tsx')));
  expect(pages(fields)).toEqual(map);
  expect(pages(read('docs/plans/SRCH1-acceptance.md'))).toEqual(map);
  const history = read('docs/plans/SRCH1-routes.md');
  const codes = [...history.matchAll(/^\| (p\d+) \| (?:admin|guest|client|staff|l1|l2|care|embed) \|/gm)].map(match => match[1]);
  expect(codes.sort()).toEqual(map.map(p => p.code));
});

test('каждое место реестра привязано к компоненту или учтено среди мест без прямого поля', () => {
  const references = new Map<string, string>();
  for (const [, n, kind, file] of screens.matchAll(/^\| (\d+) \| (\S+) \| .+?\(<\.\.\/\.\.\/(src\/.+?\.tsx)#L\d+>\)/gm)) {
    references.set((kind === 'Форма' ? 'Ф' : 'Д') + n, file!);
  }
  const covered: string[] = [];
  for (const [, id, file] of fields.matchAll(/^\| ([ФД]\d+) \| .+?\(<\.\.\/\.\.\/(src\/.+?\.tsx)#L\d+>\)/gm)) {
    expect(references.get(id!), id).toBe(file);
    covered.push(id!);
  }
  const omitted = fields.match(/^Ф[\d,-]+ Д[\d,-]+/m)?.[0];
  for (const group of omitted?.split(' ') ?? []) {
    for (const interval of group.slice(1).split(',')) {
      const [start, end = start] = interval.split('-').map(Number);
      for (let i = start!; i <= end!; i++) covered.push(group.charAt(0) + i);
    }
  }
  expect(covered.sort()).toEqual([...references.keys()].sort());
});

test('перенос повторного одноимённого поля в другую форму или безымянного в другой компонент меняет карту', () => {
  const inventoryOf = (body: string) => inventory([['sample.tsx', body]]).controls;
  const initial = inventoryOf('function A(){return <><form><Select name="a"/></form><form><Select name="a"/></form><Select/></>}');
  expect(inventoryOf('function A(){return <><form><Select name="a"/><Select name="a"/></form><form/><Select/></>}')).not.toEqual(initial);
  expect(inventoryOf('function A(){return <><form><Select name="a"/></form><form><Select name="a"/></form></>} function B(){return <Select/>}')).not.toEqual(initial);
});

test('карта сохраняет каждую форму и диалог, реестр учитывает и поля составных компонентов', () => {
  const { slots, controls } = inventory(files.map(file => [file, read(file)]));
  const registered = [...screens.matchAll(/^\| \d+ \| (\S+) \| .+?\(<\.\.\/\.\.\/(src\/.+?\.tsx)#L\d+>\)/gm)]
    .map(([, kind, file]) => kind + ' ' + file);
  expect.soft(slots.sort()).toEqual(registered.sort());
  const entries = fields.split('## Вхождения по компонентам')[1]?.split('\n').filter(row => row.startsWith('| [')) ?? [];
  expect(controlRows(controls)).toEqual(entries);
}, 15000);
