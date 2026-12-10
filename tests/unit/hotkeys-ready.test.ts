import { afterEach, expect, test } from 'vitest';
import { createKeysGate, holdHotkeys, markHotkeysReady } from '@/ui/hotkeys/bus';

// Отметка готовности клавиш html[data-hotkeys=ready] (UX7-г, П4; решения 0291, 0320): оболочка ставит её, только
// пока ни одна страница не держит клавиши. Страница с заготовкой держит их, пока на экране нет её содержимого:
// при первом показе (содержимое под Suspense оживает позже оболочки) и при смене обращения или списка.

const cleanups: (() => void)[] = [];
const root = () => ({ dataset: {} as Record<string, string | undefined> });
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

test('без удержания оболочка ставит отметку сразу и снимает при уходе', () => {
  const html = root();
  const stop = markHotkeysReady(html);
  expect(html.dataset.hotkeys).toBe('ready');
  stop();
  expect(html.dataset.hotkeys).toBeUndefined();
});

test('удержание снимает отметку и возвращает её после последнего отпускания; повторное отпускание ничего не меняет', () => {
  const html = root();
  cleanups.push(markHotkeysReady(html));
  const a = holdHotkeys();
  const b = holdHotkeys();
  expect(html.dataset.hotkeys).toBeUndefined();
  a();
  a();
  expect(html.dataset.hotkeys).toBeUndefined();
  b();
  expect(html.dataset.hotkeys).toBe('ready');
});

test('удержание до появления оболочки: отметки нет, пока страница не отпустит', () => {
  const release = holdHotkeys();
  const html = root();
  cleanups.push(markHotkeysReady(html));
  expect(html.dataset.hotkeys).toBeUndefined();
  release();
  expect(html.dataset.hotkeys).toBe('ready');
});

test('ворота страницы: держат, пока нет содержимого; смена содержимого снова держит до прихода нового', () => {
  const html = root();
  cleanups.push(markHotkeysReady(html));
  const gate = createKeysGate();
  gate.open();
  // Первый показ: оболочка ожила, содержимое под Suspense ещё нет.
  expect(html.dataset.hotkeys).toBeUndefined();
  const leaveFirst = gate.arrive();
  expect(html.dataset.hotkeys).toBe('ready');
  // Другое обращение: старое содержимое ушло, на экране заготовка.
  leaveFirst();
  expect(html.dataset.hotkeys).toBeUndefined();
  const leaveSecond = gate.arrive();
  expect(html.dataset.hotkeys).toBe('ready');
  // Повторный вызов "ушло" (двойной запуск эффектов в режиме разработки) не держит клавиши.
  leaveFirst();
  expect(html.dataset.hotkeys).toBe('ready');
  // Уход со страницы: ворота закрыты, отметка не зависит от остатка содержимого.
  gate.close();
  leaveSecond();
  expect(html.dataset.hotkeys).toBe('ready');
});

test('закрытые ворота не держат клавиши; повторное открытие после закрытия держит снова', () => {
  const html = root();
  cleanups.push(markHotkeysReady(html));
  const gate = createKeysGate();
  gate.open();
  gate.close();
  expect(html.dataset.hotkeys).toBe('ready');
  gate.open();
  expect(html.dataset.hotkeys).toBeUndefined();
  gate.close();
  expect(html.dataset.hotkeys).toBe('ready');
});
