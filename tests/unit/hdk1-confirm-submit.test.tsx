import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';

// HDK1 У5 (решение 0513): необратимое действие в форме подтверждается вопросом в строке, как "Отклонить версию".
// Первое нажатие только спрашивает: до ответа кнопка не отправляет форму.
test('ConfirmSubmit: до вопроса кнопка type="button" с именем, вопроса и отправки нет', () => {
  const html = renderToStaticMarkup(
    <form>
      <ConfirmSubmit label="Удалить" ariaLabel="Удалить раздел Касса" question="Удалить раздел? Это не отменить." confirm="Удалить" cancel="Отмена" name="remove" value="1" />
    </form>,
  );
  expect(html).toMatch(/<button[^>]*type="button"[^>]*aria-label="Удалить раздел Касса"|<button[^>]*aria-label="Удалить раздел Касса"[^>]*type="button"/);
  expect(html).not.toContain('type="submit"');
  expect(html).not.toContain('Это не отменить');
});
