import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import ru from '../../messages/ru.json';
import { GlossaryHintView } from '@/ui/doc/editor/SolutionEditor';

// Решение 0244, U-M11 и U-I4: подсказка глоссария. Живая область объявляет только термин (смену находки), а не строку с
// найденным словом: набор внутри слова не повторяет фразу. Замена называет сочетание клавиш Alt+Enter.

const h = ru.agent.kb.glossary.hint;
const labels = { found: h.found, term: h.term, noTerm: h.noTerm, replace: h.replace, noReplace: h.noReplace, shortcut: h.shortcut };
const hit = (found: string) => ({ start: 0, end: found.length, from: 1, to: 1 + found.length, termId: 't-order', found, replacement: 'Заказ', term: 'заказ', note: null });
const live = (html: string) => /<[^>]*aria-live="polite"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';

test('U-M11: живая область одна и не зависит от найденной формы слова', () => {
  const a = renderToStaticMarkup(<GlossaryHintView hit={hit('Заявка')} labels={labels} onReplace={() => undefined} />);
  const b = renderToStaticMarkup(<GlossaryHintView hit={hit('Заявкаа')} labels={labels} onReplace={() => undefined} />);
  expect(a.match(/aria-live/g)).toHaveLength(1);
  expect(live(a)).toBe(live(b));
  expect(live(a)).toContain('заказ');
});

test('U-I4: у замены названо сочетание Alt+Enter', () => {
  const html = renderToStaticMarkup(<GlossaryHintView hit={hit('Заявка')} labels={labels} onReplace={() => undefined} />);
  expect(html).toContain('aria-keyshortcuts="Alt+Enter"');
  expect(html).toContain(h.shortcut);
});
