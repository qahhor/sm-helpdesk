import { expect, test } from 'vitest';
import { imageSize } from '@/modules/hdk/image-size';

// Размеры изображения медиатеки по первым байтам (веха K1, задача 4; ТЗ 18.8, строка 4385: width, height).

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(w), ...u32(h), 8, 6, 0, 0, 0]);
const jpeg = (w: number, h: number) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3, ...new Array(9).fill(0)]);
const webpX = (w: number, h: number) => {
  const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
  return new Uint8Array(
    [...'RIFF']
      .map((c) => c.charCodeAt(0))
      .concat(
        [0, 0, 0, 0],
        [...'WEBPVP8X'].map((c) => c.charCodeAt(0)),
        [10, 0, 0, 0, 0, 0, 0, 0],
        le24(w - 1),
        le24(h - 1),
      ),
  );
};

test('png, jpeg and webp sizes come from the file head', () => {
  expect(imageSize(png(1920, 1080), 'image/png')).toEqual({
    width: 1920,
    height: 1080,
  });
  expect(imageSize(jpeg(800, 600), 'image/jpeg')).toEqual({
    width: 800,
    height: 600,
  });
  expect(imageSize(webpX(640, 480), 'image/webp')).toEqual({
    width: 640,
    height: 480,
  });
});

test('broken or mismatched head gives no size', () => {
  expect(imageSize(png(1920, 1080), 'image/jpeg')).toBeNull();
  expect(imageSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png')).toBeNull();
  expect(imageSize(png(0, 10), 'image/png')).toBeNull();
});
