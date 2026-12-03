import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ExportControls } from '@/ui/reader/ExportControls';
import ru from '../../messages/ru.json';

test('у читателя есть подписанный выбор трёх форматов и область состояния задания', () => {
  const labels = ru.kbReader.export;
  const html = renderToStaticMarkup(<ExportControls target="section" number={42} locale="uz" labels={labels} />);
  expect(html).toContain(labels.format);
  expect(html).toContain(labels.start);
  for (const format of ['pdf', 'docx', 'markdown']) expect(html).toContain(`value="${format}"`);
  expect(html.match(/role="status"/g)).toHaveLength(1);
  expect(html).not.toContain('/download');
});
