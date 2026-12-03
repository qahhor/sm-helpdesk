import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { DocView } from '@/ui/doc/DocView';
import { loadWidgetImage } from '@/ui/widget/help-image';

test('ссылка на доступную статью в панели открывается кнопкой, закрытая статья не показывает название', () => {
  const doc: SolutionDoc = { version: 1, blocks: [
    { type: 'articleLink', attrs: { id: 'widgetlink1', articleNumber: 1001 } },
    { type: 'articleLink', attrs: { id: 'widgetlink2', articleNumber: 1002 } },
  ] };
  const html = renderToStaticMarkup(<DocView doc={doc} labels={{ step: String, info: '', warning: '', articleUnavailable: 'Недоступно' }}
    articleLinks={(n) => n === 1001 ? { title: 'Следующий шаг', href: '/ru/help/a/1001' } : null} onArticleOpen={() => undefined} />);
  expect(html).toMatch(/<button[^>]*>Следующий шаг<\/button>/);
  expect(html).toContain('Недоступно');
  expect(html).not.toContain('href=');
});

test('медиа снимается при уходе, ответ после ухода не создаёт объектный адрес', async () => {
  const request = vi.fn(async () => new Response(new Blob(['pixels'], { type: 'image/png' })));
  const show = vi.fn();
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  try {
    const stop = loadWidgetImage(request, '/api/embed/help/1001/media/file', show);
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const [src] = show.mock.calls[0]!;
    expect(src).toMatch(/^blob:/);
    stop();
    expect(revoke).toHaveBeenCalledWith(src);
    const cancelled = loadWidgetImage(request, '/api/embed/help/1002/media/file', show);
    cancelled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(show).toHaveBeenCalledTimes(1);
  } finally {
    revoke.mockRestore();
  }
});
