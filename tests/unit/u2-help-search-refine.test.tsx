import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { SectionChips, sectionsOf } from '@/ui/kb/SearchResults';
import type { KbCard } from '@/ui/kb/search-client';

// Веха U2, шаг U2-6б (docs/archive/plans/U2.md; решение 0389): поиск справки по холсту (лист UX, раздел 5): кнопка очистки в
// поле и отбор найденного по разделам чипами без нового запроса.

const card = (number: number, section: string | null): KbCard => ({ number, slug: `a${number}`, title: `Статья ${number}`, summary: '', locale: 'ru', type: 'faq', section, updatedOn: null });
const labels = { label: 'Раздел', all: 'Все разделы' };

test('разделы найденного по порядку первого появления, без пустых и повторов', () => {
  expect(sectionsOf([card(1, 'Касса'), card(2, null), card(3, 'Склад'), card(4, 'Касса')])).toEqual(['Касса', 'Склад']);
});

test('чипы: "Все разделы" и каждый раздел, выбранный отмечен aria-pressed и подложкой выбора', () => {
  const out = renderToStaticMarkup(<SectionChips sections={['Касса', 'Склад']} selected="Склад" labels={labels} onSelect={() => {}} />);
  expect(out).toMatch(/role="group" aria-label="Раздел"/);
  expect(out).toMatch(/aria-pressed="false"[^>]*>Все разделы</);
  expect(out).toMatch(/aria-pressed="true"[^>]*class="[^"]*bg-selected[^"]*"[^>]*>Склад</);
  // Цель нажатия в зоне клиента не меньше 44 px.
  expect(out).toContain('min-h-control-small');
});

test('один раздел или меньше: чипов нет', () => {
  expect(renderToStaticMarkup(<SectionChips sections={['Касса']} selected={null} labels={labels} onSelect={() => {}} />)).toBe('');
});

test('поле поиска: своя кнопка очистки вместо значка браузера, видна только с текстом', () => {
  const src = readFileSync('src/ui/kb/SearchBox.tsx', 'utf8');
  expect(src).toContain('data-search-clear=""');
  expect(src).toContain('[&::-webkit-search-cancel-button]:appearance-none');
  expect(src).toMatch(/labels\.clear && value !== ''/);
  const labelsSrc = readFileSync('src/ui/kb/labels.ts', 'utf8');
  expect(labelsSrc).toContain("clear: t('clear')");
  expect(labelsSrc).toContain("sections: { label: t('sections'), all: t('allSections') }");
});

test('профиль клиента: выход с этого устройства кнопкой в блоке сеансов (U2-6в)', () => {
  const src = readFileSync('src/app/[locale]/(portal)/settings/page.tsx', 'utf8');
  expect(src).toMatch(/<form action=\{signOutAction\} data-profile-sign-out=""/);
  expect(src).toContain("{t('common.userMenu.signOut')}");
});
