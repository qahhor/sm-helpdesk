import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { APP_ICONS, LOGO_ASSETS, pickTezAsset, TEZ_ASSETS, TEZ_LAYERS, TEZ_POSES, tezClearSpace } from '@/ui/brand/tez-assets';
import { showcaseEnabled } from '@/ui/showcase';

test('выбор файла Теза по размеру и фону (раздел 8.13 ТЗ)', () => {
  // меньше 16 px Тез не ставится
  expect(pickTezAsset(15, false)).toBeNull();
  expect(pickTezAsset(16, false)).toBe('icon');
  expect(pickTezAsset(40, false)).toBe('icon');
  expect(pickTezAsset(41, false)).toBe('main');
  expect(pickTezAsset(40, true)).toBe('iconOnDark');
  expect(pickTezAsset(120, true)).toBe('mainOnDark');
});

test('охранное поле 1/6 размера', () => {
  expect(tezClearSpace(24)).toBe(4);
  expect(tezClearSpace(40)).toBe(7);
  expect(tezClearSpace(120)).toBe(20);
});

test('файлы для веба совпадают с файлами пакета бренда', () => {
  for (const name of Object.values(TEZ_ASSETS))
    expect(readFileSync(`public/brand/tez/${name}`)).toEqual(readFileSync(`docs/brand/tez/${name}`));
  expect(new Set(Object.values(TEZ_ASSETS)).size).toBe(4);
  // Позы под смысл (план M5c, задача 4): те же файлы пакета бренда без изменений.
  for (const name of Object.values(TEZ_POSES)) expect(readFileSync(`public/brand/tez/${name}`)).toEqual(readFileSync(`docs/brand/tez/${name}`));
  for (const { file } of Object.values(LOGO_ASSETS))
    expect(readFileSync(`public/brand/logo/${file}`)).toEqual(readFileSync(`docs/brand/logo/${file}`));
});

test('слои Теза для движения: файлы пакета бренда без изменений (план U2, шаг U2-1)', () => {
  // Тело и голова для светлого и тёмного фона, два крыла общие: слои из прототипа Smartup Web 11.11.2026.
  expect(Object.keys(TEZ_LAYERS).sort()).toEqual(['body', 'bodyOnDark', 'head', 'headOnDark', 'wingLeft', 'wingRight']);
  for (const name of Object.values(TEZ_LAYERS)) expect(readFileSync(`public/brand/tez/layers/${name}`)).toEqual(readFileSync(`docs/brand/tez/layers/${name}`));
  expect(readdirSync('docs/brand/tez/layers').sort()).toEqual(Object.values(TEZ_LAYERS).sort());
});

test('в public лежат только используемые файлы бренда', () => {
  expect(readdirSync('public/brand/tez').sort()).toEqual([...Object.values(TEZ_ASSETS), ...Object.values(TEZ_POSES), 'layers'].sort());
  expect(readdirSync('public/brand/tez/layers').sort()).toEqual(Object.values(TEZ_LAYERS).sort());
  expect(readdirSync('public/brand/logo').sort()).toEqual(
    Object.values(LOGO_ASSETS)
      .map((asset) => asset.file)
      .sort(),
  );
});

test('значки приложения: копии пакета бренда, PNG нужного размера (план CMP1-2, решение 0351)', () => {
  expect(readdirSync('docs/brand/app-icons').filter((name) => name.endsWith('.png')).sort()).toEqual(APP_ICONS.map((icon) => icon.file).sort());
  expect(readdirSync('public/brand/app-icons').sort()).toEqual(APP_ICONS.map((icon) => icon.file).sort());
  for (const { file, size } of APP_ICONS) {
    const bytes = readFileSync(`docs/brand/app-icons/${file}`);
    expect(readFileSync(`public/brand/app-icons/${file}`)).toEqual(bytes);
    // Заголовок PNG: ширина и высота в блоке IHDR (байты 16-23).
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
  }
});

test('витрина включается только флагом', () => {
  expect(showcaseEnabled({ HUB_SHOWCASE: '0' })).toBe(false);
  expect(showcaseEnabled({ HUB_SHOWCASE: '1' })).toBe(true);
});
