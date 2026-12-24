import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ModulePicker } from '@/app/[locale]/(portal)/tickets/new/ModulePicker';
import { SearchLabels } from '@/ui/components/SearchField';
import { Select } from '@/ui/components/select';
import { quickSearch } from '../../messages/ru.json';

const modules = Array.from({ length: 45 }, (_, n) => ({ value: String(n), label: 'Модуль ' + n }));
const render = (children: ReactNode) => renderToStaticMarkup(createElement(SearchLabels.Provider, { value: quickSearch }, children));

test('обычная форма с длинным списком модулей предлагает быстрый подбор и сохраняет имя поля', () => {
  const html = render(createElement(Select, { name: 'moduleId' },
    modules.map(({ value, label }) => createElement('option', { value, key: value }, label))));
  expect(html).toContain('name="moduleId"');
  expect(html).toContain('aria-haspopup="dialog"');
});

test('форма обращения клиента оставляет один собственный поиск модулей с недавними значениями', () => {
  const html = render(createElement(ModulePicker, {
    userId: 'client', modules, value: '', onChange: () => {},
    labels: { module: 'Модуль', none: 'Без модуля', search: 'Поиск', recent: 'Недавние', all: 'Все' },
  }));
  expect(html).toContain('type="search"');
  expect(html).not.toContain('aria-haspopup="dialog"');
});

test('у разделов внутри одного пространства подбор зависит от числа доступных разделов', () => {
  const group = (length: number, disabled = false) => createElement('optgroup', { label: 'Пространство', disabled },
    modules.slice(0, length).map(({ value, label }) => createElement('option', { value, key: value }, label)));
  const field = (length: number) => render(createElement(Select, { name: 'section' }, group(length), group(45, true)));
  expect(field(8)).not.toContain('aria-haspopup="dialog"');
  expect(field(9)).toContain('aria-haspopup="dialog"');
});

test('при изменении 9, 8, 9 вариантов корневой элемент Select остаётся тем же', () => {
  const roots = [9, 8, 9].map(length => {
    const html = render(createElement(Select, { defaultValue: '7' },
      modules.slice(0, length).map(({ value, label }) => createElement('option', { value, key: value }, label))));
    return html.match(/^<(\w+)/)?.[1];
  });
  expect(new Set(roots).size).toBe(1);
});
