import { expect, test } from 'vitest';
import { checkChangedSince, liveCheckUrl } from '@/ui/realtime/poll-check';

// Запасной опрос страницы обращения (аудит 06.12.2026, П1): раз в 5 секунд вкладка сначала спрашивает дешёвую
// проверку "обращение изменилось после показа", и только при изменении перечитывает страницу.

test('адрес проверки: адрес потока обращения с признаком check и временем показа', () => {
  expect(liveCheckUrl('/api/stream?topic=ticket&ticket=42', '2026-12-06T10:00:00.000Z')).toBe(
    '/api/stream?topic=ticket&ticket=42&check=1&since=2026-12-06T10%3A00%3A00.000Z',
  );
});

test('проверка возвращает ответ сервера: изменилось или нет и время проверки', async () => {
  const calls: string[] = [];
  const fetchStub = async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ changed: false, at: '2026-12-06T10:00:05.000Z' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  expect(await checkChangedSince('/api/stream?topic=ticket&ticket=42', '2026-12-06T10:00:00.000Z', fetchStub)).toEqual({ changed: false, at: '2026-12-06T10:00:05.000Z' });
  expect(calls).toHaveLength(1);
});

test('ошибка сети или ответа: изменений не знаем, страница не перечитывается', async () => {
  const failing = async () => {
    throw new Error('offline');
  };
  expect(await checkChangedSince('/api/stream?topic=ticket&ticket=42', '2026-12-06T10:00:00.000Z', failing)).toBeNull();
  const refused = async () => new Response('{}', { status: 503 });
  expect(await checkChangedSince('/api/stream?topic=ticket&ticket=42', '2026-12-06T10:00:00.000Z', refused)).toBeNull();
  const broken = async () => new Response(JSON.stringify({ changed: 'yes' }), { status: 200 });
  expect(await checkChangedSince('/api/stream?topic=ticket&ticket=42', '2026-12-06T10:00:00.000Z', broken)).toBeNull();
});
