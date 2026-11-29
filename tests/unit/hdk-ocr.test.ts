import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ocrFindings } from '@/modules/hdk/ocr/findings';
import { createStubOcrEngine } from '@/modules/hdk/ocr/stub';

// Поиск персональных данных на снимке (веха K1, задача 8; UX-W-18, K-T10 "Тест на примерах"; решение 0208). Слова
// образцов дают файлы-спутники tests/fixtures/ocr/*.words.json (заглушка движка); находка это вид и прямоугольник в
// долях стороны снимка, распознанного текста в ней нет.

const DIR = join(process.cwd(), 'tests/fixtures/ocr');
const engine = createStubOcrEngine(DIR);
const read = (name: string) => new Uint8Array(readFileSync(join(DIR, name)));

test('phone, email, INN and PINFL words give boxes, clean screenshot gives none', async () => {
  const kinds = async (name: string) => ocrFindings(await engine.recognize(read(name), 'image/png')).map((f) => f.kind);
  expect(await kinds('phone.png')).toEqual(['phone']);
  expect(await kinds('email.png')).toEqual(['email']);
  expect(await kinds('inn.png')).toEqual(['inn']);
  expect(await kinds('pinfl.png')).toEqual(['pinfl']);
  expect(await kinds('clean.png')).toEqual([]);
  // Прямоугольник покрывает слова номера и только их: снимок 1000 x 500, слова телефона с 400 по 700 точку.
  const [phone] = ocrFindings(await engine.recognize(read('phone.png'), 'image/png'));
  expect(phone!.box).toEqual({ x: 0.4, y: 0.2, w: 0.3, h: 0.08 });
});

test('finding keeps no recognised text', async () => {
  const findings = ocrFindings(await engine.recognize(read('email.png'), 'image/png'));
  expect(findings).toHaveLength(1);
  expect(Object.keys(findings[0]!).sort()).toEqual(['box', 'kind']);
  expect(JSON.stringify(findings)).not.toMatch(/bahor|@|example/i);
});

test('number split into several recognised words is still found and boxed across them', () => {
  const words = ['+998', '90', '123', '45', '67'].map((text, i) => ({
    text,
    line: 1,
    box: { x: 100 + i * 60, y: 50, w: 50, h: 20 },
  }));
  const findings = ocrFindings({
    width: 1000,
    height: 100,
    words: [{ text: 'Звоните:', line: 1, box: { x: 0, y: 50, w: 90, h: 20 } }, ...words],
  });
  expect(findings).toEqual([{ kind: 'phone', box: { x: 0.1, y: 0.5, w: 0.29, h: 0.2 } }]);
  // Дата и версия не персональные данные.
  expect(
    ocrFindings({
      width: 100,
      height: 100,
      words: [
        { text: '25.11.2026', line: 1, box: { x: 0, y: 0, w: 10, h: 10 } },
        { text: '5.12.3', line: 2, box: { x: 0, y: 20, w: 10, h: 10 } },
      ],
    }),
  ).toEqual([]);
});
