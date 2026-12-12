import { describe, expect, test } from 'vitest';
import { checkSolution, solutionBodyText } from '@/modules/hdk/checks';
import { parseSolutionDoc, type SolutionDoc } from '@/modules/hdk/doc-schema';
import { draftSourceBlocks } from '@/modules/hdk/draft';
import { glossaryInDoc } from '@/modules/hdk/glossary-match';
import { extractLinks } from '@/modules/hdk/link-extract';
import { qualityBlocksOf } from '@/modules/hdk/quality-plan';
import { docxEntries } from '@/modules/hdk/transfer/docx';
import { markdownParts } from '@/modules/hdk/transfer/markdown';
import type { TransferExportDocument } from '@/modules/hdk/transfer/model';
import { applySegments, textSegments } from '@/modules/hdk/translation';

// EXT1-4b (решение 0345): вкладки и колонки проходят все пути текста статьи: индекс поиска (текст всех вкладок, не
// только первой), перевод (название вкладки своим куском), проверка качества, черновик AI, глоссарий, ссылки,
// выгрузка в Markdown и Word (вкладки подряд с названием).

const t = (text: string) => [{ type: 'text', text }];
const doc: SolutionDoc = parseSolutionDoc({
  version: 1,
  blocks: [
    {
      type: 'tabs',
      attrs: { id: 'tabs0000001' },
      content: [
        { type: 'tab', attrs: { id: 'tab00000001' }, content: [{ type: 'tabTitle', content: t('Windows') }, { type: 'paragraph', attrs: { id: 'ptab0000001' }, content: t('Откройте меню Пуск.') }] },
        {
          type: 'tab',
          attrs: { id: 'tab00000002' },
          content: [
            { type: 'tabTitle', content: t('Android') },
            { type: 'paragraph', attrs: { id: 'ptab0000002' }, content: [{ type: 'text', text: 'Скачайте приложение', marks: [{ type: 'link', attrs: { href: 'https://smartup.uz/app' } }] }] },
          ],
        },
      ],
    },
    {
      type: 'columns',
      attrs: { id: 'cols0000001' },
      content: [
        { type: 'column', content: [{ type: 'paragraph', attrs: { id: 'pcol0000001' }, content: t('Было: отчёт вручную.') }] },
        { type: 'column', content: [{ type: 'paragraph', attrs: { id: 'pcol0000002' }, content: t('Стало: отчёт сам.') }] },
      ],
    },
  ],
});

describe('вкладки и колонки в путях текста статьи', () => {
  test('индекс поиска берёт названия и текст всех вкладок и колонок', () => {
    const text = solutionBodyText(doc);
    for (const piece of ['Windows', 'Откройте меню Пуск.', 'Android', 'Скачайте приложение', 'Было: отчёт вручную.', 'Стало: отчёт сам.']) expect(text).toContain(piece);
  });

  test('перевод: название вкладки отдельным куском, перевод возвращается на место', () => {
    const segments = textSegments(doc);
    expect(segments).toContainEqual({ id: 'tab00000002.title', text: 'Android' });
    expect(segments.map((s) => s.text)).toContain('Стало: отчёт сам.');
    const answer = new Map(segments.map((s) => [s.id, `${s.text} (uz)`]));
    answer.set('tab00000002.title', 'Android (uz)');
    answer.set('pcol0000002.0', 'Endi: hisobot o‘zi.');
    const translated = applySegments(doc, answer);
    expect(translated).not.toBeNull();
    const tab = (translated!.blocks[0] as { content: { content: { content?: { text: string }[] }[] }[] }).content[1]!;
    expect(tab.content[0]!.content![0]!.text).toBe('Android (uz)');
    expect(solutionBodyText(translated!)).toContain('Endi: hisobot o‘zi.');
  });

  test('проверка качества и черновик AI видят текст вкладок', () => {
    const quality = qualityBlocksOf({ title: 'Заголовок', summary: 'Коротко', doc });
    expect(quality.map((b) => [b.id, b.kind])).toEqual(
      expect.arrayContaining([
        ['tab00000001', 'tab'],
        ['ptab0000002', 'paragraph'],
        ['pcol0000002', 'paragraph'],
      ]),
    );
    const draft = draftSourceBlocks(doc);
    expect(draft).toContainEqual({ kind: 'tab', text: 'Android' });
    expect(draft).toContainEqual({ kind: 'paragraph', text: 'Стало: отчёт сам.' });
  });

  test('ссылки и глоссарий внутри вкладок находятся, название вкладки ссылкой не считается', () => {
    expect(extractLinks(doc).map((link) => link.blockId)).toEqual(['ptab0000002']);
    const hits = glossaryInDoc(doc, 'ru', [{ termId: 'g1', terms: { ru: 'автоматически' }, allowed: {}, forbidden: { ru: ['вручную'] }, note: null }]);
    expect(hits.map((hit) => hit.blockId)).toEqual(['pcol0000001']);
    expect(checkSolution({ title: 'Заголовок', doc }, { allowedDomains: ['smartup.uz'] }).filter((f) => f.kind === 'link')).toEqual([]);
  });

  test('выгрузка: вкладки подряд с названием, колонки одна за другой', () => {
    const model: TransferExportDocument = {
      title: 'Выгрузка',
      locale: 'ru',
      scope: 'article',
      images: {},
      articleLinks: {},
      articles: [{ number: 1, title: 'Статья', locale: 'ru', productVersion: null, publishedOn: '2026-12-12', summary: '', url: 'https://example.test/kb/1', sections: [], doc }],
    } as TransferExportDocument;
    const { text } = markdownParts(model);
    expect(text).toMatch(/\*\*Windows\*\*\n\nОткройте меню Пуск\.\n\n\*\*Android\*\*\n\n\[Скачайте приложение\]/);
    expect(text.indexOf('Было: отчёт вручную.')).toBeLessThan(text.indexOf('Стало: отчёт сам.'));
    const files = docxEntries(model);
    const xml = Buffer.from(files.get('word/document.xml')!).toString();
    for (const piece of ['Windows', 'Android', 'Стало: отчёт сам.']) expect(xml).toContain(piece);
  });
});
