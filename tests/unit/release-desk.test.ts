import { expect, test } from 'vitest';
import { readDesk, releaseHref, releaseParams } from '@/app/[locale]/(agent)/agent/releases/desk';

test('редактор сохраняет поиск, отборы и страницу списка, но не произвольный адрес', () => {
  const desk = readDesk({ q: ['  Заказ & 5.14  ', 'x'], state: 'draft', audience: 'internal', kind: 'fixed', page: '3', next: '//x', edit: 'old' });
  const url = releaseHref(desk, { new: '1' });
  expect(url).toBe('/agent/releases?q=%D0%97%D0%B0%D0%BA%D0%B0%D0%B7+%26+5.14&state=draft&audience=internal&kind=fixed&page=3&new=1');
  expect(readDesk(Object.fromEntries(releaseParams(desk)))).toEqual(desk);
});

test('неверные значения отбора удаляются, запрос ограничен', () => {
  expect(releaseHref(readDesk({ state: 'all', audience: 'root', moduleId: '../', kind: 'no', page: '-1', saved: '1' }))).toBe('/agent/releases');
  expect(readDesk({ q: 'X'.repeat(400) }).q).toHaveLength(200);
});
