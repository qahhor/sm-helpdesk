import { expect, test } from 'vitest';
import { readAnswerPayload } from '@/ui/kb/search-client';

// HDK1 Б6: признаки перевода источника доходят до браузера; без признаков источник обычный.
test('the answer payload keeps the machine and outdated marks of a source', () => {
  const source = { number: 1, slug: 's', title: 'T', summary: '', locale: 'en', type: 'instruction' };
  const read = readAnswerPayload({ status: 'answered', leadId: 'steps', blocks: [{ article: 1, block: { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'x' }] } }], sources: [{ ...source, machine: true, outdated: true }, source] });
  expect(read?.status).toBe('answered');
  if (read?.status !== 'answered') return;
  expect(read.sources[0]).toMatchObject({ machine: true, outdated: true });
  expect(read.sources[1]?.machine).toBeUndefined();
  expect(read.sources[1]?.outdated).toBeUndefined();
});
