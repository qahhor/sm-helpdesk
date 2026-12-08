import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ChannelIcon } from '@/app/[locale]/(agent)/agent/tickets/[number]/ChannelIcon';

// Значок канала у сообщения в ленте сотрудника (CH-53; проверка 08.12.2026): рядом со значком видимое название канала
// мелким текстом, чтобы зрячий с клавиатуры или касанием видел канал без наведения; подпись для диктора прежняя.

test('значок канала с видимым названием и подписью для экранного диктора', () => {
  const html = renderToStaticMarkup(<ChannelIcon kind="telegram" name="Telegram" label="Канал: Telegram" />);
  expect(html).toMatch(/role="img"[^>]*aria-label="Канал: Telegram"/);
  expect(html).toMatch(/<span[^>]*class="[^"]*text-xs[^"]*"[^>]*>Telegram<\/span>/);
  expect(html).toContain('data-channel="telegram"');
});
