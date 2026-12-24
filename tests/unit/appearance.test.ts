import { afterEach, expect, test, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { setAppearance } from '@/ui/theme/appearance';
import { THEME_SCRIPT } from '@/ui/theme/theme';

afterEach(() => vi.unstubAllGlobals());

test('оформление до отрисовки использует только допустимые значения и раздельные палитры', () => {
  const dataset = {};
  const values = new Map([['hub:ui:lightPalette', 'reading'], ['hub:ui:darkPalette', 'ocean'], ['hub:ui:uiSize', '100']]);
  const toggle = vi.fn();
  runInNewContext(THEME_SCRIPT, {
    document: { cookie: 'hub_theme=dark', documentElement: { dataset, classList: { toggle } } },
    localStorage: { getItem: (key: string) => values.get(key) },
  });
  expect(toggle).toHaveBeenCalledWith('dark', true);
  expect(dataset).toEqual({ lightPalette: 'reading', darkPalette: 'ocean' });
});

test('без хранилища меняется только выбранный параметр текущей страницы', () => {
  const dataset = { lightPalette: 'soft' };
  vi.stubGlobal('document', { documentElement: { dataset } });
  vi.stubGlobal('localStorage', { setItem() { throw new Error('denied'); } });
  setAppearance('uiSize', '2');
  setAppearance('lightPalette', 'ocean');
  expect(dataset).toEqual({ lightPalette: 'soft', uiSize: '2' });
});
