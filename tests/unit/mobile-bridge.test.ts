import { expect, test } from 'vitest';
import { postToApp } from '@/ui/widget/mobile-bridge';

// Мост страницы /m/report к приложению Smartup (план MOB1, задача 2). Пакета jsdom нет: окно это простой объект с теми
// же полями, что дают WKWebView (webkit.messageHandlers) и Android WebView (addJavascriptInterface).

test('iOS: сообщение объектом в обработчик smartupHub', () => {
  const sent: unknown[] = [];
  const win = { webkit: { messageHandlers: { smartupHub: { postMessage: (m: unknown) => sent.push(m) } } } };
  expect(postToApp({ type: 'unread', count: 3 }, win)).toBe(true);
  expect(sent).toEqual([{ type: 'unread', count: 3 }]);
});

test('Android: сообщение строкой JSON в SmartupHubAndroid', () => {
  const sent: unknown[] = [];
  const win = { SmartupHubAndroid: { postMessage: (m: unknown) => sent.push(m) } };
  expect(postToApp({ type: 'unread-releases', count: 1 }, win)).toBe(true);
  expect(sent).toEqual(['{"type":"unread-releases","count":1}']);
});

test('моста нет (обычный браузер) или он сломан: тихо ничего', () => {
  expect(postToApp({ type: 'unread', count: 1 }, {})).toBe(false);
  expect(postToApp({ type: 'unread', count: 1 }, { SmartupHubAndroid: { postMessage: () => { throw new Error('x'); } } })).toBe(false);
  expect(postToApp({ type: 'unread', count: 1 }, { webkit: { messageHandlers: {} } })).toBe(false);
});

test('неверное число не уходит', () => {
  const sent: unknown[] = [];
  const win = { SmartupHubAndroid: { postMessage: (m: unknown) => sent.push(m) } };
  for (const count of [-1, 1.5, Number.NaN, 2 ** 53]) expect(postToApp({ type: 'unread', count }, win)).toBe(false);
  expect(sent).toEqual([]);
});
