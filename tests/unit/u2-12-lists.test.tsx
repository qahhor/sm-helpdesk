import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Остаток холста U2-12 (сверка UI/UX 14.12; решение 0389, пункты 20-22): подвал таблицы списка, J и K по строкам,
// фильтры статей пилюлями.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const { HOTKEYS, matchHotkey } = await import('@/ui/hotkeys/registry');
const { stepRow, listRange } = await import('@/ui/hotkeys/rows');
const { TableFrame, Table } = await import('@/ui/components/DataTable');
const { TableFooter } = await import('@/ui/components/TableFooter');
const { KeyHint } = await import('@/ui/components/KeyHint');
const { FilterPill } = await import('@/ui/components/FilterPill');
const { KbFilters } = await import('@/app/[locale]/(agent)/agent/kb/KbFilters');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const key = (k: string, code: string) => ({ key: k, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false });

test('J, K и X по физической клавише, в любой раскладке и не в поле ввода', () => {
  expect(matchHotkey(key('j', 'KeyJ'), false)).toBe('rows.next');
  expect(matchHotkey(key('о', 'KeyJ'), false)).toBe('rows.next');
  expect(matchHotkey(key('k', 'KeyK'), false)).toBe('rows.prev');
  expect(matchHotkey(key('x', 'KeyX'), false)).toBe('rows.toggle');
  for (const [k, code] of [['j', 'KeyJ'], ['k', 'KeyK'], ['x', 'KeyX']] as const) expect(matchHotkey(key(k, code), true)).toBeNull();
  // Стрелки остаются за очередью (решение 0389, пункт 21).
  expect(HOTKEYS.find((h) => h.keys === 'ArrowDown')?.action).toBe('list.next');
});

test('строка по J и K: первая без выбранной, не выходит за края', () => {
  expect(stepRow(5, -1, 1)).toBe(0);
  expect(stepRow(5, -1, -1)).toBe(4);
  expect(stepRow(5, 2, 1)).toBe(3);
  expect(stepRow(5, 4, 1)).toBe(4);
  expect(stepRow(5, 0, -1)).toBe(0);
  expect(stepRow(0, -1, 1)).toBe(-1);
});

test('диапазон "Показано": страница и число строк на ней', () => {
  expect(listRange(1, 50, 3)).toEqual({ from: 1, to: 3 });
  expect(listRange(2, 50, 50)).toEqual({ from: 51, to: 100 });
  expect(listRange(3, 50, 0)).toEqual({ from: 0, to: 0 });
});

test('подвал в рамке таблицы: строка "Показано" и подсказки клавиш', () => {
  const out = html(
    <TableFrame label="Решения" footer={<TableFooter shown="Показано 1-4 из 168" keys={{ rows: 'строки', open: 'открыть', select: 'выбрать' }} />}>
      <Table>
        <tbody />
      </Table>
    </TableFrame>,
  );
  // Рамка снаружи, прокрутка таблицы внутри, подвал после неё и не прокручивается вместе с таблицей.
  expect(out).toMatch(/^<div data-table-frame=""[^>]*class="[^"]*rounded-card[^"]*border/);
  expect(out).toMatch(/<div role="region" aria-label="Решения" tabindex="0" class="[^"]*overflow-x-auto/);
  expect(out.indexOf('data-table-footer')).toBeGreaterThan(out.indexOf('</table>'));
  expect(out).toContain('Показано 1-4 из 168');
  expect(out).toContain('data-keys=""');
  expect(out).toContain('<kbd class="rounded-chip border border-border bg-card-soft px-1.5 font-sans">J</kbd>');
  expect(out).toContain('>K</kbd>');
  expect(out).toContain('>Enter</kbd>');
  expect(out).toContain('>X</kbd>');
});

test('подвал без клавиш и рамка без подвала прежние', () => {
  const footer = html(<TableFooter shown="Показано 51-100" />);
  expect(footer).toContain('Показано 51-100');
  expect(footer).not.toContain('data-keys');
  expect(footer).not.toContain('<kbd');
  const frame = html(
    <TableFrame label="Список">
      <Table>
        <tbody />
      </Table>
    </TableFrame>,
  );
  expect(frame).toMatch(/^<div role="region" aria-label="Список" tabindex="0" data-table-frame="" class="[^"]*rounded-card/);
});

test('подсказка клавиши может назвать несколько клавиш', () => {
  const out = html(<KeyHint keys={['J', 'K']} label="строки" />);
  expect(out.match(/<kbd/g)).toHaveLength(2);
  expect(out).toContain('строки');
  expect(html(<KeyHint keys="Alt+S" label="сохранить" />).match(/<kbd/g)).toHaveLength(1);
});

test('пилюля фильтра: подпись для чтения с экрана, выбранная подсвечена', () => {
  const off = html(
    <FilterPill id="f" label="Язык" active={false}>
      <select id="f" />
    </FilterPill>,
  );
  expect(off).toContain('<label for="f" class="sr-only">Язык</label>');
  expect(off).toContain('bg-card');
  expect(html(<FilterPill id="f" label="Язык" active><select id="f" /></FilterPill>)).toContain('bg-selected');
});

test('фильтры статей одной строкой пилюль, без блока "Ещё фильтры"', () => {
  const labels = { label: 'Фильтры', more: 'Ещё фильтры', q: 'Поиск', space: 'Пространство', section: 'Раздел', type: 'Вид', locale: 'Язык', owner: 'Владелец', verify: 'Требуют проверки', any: 'Все', apply: 'Показать', reset: 'Сбросить' };
  const out = html(
    <KbFilters
      values={{ spaceCode: 'clients', sectionId: '', type: '', locale: '', ownerId: '', q: '', verify: true }}
      spaces={[{ value: 'clients', label: 'Для клиентов' }]}
      sections={[]}
      types={[{ value: 'howto', label: 'Инструкция' }]}
      locales={[{ value: 'ru', label: 'Русский' }]}
      owners={[{ value: 'u1', label: 'Мои' }]}
      labels={labels}
    />,
  );
  expect(out).not.toContain('<details');
  expect(out).not.toContain('Ещё фильтры');
  for (const id of ['kb-space', 'kb-section', 'kb-type', 'kb-locale', 'kb-owner']) expect(out).toContain(`<label for="${id}" class="sr-only">`);
  // Пустое значение называет сам фильтр, выбранное пространство подсвечено.
  expect(out).toContain('<option value="">Пространство</option>');
  expect(out).toMatch(/bg-selected[^"]*"><label for="kb-space"/);
  // "Требуют проверки" переключателем-пилюлей с видимой подписью.
  expect(out).toMatch(/<input type="checkbox"[^>]*name="verify" checked=""[^>]*\/>Требуют проверки/);
});
