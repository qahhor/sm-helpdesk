import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { pickerState } from '@/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/media-picker-state';

// HDK1 У10 и У11 (WCAG 2.4.3, 2.5.8, 4.1.2): фокус не теряется, у кнопок и картинок есть имя, ошибка отличается от пустоты.

const read = (file: string) => readFileSync(file, 'utf8');
const PICKER = 'src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/MediaPicker.tsx';

test('after "No" the reason group of the rating form gets the focus instead of the vanished button', () => {
  const form = read('src/ui/reader/FeedbackForm.tsx');
  expect(form).toMatch(/<fieldset ref=\{reasons\} tabIndex=\{-1\}/);
  expect(form).toMatch(/if \(step === 'reason'\) reasons\.current\?\.focus\(\)/);
});

test('clarify links of the site chat say they open a new tab and are 44 px tall', () => {
  const chat = read('src/ui/site-chat/SiteChat.tsx');
  const clarify = chat.slice(chat.indexOf('data-testid="site-chat-clarify"'), chat.indexOf('data-testid="site-chat-clarify"') + 900);
  expect(clarify).toContain('min-h-11');
  expect(clarify).toContain('labels.newTab');
  for (const locale of ['ru', 'uz', 'en']) expect(JSON.parse(read(`messages/${locale}.json`)).channels.site.chat.newTab, locale).toBeTruthy();
});

test('media picker buttons carry the file name, a failed list is an error, not an empty library', () => {
  const picker = read(PICKER);
  expect(picker).toMatch(/aria-label=\{labels\.pickOf\.replace\('\{name\}'/);
  expect(pickerState({ ok: true, items: [] })).toEqual({ kind: 'items', items: [] });
  expect(pickerState({ ok: false })).toEqual({ kind: 'failed' });
  expect(pickerState(null)).toEqual({ kind: 'failed' });
  for (const locale of ['ru', 'uz', 'en']) {
    const labels = JSON.parse(read(`messages/${locale}.json`)).agent.kb.media.picker;
    expect(labels.pickOf, locale).toContain('{name}');
    expect(labels.failed, locale).toBeTruthy();
  }
});

test('a widget image that has not loaded has a name or is not an image', () => {
  const reader = read('src/ui/widget/HelpReader.tsx');
  expect(reader).not.toMatch(/<span role="img" aria-label=\{alt\}/);
});

// HDK1 У11: пустой раздел справки без "0 статей" и выгрузки, с понятным пустым экраном; в обеих зонах.
test('an empty help section shows an empty state, no zero count and no download', async () => {
  const { sectionIsEmpty } = await import('@/ui/reader/section-empty');
  expect(sectionIsEmpty({ articles: [], children: [] })).toBe(true);
  expect(sectionIsEmpty({ articles: [], children: [{}] })).toBe(false);
  expect(sectionIsEmpty({ articles: [{}], children: [] })).toBe(false);
  for (const page of ['src/app/[locale]/(public)/kb/s/[ref]/page.tsx', 'src/app/[locale]/(portal)/help/s/[ref]/page.tsx']) {
    const text = read(page);
    expect(text, page).toMatch(/<EmptyState[^>]*text=\{t\('section\.empty'\)\}/);
    expect(text, page).toContain('count={empty ? undefined :');
  }
  expect(read('src/app/[locale]/(portal)/help/s/[ref]/page.tsx')).toContain('{!empty && <div id="export">');
  for (const locale of ['ru', 'uz', 'en']) expect(JSON.parse(read(`messages/${locale}.json`)).kbReader.section.empty, locale).toBeTruthy();
});
