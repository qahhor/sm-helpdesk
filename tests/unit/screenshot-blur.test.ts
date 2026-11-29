import { expect, test } from 'vitest';
import { blurShapes } from '@/ui/doc/ScreenshotMarkup';

// Размытие найденного одной кнопкой (веха K1, задача 8; UX-W-18): прямоугольник находки в долях стороны снимка
// становится областью размытия в точках холста с запасом по краям.

test('finding box in fractions becomes a blur area in canvas points with a margin', () => {
  expect(blurShapes([{ kind: 'phone', box: { x: 0.4, y: 0.2, w: 0.3, h: 0.08 } }], { width: 1000, height: 500 })).toEqual([{ kind: 'blur', from: { x: 397, y: 97 }, to: { x: 703, y: 143 } }]);
  expect(blurShapes([], { width: 10, height: 10 })).toEqual([]);
});
