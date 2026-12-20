import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ThreadMessage } from '@/app/[locale]/(agent)/agent/tickets/[number]/ThreadMessage';

function message(author: string, internal = false) {
  return renderToStaticMarkup(
    <ThreadMessage name="Алия Каримова" author={author} internal={internal} timestamp={<time>12:34</time>}>
      Проверили обмен
    </ThreadMessage>,
  );
}

test('Переписка: сторона определяется ролью, имя, время и инициалы видны с обеих сторон', () => {
  const client = message('client');
  const staff = message('staff');
  for (const html of [client, staff]) {
    expect(html).toContain('>АК<');
    expect(html).toContain('Алия Каримова');
    expect(html).toContain('<time>12:34</time>');
    expect(html).toContain('Проверили обмен');
  }
  expect(client).toContain('data-side="client"');
  expect(client).toContain('rounded-es-bubble-tail');
  expect(client).not.toContain('flex-row-reverse');
  expect(staff).toContain('data-side="staff"');
  expect(staff).toContain('rounded-ee-bubble-tail');
  expect(staff).toContain('flex-row-reverse');
  expect(staff).toContain('bg-selected');
});

test('Внутренняя заметка в основной ленте сохраняет отдельное оформление', () => {
  const html = message('staff', true);
  expect(html).toContain('data-side="note"');
  expect(html).toContain('bg-warning-bg');
  expect(html).not.toContain('>АК<');
  expect(html).not.toContain('bubble-tail');
});
