import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OcrEngine, OcrResult } from './types';

// Заглушка распознавания (веха K1, задача 8; решение 0208): слова снимка берутся из файла-спутника образца
// <имя>.words.json рядом с <имя>.png (tests/fixtures/ocr). Снимок узнаётся по sha256 содержимого; незнакомый снимок
// даёт пустой итог (на нём ничего не найдено). Тесты могут добавить снимок и слова прямо в память.

export type StubOcrEngine = OcrEngine & {
  add(image: Uint8Array, result: OcrResult): void;
};

const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export function createStubOcrEngine(dir?: string): StubOcrEngine {
  const known = new Map<string, OcrResult>();
  if (dir) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.words.json')) continue;
      const base = name.slice(0, -'.words.json'.length);
      const image = readdirSync(dir).find((file) => file.startsWith(`${base}.`) && !file.endsWith('.json'));
      if (!image) continue;
      known.set(hash(readFileSync(join(dir, image))), JSON.parse(readFileSync(join(dir, name), 'utf8')) as OcrResult);
    }
  }
  return {
    name: 'stub',
    add(image, result) {
      known.set(hash(image), result);
    },
    async recognize(image) {
      return known.get(hash(image)) ?? { width: 1, height: 1, words: [] };
    },
  };
}
