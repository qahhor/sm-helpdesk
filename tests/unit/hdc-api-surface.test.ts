import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Слой api модуля hdc не отдаёт тестовые подмены (план HDC1, шаг 7; разбор hdc К2): заглушки и *ForTests только в
// testing.ts, который страницам и другим модулям не виден.

test('api.ts не экспортирует подмены для тестов и заглушку поиска', () => {
  const api = readFileSync('src/modules/hdc/api.ts', 'utf8');
  expect(api).not.toMatch(/\b\w+ForTests\b/);
  expect(api).not.toMatch(/\b(createStubSearch|processStub|StubSearch)\b/);
});

test('testing.ts отдаёт заглушку и подмены поиска', () => {
  const testing = readFileSync('src/modules/hdc/testing.ts', 'utf8');
  for (const name of ['createStubSearch', 'processStub', 'setSearchForTests', 'setSearchKeysForTests', 'StubSearch']) expect(testing).toContain(name);
});
