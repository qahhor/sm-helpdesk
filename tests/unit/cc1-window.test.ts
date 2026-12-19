import { expect, test } from 'vitest';
import { callTime, windowSchema } from '@/modules/hdt/contact-window';

test('П16. Повтор в следующий разрешённый день и границы окна в Ташкенте', () => {
  const window = windowSchema.parse({ zone: 'Asia/Tashkent', from: '09:00', until: '18:00', days: [1, 2, 3, 4, 5] });
  const at = (iso: string) => callTime(new Date(iso + 'Z'), window).toISOString();
  expect(at('2026-12-18T04:00')).toBe('2026-12-18T04:00:00.000Z');
  expect(at('2026-12-18T13:00')).toBe('2026-12-21T04:00:00.000Z');
  expect(at('2026-12-19T06:00')).toBe('2026-12-21T04:00:00.000Z');
  expect(windowSchema.safeParse({ ...window, from: '19:00' }).success).toBe(false);
  expect(windowSchema.safeParse({ ...window, zone: 'bad' }).success).toBe(false);
});
