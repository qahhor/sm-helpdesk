import { parseFragment } from 'parse5';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { FormField } from '@/ui/components/form-field';

test('подпись указывает на своё поле даже при одинаковых именах', () => {
  const form = parseFragment(renderToStaticMarkup(
    <>
      <FormField name="title" label="Первый заголовок" />
      <FormField name="title" label="Второй заголовок" />
    </>,
  ));
  const idByField = form.childNodes.map((wrapper) => {
    if (!('childNodes' in wrapper)) throw new Error('Expected wrapper');
    const [label, input] = wrapper.childNodes;
    if (!label || !input || !('attrs' in label) || !('attrs' in input)) throw new Error('Expected label and input');
    const id = input.attrs.find((attr) => attr.name === 'id')?.value;
    expect(id).toBeTruthy();
    expect(label.attrs.find((attr) => attr.name === 'for')?.value).toBe(id);
    return id;
  });
  expect(new Set(idByField).size).toBe(2);
});

test('внешнее описание сохраняется вместе с подсказкой и ошибкой', () => {
  const html = renderToStaticMarkup(
    <FormField name="title" label="Заголовок" hint="Подсказка" error="Ошибка" aria-describedby="external" aria-invalid={false} />,
  );
  const ids = html.match(/aria-describedby="([^"]+)"/)?.[1].split(' ');
  expect(ids).toHaveLength(3);
  expect(ids).toContain('external');
  for (const id of ids!.filter((id) => id !== 'external')) expect(html).toContain(`id="${id}"`);
  expect(html).toContain('aria-invalid="true"');
});

test('внешнее состояние ошибки сохраняется без сообщения поля', () => {
  const html = renderToStaticMarkup(<FormField name="title" label="Заголовок" aria-invalid="grammar" />);
  expect(html).toContain('aria-invalid="grammar"');
});
