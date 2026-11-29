import { expect, test } from 'vitest';
import { MEDIA_MAX_BYTES } from '@/modules/hdk/api/constants';
import { planPastedImages } from '@/ui/doc/editor/paste-images';

// Рисунки data: из вставки (веха K1, задача 1; K-T6; план K1, решение 16): браузер превращает их в загрузку через
// карантин, в документ они узлом не попадают. Пределы KB-59: изображение до 5 МБ, в документе до 60.

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png = `data:image/png;base64,${PNG_1PX}`;

test('data image becomes an upload request, not a node', async () => {
  const plan = planPastedImages([png, `data:image/jpeg;base64,${PNG_1PX}`], 0);
  expect(plan.files).toHaveLength(2);
  expect(plan.refused).toBe(0);
  expect(plan.files[0]).toBeInstanceOf(File);
  expect(plan.files[0]!.type).toBe('image/png');
  expect(plan.files[1]!.type).toBe('image/jpeg');
  expect(new Uint8Array(await plan.files[0]!.arrayBuffer()).slice(1, 4)).toEqual(new TextEncoder().encode('PNG'));
});

test('svg, html and other data addresses are refused and counted', () => {
  const plan = planPastedImages(
    [
      'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'data:image/png,not-base64',
      'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
      'data:image/png;base64,***',
    ],
    0,
  );
  expect(plan.files).toEqual([]);
  expect(plan.refused).toBe(5);
});

test('image over 5 MB and images over the 60 limit are refused', () => {
  const big = `data:image/png;base64,${'A'.repeat(Math.ceil(((MEDIA_MAX_BYTES + 3) * 4) / 3))}`;
  expect(planPastedImages([big], 0)).toMatchObject({ files: [], refused: 1 });
  const plan = planPastedImages([png, png, png], 58);
  expect(plan.files).toHaveLength(2);
  expect(plan.refused).toBe(1);
});
