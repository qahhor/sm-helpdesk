import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { nextTabKey, PanelTabs } from '@/ui/components/PanelTabs';

// Вкладки на одной странице (решение 0674): разметка WAI-ARIA Tabs и переход клавишами. Память вкладки, якоря и фокус
// проверяет браузерный тест hdk3-kb-read.
const tabs = [
  { key: 'check', label: 'Проверка', content: <input name="note" /> },
  { key: 'history', label: 'История', content: <p id="versions">Версии</p> },
  { key: 'links', label: 'Связи', content: <p>Ссылки</p> },
];
const html = (props: Partial<Parameters<typeof PanelTabs>[0]> = {}) => renderToStaticMarkup(<PanelTabs label="Разделы статьи" tabs={tabs} {...props} />);
const tabOf = (out: string, key: string) => out.match(new RegExp(`<button[^>]*data-panel-tab="${key}"[^>]*>`))![0];
const panelOf = (out: string, key: string) => out.match(new RegExp(`<div[^>]*data-tab-panel="${key}"[^>]*>`))![0];

test('открыта первая вкладка, остальные скрыты, но их содержимое на странице', () => {
  const out = html();
  expect(out).toMatch(/role="tablist"[^>]*aria-label="Разделы статьи"/);
  expect(tabOf(out, 'check')).toMatch(/aria-selected="true"/);
  expect(tabOf(out, 'check')).toMatch(/tabindex="0"/i);
  expect(tabOf(out, 'history')).toMatch(/aria-selected="false"/);
  expect(tabOf(out, 'history')).toMatch(/tabindex="-1"/i);
  expect(panelOf(out, 'check')).not.toContain('hidden=');
  expect(panelOf(out, 'history')).toContain('hidden=""');
  expect(out).toContain('Версии');
});

test('вкладка и её содержимое связаны в обе стороны', () => {
  const out = html();
  for (const { key } of tabs) {
    const id = tabOf(out, key).match(/ id="([^"]+)"/)![1];
    expect(tabOf(out, key)).toContain(`aria-controls="${id}-panel"`);
    expect(panelOf(out, key)).toContain(`aria-labelledby="${id}"`);
    expect(panelOf(out, key)).toContain(`id="${id}-panel"`);
  }
});

test('начальная вкладка из адреса; неизвестная открывает первую; без вкладок ничего не рисуется', () => {
  expect(panelOf(html({ initial: 'links', pinned: true }), 'links')).not.toContain('hidden=');
  expect(panelOf(html({ initial: 'none' }), 'check')).not.toContain('hidden=');
  expect(html({ tabs: [] })).toBe('');
});

test('стрелки идут по кругу, Home и End на края, остальные клавиши не перехватываются', () => {
  const keys = ['a', 'b', 'c'];
  expect(['ArrowRight', 'ArrowLeft', 'Home', 'End'].map((key) => nextTabKey(keys, 'c', key))).toEqual(['a', 'b', 'a', 'c']);
  expect(nextTabKey(keys, 'a', 'ArrowLeft')).toBe('c');
  for (const key of ['Tab', 'Enter', 'ArrowDown', 'x']) expect(nextTabKey(keys, 'a', key)).toBeUndefined();
});
