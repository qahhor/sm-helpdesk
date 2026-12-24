import type { SearchIndexSnapshot } from '@/modules/hdc/api';

export const KINDS = ['synonyms', 'stems', 'curation'] as const;

export function changeCount(text: string) {
  return text.split('\n').filter(row => row.trim() && !row.trimStart().startsWith('#')).length;
}

export function insertSample(text: string, sample: string) {
  return text + (text && !text.endsWith('\n') ? '\n' : '') + sample;
}

export function editorRange(text: string, line: number) {
  const lines = text.split('\n');
  const start = lines.slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0);
  return { start, end: start + (lines[line - 1]?.length ?? 0) };
}

// Порог наблюдения search_lag в ops-watch. Очередь изменений не проверяет доступность Typesense.
export function indexStatus(provider: SearchIndexSnapshot['provider'], queue: SearchIndexSnapshot['queue']) {
  if (provider === 'postgres') return 'stored';
  if (provider === 'stub') return 'test';
  if (!queue) return 'unknown';
  if (queue.dropped) return 'failed';
  if (queue.lagSec > 300) return 'delayed';
  return queue.pending ? 'waiting' : 'empty';
}

export const tones = {
  stored: 'gray', test: 'purple', unknown: 'orange', failed: 'danger', delayed: 'orange', waiting: 'blue', empty: 'teal',
} as const;
