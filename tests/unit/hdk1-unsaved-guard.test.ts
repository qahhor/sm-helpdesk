import { expect, test } from 'vitest';
import { blockUnsaved } from '@/app/[locale]/(agent)/agent/kb/blocks/[id]/block-draft-state';

// HDK1 У7 (решение 0513): черновик блока сохраняется только кнопкой, поэтому уход со страницы с несохранённой правкой
// спрашивает браузер. Несохранённым считается и черновик после неудачного сохранения.
test('blockUnsaved: правка и неудачное сохранение держат предупреждение, сохранённое и чистое нет', () => {
  expect(blockUnsaved('clean')).toBe(false);
  expect(blockUnsaved('saved')).toBe(false);
  expect(blockUnsaved('dirty')).toBe(true);
  expect(blockUnsaved('saving')).toBe(true);
  expect(blockUnsaved('conflict')).toBe(true);
  expect(blockUnsaved('failed')).toBe(true);
});
