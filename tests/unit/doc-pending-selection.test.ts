import { expect, test } from 'vitest';
import { syncSelectionBeforeKey } from '@/ui/doc/editor/pending-selection';

// Клавиша после щелчка (tests/e2e/editor-trial.spec.ts, проверка 6): перед обработкой клавиши редактор сам доставляет
// ProseMirror событие selectionchange, чтобы тот прочитал место курсора из документа. Здесь правило обработчика:
// событие уходит документу редактора, набор через IME не трогается, клавишу обработчик не забирает.

function setup(composing = false) {
  const ownerDocument = new EventTarget();
  const seen: string[] = [];
  ownerDocument.addEventListener('selectionchange', (event) => seen.push(event.type));
  return { view: { composing, dom: { ownerDocument } }, seen };
}

test('a key outside composition delivers selectionchange to the editor document and stays unhandled', () => {
  const { view, seen } = setup();
  expect(syncSelectionBeforeKey(view, { isComposing: false, keyCode: 13 })).toBe(false);
  expect(seen).toEqual(['selectionchange']);
});

test('keys of an input method composition are left alone', () => {
  const composingView = setup(true);
  expect(syncSelectionBeforeKey(composingView.view, { isComposing: false, keyCode: 13 })).toBe(false);
  expect(composingView.seen).toEqual([]);
  const composingEvent = setup();
  expect(syncSelectionBeforeKey(composingEvent.view, { isComposing: true, keyCode: 13 })).toBe(false);
  expect(composingEvent.seen).toEqual([]);
  // Код 229: клавишу обрабатывает способ ввода (IME, экранная клавиатура).
  const imeKey = setup();
  expect(syncSelectionBeforeKey(imeKey.view, { isComposing: false, keyCode: 229 })).toBe(false);
  expect(imeKey.seen).toEqual([]);
});
