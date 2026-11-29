import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DATE_FORMAT_ALLOWED, findDateFormatViolations, staleDateFormatExceptions } from '../../../scripts/checks/date-format.mjs';
import { checkIcu } from '../../../scripts/checks/messages.mjs';

// Проверка date-format (план W10-ux, задача 5; решение 0194): даты в текст превращает только src/i18n/format.ts.
const rules = (path: string, text: string) => findDateFormatViolations(path, text).map((v) => v.line);

test.each([
  ["import { getFormatter } from 'next-intl/server';\nconst format = await getFormatter();\nformat.dateTime(d, { dateStyle: 'medium' });"],
  ["const format = useFormatter();\nconst x = format.dateTime(d);"],
  ['const s = format.relativeTime(d);'],
  ['const s = format.dateTimeRange(a, b);'],
  ['const s = d.toLocaleString();'],
  ["const s = d.toLocaleDateString('ru-RU');"],
  ["const s = d.toLocaleTimeString('ru-RU', { hour: '2-digit' });"],
  ["const f = new Intl.DateTimeFormat('ru', { day: 'numeric' });"],
  ["const f = new Intl.RelativeTimeFormat('ru');"],
  ['const s = fmt.formatRange(a, b);'],
  ["const o = { dateStyle: 'short' };"],
  ["const o = { timeStyle: 'short' };"],
])('flags format.dateTime, relativeTime, toLocaleString, new Intl.DateTimeFormat, dateStyle in src: %s', (text) => {
  expect(rules('src/app/x.tsx', text).length).toBeGreaterThan(0);
});

test('reports the line of the call', () => {
  expect(findDateFormatViolations('src/app/x.tsx', "const a = 1;\n\nconst s = d.toLocaleDateString('ru');")).toEqual([{ line: 3, rule: 'date-format' }]);
});

test('getDates() result is not the next-intl formatter', () => {
  const text = "import { getFormatter } from 'next-intl/server';\nconst format = await getFormatter();\nconst d = await getDates();\nconst a = d.dateTime(x);\nconst b = format.number(1);";
  expect(rules('src/app/x.tsx', text)).toEqual([]);
  expect(rules('src/app/x.tsx', 'const d = await getDates();\nd.dateTime(x);')).toEqual([]);
});

test('allows src/i18n/format.ts and listed machine files', () => {
  const text = "new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);";
  expect(rules('src/i18n/format.ts', text)).toEqual([]);
  expect(rules('src/modules/hdt/metrics-util.ts', text)).toEqual([]);
  expect(rules('src/modules/hdt/other.ts', text)).toEqual([1]);
  for (const [path, reason] of Object.entries(DATE_FORMAT_ALLOWED)) {
    expect(path).toMatch(/^src\//);
    expect(reason.length).toBeGreaterThan(10);
  }
});

test('ignores comments, tests and files outside src', () => {
  expect(rules('src/app/x.tsx', '// format.dateTime(d, { dateStyle: "medium" })\n * new Intl.DateTimeFormat(\n/* toLocaleString() */')).toEqual([]);
  expect(rules('src/app/x.tsx', 'const a = 1; // d.toLocaleString()')).toEqual([]);
  expect(rules('tests/unit/x.test.ts', "new Intl.DateTimeFormat('ru')")).toEqual([]);
  expect(rules('scripts/x.mjs', "new Intl.DateTimeFormat('ru')")).toEqual([]);
});

test('flags {when, date} in messages', () => {
  const problems = checkIcu({ ru: { a: 'Срок {when, date, short}', b: 'В {at, time}', c: 'Срок {when}' }, uz: { a: '{when}', b: '{at}', c: '{when}' }, en: { a: '{when}', b: '{at}', c: '{when}' } });
  expect(problems).toEqual([
    { locale: 'ru', key: 'a', problem: 'icu-date:when' },
    { locale: 'ru', key: 'b', problem: 'icu-date:at' },
  ]);
});

test('every allowlisted file still exists and still needs the exception', () => {
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
  expect(staleDateFormatExceptions(read)).toEqual([]);
  // Файл без машинной даты больше не нуждается в исключении: проверка просит его снять.
  expect(staleDateFormatExceptions((path) => (path === 'src/modules/hdt/sla.ts' ? 'export const x = 1;' : read(path)))).toEqual(['src/modules/hdt/sla.ts']);
  expect(staleDateFormatExceptions((path) => (path === 'src/modules/hdr/input.ts' ? null : read(path)))).toEqual(['src/modules/hdr/input.ts']);
});

// Обходы проверки из независимой проверки K0 (F16): каждый должен ловиться.
test.each([
  ['space before the call', "const f = new Intl.DateTimeFormat ('ru');"],
  ['space after Intl', "const f = new Intl . RelativeTimeFormat('ru');"],
  ['destructured Intl', 'const { DateTimeFormat } = Intl;'],
  ['destructured globalThis.Intl', 'const { RelativeTimeFormat: R } = globalThis.Intl;'],
  ['Intl by key', "const f = new Intl['DateTimeFormat']('ru');"],
  ['Intl by key with double quotes', 'const f = new Intl["RelativeTimeFormat"]("ru");'],
  ['toDateString', 'const s = d.toDateString();'],
  ['toUTCString', 'const s = d.toUTCString();'],
  ['toTimeString', 'const s = d.toTimeString();'],
  ['toGMTString', 'const s = d.toGMTString();'],
  ['toString in markup', '        <span>{ticket.createdOn.toString()}</span>'],
  ['toISOString().slice in markup', '        <td>{row.createdOn.toISOString().slice(0, 10)}</td>'],
  ['toISOString in markup on its own line', '          {row.createdOn.toISOString()}'],
  ['destructured useFormatter', 'const { dateTime } = useFormatter();'],
  ['destructured getFormatter with rename', 'const { number, dateTime: when } = await getFormatter();'],
  ['destructured relativeTime', 'const { relativeTime } = useFormatter();'],
  ['optional call', 'const s = format?.dateTime(d);'],
])('catches bypass: %s', (_name, text) => {
  expect(rules('src/app/x.tsx', text).length).toBeGreaterThan(0);
});

test('catches .dateTime( moved to the next line and reports that line', () => {
  const text = "const f = useFormatter();\nconst s = f\n  .dateTime(d);";
  expect(rules('src/app/x.tsx', text)).toEqual([3]);
  expect(rules('src/app/x.tsx', "const s = (await getFormatter())\n  .dateTime(d);")).toEqual([2]);
});

test('checks .jsx files too', () => {
  expect(rules('src/app/x.jsx', 'const s = d.toLocaleString();')).toEqual([1]);
});

test('machine dates in attributes and the getDates helper stay allowed', () => {
  expect(rules('src/app/x.tsx', '<Form key={macro.modifiedOn.toISOString()} expires={t.expiresAt.toISOString().slice(0, 10)} />')).toEqual([]);
  expect(rules('src/app/x.tsx', 'const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;')).toEqual([]);
  expect(rules('src/app/x.tsx', 'const format = await getDates();\nconst s = format.dateTime(d);')).toEqual([]);
  expect(rules('src/app/x.tsx', 'const formatters = new Map<string, Intl.DateTimeFormat>();')).toEqual([]);
  expect(rules('src/app/x.tsx', "const b = buf.toString('base64');\n<span>{count}</span>")).toEqual([]);
});
