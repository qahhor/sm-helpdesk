import { expect, test } from 'vitest';
import { oldScreenshots } from '@/modules/hdk/core/readiness-items/screenshots';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';

// Снимки из старой версии Smartup (веха K5, задача 13; UX-W-19, решение 19 плана K5, ответ владельца 0245): снимок
// медиатеки с версией, у которой пара "старшая.младшая" меньше текущей, или без версии напоминается в готовности.
// Без настройки текущей версии напоминаний нет.

const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';
const C = '0190a000-0000-7000-8000-00000000000c';
const D = '0190a000-0000-7000-8000-00000000000d';
const image = (id: string, fileId: string) => ({ type: 'image' as const, attrs: { id, fileId, alt: null } });
const p = (id: string) => ({ type: 'paragraph' as const, attrs: { id } });
const doc = {
  version: 1,
  blocks: [
    image('image00001', A),
    { type: 'step', attrs: { id: 'step000001' }, content: [p('step00001p'), image('image00002', B)] },
    { type: 'details', attrs: { id: 'detail0001' }, content: [{ type: 'detailsSummary' }, image('image00003', C)] },
    // Тот же снимок второй раз в статье: в списке один раз.
    image('image00004', A),
    image('image00005', D),
  ],
} as unknown as SolutionDoc;

test('5.11 при текущей 5.12 старый, 5.12.3 нет, без версии старый, порядок появления, без повторов', () => {
  const media = [
    { mediaId: A, productVersion: '5.11' },
    { mediaId: B, productVersion: '5.12.3' },
    { mediaId: C, productVersion: null },
    { mediaId: D, productVersion: '6.0' },
  ];
  expect(oldScreenshots(doc, media, '5.12')).toEqual([
    { mediaId: A, productVersion: '5.11' },
    { mediaId: C, productVersion: null },
  ]);
  // Старшая часть сравнивается числом, а не строкой: 5.9 меньше 5.12, 10.0 больше 9.99.
  expect(oldScreenshots(doc, [{ mediaId: A, productVersion: '5.9' }, { mediaId: B, productVersion: '10.0' }, { mediaId: C, productVersion: '5.12' }, { mediaId: D, productVersion: '5.13' }], '9.99')).toEqual([
    { mediaId: A, productVersion: '5.9' },
    { mediaId: C, productVersion: '5.12' },
    { mediaId: D, productVersion: '5.13' },
  ]);
});

test('без настройки текущей версии или с неверной настройкой напоминаний нет', () => {
  const media = [{ mediaId: A, productVersion: '5.11' }];
  expect(oldScreenshots(doc, media, null)).toEqual([]);
  expect(oldScreenshots(doc, media, '')).toEqual([]);
  expect(oldScreenshots(doc, media, 'v5')).toEqual([]);
});

test('снимок, которого нет среди строк медиатеки, считается снимком без версии; документ без изображений пуст', () => {
  expect(oldScreenshots(doc, [], '5.12').map((row) => row.mediaId)).toEqual([A, B, C, D]);
  expect(oldScreenshots({ version: 1, blocks: [p('pwhat00001')] } as unknown as SolutionDoc, [], '5.12')).toEqual([]);
  // Версия снимка неверного вида сравнивается как отсутствующая.
  expect(oldScreenshots(doc, [{ mediaId: A, productVersion: 'beta' }, { mediaId: B, productVersion: '5.12' }, { mediaId: C, productVersion: '5.12' }, { mediaId: D, productVersion: '5.12' }], '5.12')).toEqual([{ mediaId: A, productVersion: 'beta' }]);
});
