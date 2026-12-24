import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { templateUnsaved, templateValuesOf } from '@/app/[locale]/(agent)/agent/settings/templates/template-values';

// Форма шаблона ответа в настройках (HDK1 часть Е): закрытие вкладки с несохранённой правкой спрашивает браузер,
// как в шаблоне статьи agent/kb/templates.
const saved = { shortcut: 'hi', title: 'Привет', bodyRu: 'Текст', bodyUz: '', bodyEn: '', moduleId: '', isEnabled: true };

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

test('templateValuesOf читает поля формы, флажок включения по значению on', () => {
  expect(templateValuesOf(form({ shortcut: 'hi', title: 'Привет', bodyRu: 'Текст', moduleId: ' m1 ', isEnabled: 'on' }))).toEqual({ ...saved, moduleId: 'm1' });
  expect(templateValuesOf(form({})).isEnabled).toBe(false);
});

test('templateUnsaved: правка держит предупреждение, сохранённое и нетронутое нет', () => {
  expect(templateUnsaved(null, saved)).toBe(false);
  expect(templateUnsaved({ ...saved }, saved)).toBe(false);
  expect(templateUnsaved({ ...saved, bodyUz: 'Matn' }, saved)).toBe(true);
  expect(templateUnsaved({ ...saved, isEnabled: false }, saved)).toBe(true);
});

test('поля формы подключают useUnsavedGuard и следят за правкой', () => {
  const source = readFileSync('src/app/[locale]/(agent)/agent/settings/templates/TemplateFields.tsx', 'utf8');
  expect(source).toContain("from '@/ui/components/unsaved-guard'");
  expect(source).toContain('const dirty = templateUnsaved(draft, defaults)');
  expect(source).toContain('useUnsavedGuard(dirty)');
  expect(source).toMatch(/onChange=\{event => setCurrent\(templateValuesOf\(new FormData\(event\.currentTarget\)\)\)\}/);
});
