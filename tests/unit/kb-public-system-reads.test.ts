import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

// Системный актор в открытой зоне (решение 0330; разбор модуля hdk, план MR2, пункт К). Открытые страницы берут
// только актора public, но слой api/public.ts читает системой то, чего посетитель не видит и что не является текстом
// статьи. Здесь реестр таких чтений: новое чтение системой без строки реестра (и без строки в решении 0330) роняет
// тест, как реестр kb-leak-paths.

const SOURCE = readFileSync(resolve(import.meta.dirname, '../../src/modules/hdk/api/public.ts'), 'utf8');

/** Что система читает или пишет в открытой зоне и почему это не текст статьи. */
const SYSTEM_READS: Record<string, string> = {
  publicPopularIdsTx: 'идентификаторы статей "Популярного" (копия для всех), без текста',
  mediaByIdTx: 'файл картинки после проверки посетителем, что файл есть в видимой ему копии',
  redirectByPathTx: 'строка перенаправления прежнего адреса; цель читает посетитель',
  countHitTx: 'счётчик переходов по перенаправлению',
  publicAnswerSpend: 'месячный расход ответов AI посетителям против бюджета',
};

test('системный актор в api/public.ts вызывает только функции из реестра решения 0330', () => {
  const viaTx = [...SOURCE.matchAll(/withActor\(SYSTEM, \(tx\) => (\w+)\(/g)].map((m) => m[1]!);
  const direct = [...SOURCE.matchAll(/(\w+)\(SYSTEM\)/g)].map((m) => m[1]!);
  const uses = new Set([...viaTx, ...direct]);
  expect([...uses].sort()).toEqual(Object.keys(SYSTEM_READS).sort());
  // Других обращений к системному актору (передача дальше, иной вид вызова) нет.
  const mentions = SOURCE.match(/\bSYSTEM\b/g)?.length ?? 0;
  expect(mentions).toBe(1 + viaTx.length + direct.length);
});
