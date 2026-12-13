import { describe, expect, test } from 'vitest';
import {
  BLOCK_TYPES,
  collectArticleLinks,
  collectImageFileIds,
  DOC_IMAGES_MAX,
  DOC_TEXT_MAX_BYTES,
  MAX_BLOCKS,
  parseSolutionDoc,
  safeParseSolutionDoc,
  VIDEO_PROVIDERS,
  videoNodeFor,
} from '@/modules/hdk/doc-schema';
import everyBlock from '../fixtures/doc/every-block.json';

// Документ решения (план M5, решение 1 и задача 2; ТЗ 18.10): закрытый список блоков этапа 1, у каждого
// блока устойчивый идентификатор, ссылки только https и внутренние (план M5, задача 2), изображение это ссылка на
// строку hdk_article_files (решение 16), а не адрес.

const clone = <T>(value: T): T => structuredClone(value);
const p = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const doc = (...blocks: unknown[]) => ({ version: 1, blocks });
const rejected = (value: unknown) => expect(safeParseSolutionDoc(value).success).toBe(false);
const FILE = '019ab8c0-0000-7000-8000-0000000000aa';
const img = (id: string, attrs: Record<string, unknown> = {}) => ({ type: 'image', attrs: { id, fileId: FILE, alt: '', ...attrs } });

test('закрытый список блоков этапа 1 совпадает с планом M5 (задача 2)', () => {
  // Веха K1, задача 6: повторно используемый блок (решение 0206).
  // Веха K1, задача 1: полный набор KB-37 (решения 1 и 2 плана K1).
  expect([...BLOCK_TYPES].sort()).toEqual(
    ['bulletList', 'callout', 'heading', 'image', 'orderedList', 'paragraph', 'step', 'table', 'reusableBlock', 'video', 'codeBlock', 'details', 'articleLink', 'tabs', 'columns'].sort(),
  );
});

test('документ со всеми видами блоков проходит схему без изменений', () => {
  expect(parseSolutionDoc(clone(everyBlock))).toEqual(everyBlock);
});

test('пустой документ допустим', () => {
  expect(parseSolutionDoc(doc())).toEqual(doc());
});

test('шаг с изображением: изображение внутри шага после текста', () => {
  const step = { type: 'step', attrs: { id: 'step0000009' }, content: [p('pstep000009', 'Нажмите'), img('img00000009', { alt: 'Кнопка' })] };
  expect(parseSolutionDoc(doc(step)).blocks[0]).toEqual(step);
});

test('шаг начинается с текста, изображение первым не встаёт', () => {
  rejected(doc({ type: 'step', attrs: { id: 'step0000009' }, content: [img('img00000009')] }));
});

describe('отклоняется', () => {
  test('неизвестный блок', () => rejected(doc({ type: 'mermaid', attrs: { id: 'code0000001' }, content: [{ type: 'text', text: 'x' }] })));
  test('блок без идентификатора', () => rejected(doc({ type: 'paragraph', content: [{ type: 'text', text: 'x' }] })));
  test('короткий идентификатор', () => rejected(doc(p('abc', 'x'))));
  test('повтор идентификатора в документе', () => {
    rejected(doc(p('same0000001', 'a'), { type: 'callout', attrs: { id: 'callout0001', tone: 'info' }, content: [p('same0000001', 'b')] }));
  });
  test('заголовок первого уровня', () => rejected(doc({ type: 'heading', attrs: { id: 'h1000000001', level: 1 }, content: [{ type: 'text', text: 'x' }] })));
  test('неизвестная отметка текста', () => rejected(doc({ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: 'x', marks: [{ type: 'underline' }] }] })));
  test('лишний атрибут блока (стиль)', () => rejected(doc({ type: 'paragraph', attrs: { id: 'p0000000001', style: 'color:red' } })));
  test('лишнее поле узла', () => rejected(doc({ ...p('p0000000001', 'x'), html: '<b>x</b>' })));
  test('скрипт как блок', () => rejected(doc({ type: 'script', attrs: { id: 'script00001' }, content: [{ type: 'text', text: 'alert(1)' }] })));
  test.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://smartup.uz', '//evil.example/x', '/\\evil.example', 'data:text/html,<script>', 'vbscript:x', 'https://', 'mailto:', 'mailto:help@smartup.uz', 'ftp://smartup.uz/x', 'https://user:pass@smartup.uz/'])(
    'ссылка %s',
    (href) => rejected(doc({ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href } }] }] })),
  );
  // Изображение несёт только ссылку на файл решения: адрес (свой или чужой) в документ не попадает никогда.
  test.each(['https://evil.example/a.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)', '/ru/dev/editor/sample-image', 'file:///C:/a.png'])('изображение с адресом %s', (src) =>
    rejected(doc({ type: 'image', attrs: { id: 'img00000001', src, alt: '' } })),
  );
  test('изображение с адресом рядом со ссылкой на файл', () => rejected(doc(img('img00000001', { src: '/ru/x.png' }))));
  test.each([['без ссылки на файл', undefined], ['ссылка не uuid', '12'], ['ссылка с путём', '../019ab8c0-0000-7000-8000-0000000000aa'], ['пустая ссылка', '']])(
    'изображение %s',
    (_, fileId) => rejected(doc({ type: 'image', attrs: { id: 'img00000001', alt: '', ...(fileId === undefined ? {} : { fileId }) } })),
  );
  test('подпись изображения длиннее 300 знаков', () => rejected(doc(img('img00000001', { alt: 'x'.repeat(301) }))));
  test('скрипт в тексте не страшен, а узел с HTML отклоняется', () => {
    rejected(doc({ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'html', html: '<script>alert(1)</script>' }] }));
  });
  test('таблица без строк', () => rejected(doc({ type: 'table', attrs: { id: 'table000001' }, content: [] })));
  test('ячейка таблицы со списком внутри', () => {
    const list = { type: 'bulletList', attrs: { id: 'ul000000001' }, content: [{ type: 'listItem', content: [p('p0000000002', 'x')] }] };
    rejected(doc({ type: 'table', attrs: { id: 'table000001' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [list] }] }] }));
  });
  test('предупреждение неизвестного вида', () => rejected(doc({ type: 'callout', attrs: { id: 'callout0001', tone: 'danger' }, content: [p('p0000000001', 'x')] })));
  test('пустой текстовый узел', () => rejected(doc({ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: '' }] })));
  test(`больше ${MAX_BLOCKS} блоков`, () => rejected(doc(...Array.from({ length: MAX_BLOCKS + 1 }, (_, i) => p(`p${String(i).padStart(10, '0')}`, 'x')))));
  test('другая версия документа', () => rejected({ version: 2, blocks: [] }));
});

// Неизвестный атрибут отклоняется у каждого вида блока: атрибуты проверяются по виду блока.
const withExtra: [string, Record<string, unknown>][] = [
  ['heading', { type: 'heading', attrs: { id: 'h0000000001', level: 2, onclick: 'x' }, content: [{ type: 'text', text: 'x' }] }],
  ['paragraph', { type: 'paragraph', attrs: { id: 'p0000000001', class: 'x' } }],
  ['bulletList', { type: 'bulletList', attrs: { id: 'ul000000001', style: 'x' }, content: [{ type: 'listItem', content: [p('p0000000002', 'x')] }] }],
  ['orderedList', { type: 'orderedList', attrs: { id: 'ol000000001', start: 1, type: 'a' }, content: [{ type: 'listItem', content: [p('p0000000002', 'x')] }] }],
  ['listItem', { type: 'bulletList', attrs: { id: 'ul000000001' }, content: [{ type: 'listItem', attrs: { checked: true }, content: [p('p0000000002', 'x')] }] }],
  ['step', { type: 'step', attrs: { id: 'step0000001', number: 3 }, content: [p('p0000000002', 'x')] }],
  ['callout', { type: 'callout', attrs: { id: 'callout0001', tone: 'info', color: 'red' }, content: [p('p0000000002', 'x')] }],
  ['table', { type: 'table', attrs: { id: 'table000001', width: '100%' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p('p0000000002', 'x')] }] }] }],
  ['tableCell', { type: 'table', attrs: { id: 'table000001' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [100] }, content: [p('p0000000002', 'x')] }] }] }],
  ['image', img('img00000001', { title: 'x' })],
  ['link', { type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'https://smartup.uz', target: '_self' } }] }] }],
];
test.each(withExtra)('неизвестный атрибут: %s', (_, block) => rejected(doc(block)));

test('каждый допустимый вид блока проходит схему по отдельности', () => {
  const blocks = (everyBlock as { blocks: { type: string }[] }).blocks;
  // Видео в образце есть: перечень сайтов утверждён (решение владельца 0220, пункт 3).
  expect(new Set(blocks.map((b) => b.type))).toEqual(new Set(BLOCK_TYPES));
  for (const block of blocks) expect(safeParseSolutionDoc(doc(block)).success, block.type).toBe(true);
});

test('ссылки документа на файлы собираются из шагов и верхнего уровня', () => {
  expect(collectImageFileIds(parseSolutionDoc(clone(everyBlock)))).toEqual(['019ab8c0-0000-7000-8000-000000000001', '019ab8c0-0000-7000-8000-000000000002']);
  // Повтор одного файла даёт одну ссылку.
  expect(collectImageFileIds(parseSolutionDoc(doc(img('img00000001'), img('img00000002'))))).toEqual([FILE]);
});

test('допустимые ссылки: https и внутренние', () => {
  for (const href of ['https://smartup.uz/docs?a=1#b', '/help/a/12-slug', '/ru/tickets/new'])
    expect(safeParseSolutionDoc(doc({ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href } }] }] })).success).toBe(true);
});

// Веха K1, задача 1: новые блоки KB-37 и пределы KB-59 (план K1, решения 2 и 3).
describe('новые блоки K1', () => {
  const video = (attrs: Record<string, unknown>) => ({ type: 'video', attrs: { id: 'video000001', provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Как провести документ', ...attrs } });

  test('video accepts only listed providers and rejects a url attribute', () => {
    // Перечень утверждён владельцем (решение 0220, пункт 3): YouTube и Vimeo, только код поставщика и идентификатор.
    expect(VIDEO_PROVIDERS).toEqual(['youtube', 'vimeo']);
    expect(safeParseSolutionDoc(doc(video({}))).success).toBe(true);
    expect(safeParseSolutionDoc(doc(video({ provider: 'vimeo', videoId: '76979871' }))).success).toBe(true);
    for (const attrs of [
      { provider: 'rutube' },
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' },
      { videoId: 'https://evil.example/x' },
      { videoId: 'dQw4w9WgXcQ"onload="alert(1)' },
      { title: 'x'.repeat(201) },
      { title: 'a\u202eb' },
    ])
      rejected(doc(video(attrs)));
    // Суженный список пропускает только своего поставщика.
    const listed = videoNodeFor(['youtube']);
    expect(listed.safeParse(video({})).success).toBe(true);
    expect(listed.safeParse(video({ provider: 'rutube' })).success).toBe(false);
    expect(listed.safeParse(video({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })).success).toBe(false);
    expect(listed.safeParse(video({ videoId: 'javascript:alert(1)' })).success).toBe(false);
    expect(listed.safeParse(video({ videoId: '../../x' })).success).toBe(false);
  });

  test('codeBlock keeps plain text without marks', () => {
    const code = { type: 'codeBlock', attrs: { id: 'code0000001' }, content: [{ type: 'text', text: 'select 1\n  from dual' }] };
    expect(parseSolutionDoc(doc(code)).blocks[0]).toEqual(code);
    expect(parseSolutionDoc(doc({ type: 'codeBlock', attrs: { id: 'code0000001' } })).blocks).toHaveLength(1);
    rejected(doc({ ...code, content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }] }));
    // DOC1-1 (решение 0490): язык из закрытого списка и подпись; чужой язык и длинная подпись отклоняются.
    const titled = { ...code, attrs: { id: 'code0000001', language: 'sql', title: 'report.sql' } };
    expect(parseSolutionDoc(doc(titled)).blocks[0]).toEqual(titled);
    expect(parseSolutionDoc(doc({ ...code, attrs: { id: 'code0000001', language: 'bsl' } })).blocks[0]).toMatchObject({ attrs: { language: 'bsl' } });
    rejected(doc({ ...code, attrs: { id: 'code0000001', language: 'cobol' } }));
    rejected(doc({ ...code, attrs: { id: 'code0000001', title: 'x'.repeat(121) } }));
    rejected(doc({ ...code, attrs: { id: 'code0000001', title: 'a\u202eb' } }));
    rejected(doc({ ...code, attrs: { id: 'code0000001', language: null } }));
    rejected(doc({ ...code, attrs: { id: 'code0000001', theme: 'dark' } }));
    rejected(doc({ ...code, content: [{ type: 'hardBreak' }] }));
    rejected(doc({ ...code, content: [{ type: 'text', text: 'x'.repeat(20_001) }] }));
  });

  test('details needs a summary first and refuses nested details', () => {
    const summary = { type: 'detailsSummary', content: [{ type: 'text', text: 'Подробнее' }] };
    const details = (...content: unknown[]) => ({ type: 'details', attrs: { id: 'details0001' }, content });
    expect(safeParseSolutionDoc(doc(details(summary, p('pdetail0001', 'x')))).success).toBe(true);
    expect(safeParseSolutionDoc(doc(details(summary, img('img00000001'), { type: 'step', attrs: { id: 'step0000001' }, content: [p('pstep000001', 'x')] }))).success).toBe(true);
    rejected(doc(details(p('pdetail0001', 'x'))));
    rejected(doc(details(summary)));
    rejected(doc(details(summary, details(summary, p('pdetail0002', 'x')))));
    rejected(doc(details({ ...summary, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'https://smartup.uz' } }] }] }, p('pdetail0001', 'x'))));
    rejected(doc(details({ ...summary, attrs: { open: true } }, p('pdetail0001', 'x'))));
  });

  // EXT1-4b (решение 0345): вкладки 2-4 с названием и колонки 2-3, внутри обычные блоки без вложенных контейнеров.
  test('tabs need 2-4 tabs, each with a title first and a body', () => {
    const title = (text: string) => ({ type: 'tabTitle', content: [{ type: 'text', text }] });
    const tab = (n: number, ...content: unknown[]) => ({ type: 'tab', attrs: { id: `tab0000000${n}` }, content });
    const tabs = (...content: unknown[]) => ({ type: 'tabs', attrs: { id: 'tabs0000001' }, content });
    const two = [tab(1, title('Windows'), p('ptab0000001', 'a')), tab(2, title('Android'), p('ptab0000002', 'b'), img('img00000001'))];
    expect(safeParseSolutionDoc(doc(tabs(...two))).success).toBe(true);
    expect(safeParseSolutionDoc(doc(tabs(tab(1, { type: 'tabTitle' }, p('ptab0000001', 'a')), tab(2, title('B'), { type: 'step', attrs: { id: 'step0000001' }, content: [p('pstep000001', 'x')] })))).success).toBe(true);
    rejected(doc(tabs(two[0])));
    rejected(doc(tabs(...two, tab(3, title('C'), p('ptab0000003', 'c')), tab(4, title('D'), p('ptab0000004', 'd')), tab(5, title('E'), p('ptab0000005', 'e')))));
    rejected(doc(tabs(tab(1, p('ptab0000001', 'a')), two[1])));
    rejected(doc(tabs(tab(1, title('A')), two[1])));
    rejected(doc(tabs(tab(1, title('x'.repeat(61)), p('ptab0000001', 'a')), two[1])));
    rejected(doc(tabs(tab(1, title('A'), { type: 'heading', attrs: { id: 'htab0000001', level: 2 }, content: [{ type: 'text', text: 'x' }] }), two[1])));
    rejected(doc(tabs(tab(1, title('A'), tabs(...two)), tab(9, title('B'), p('ptab0000009', 'z')))));
    rejected(doc(tabs(two[0], { type: 'tab', content: [title('B'), p('ptab0000002', 'b')] })));
  });

  test('columns need 2-3 columns with blocks and refuse nesting', () => {
    const column = (...content: unknown[]) => ({ type: 'column', content });
    const columns = (...content: unknown[]) => ({ type: 'columns', attrs: { id: 'cols0000001' }, content });
    expect(safeParseSolutionDoc(doc(columns(column(p('pcol0000001', 'a')), column(img('img00000001'), p('pcol0000002', 'b'))))).success).toBe(true);
    rejected(doc(columns(column(p('pcol0000001', 'a')))));
    rejected(doc(columns(column(p('pcol0000001', 'a')), column(p('pcol0000002', 'b')), column(p('pcol0000003', 'c')), column(p('pcol0000004', 'd')))));
    rejected(doc(columns(column(), column(p('pcol0000002', 'b')))));
    rejected(doc(columns(column(columns(column(p('pcol0000005', 'x')), column(p('pcol0000006', 'y')))), column(p('pcol0000002', 'b')))));
    rejected(doc({ type: 'columns', content: [column(p('pcol0000001', 'a')), column(p('pcol0000002', 'b'))] }));
  });

  test('articleLink accepts a number only', () => {
    const link = (attrs: Record<string, unknown>) => ({ type: 'articleLink', attrs: { id: 'alink000001', ...attrs } });
    expect(safeParseSolutionDoc(doc(link({ articleNumber: 42 }))).success).toBe(true);
    rejected(doc(link({ articleNumber: '42' })));
    rejected(doc(link({ articleNumber: 0 })));
    rejected(doc(link({ articleNumber: 1.5 })));
    rejected(doc(link({ articleNumber: 42, href: '/ru/help/a/42' })));
    rejected(doc(link({ articleNumber: 42, title: 'Чужой заголовок' })));
    expect(collectArticleLinks(parseSolutionDoc(doc(link({ articleNumber: 42 }), { ...link({ articleNumber: 42 }), attrs: { id: 'alink000002', articleNumber: 42 } }, { ...link({}), attrs: { id: 'alink000003', articleNumber: 7 } })))).toEqual([42, 7]);
  });

  test('reusableBlock accepts a uuid only', () => {
    const block = (blockId: unknown) => ({ type: 'reusableBlock', attrs: { id: 'reuse0000001', blockId } });
    expect(safeParseSolutionDoc(doc(block('019ab8c0-0000-7000-8000-0000000000bb'))).success).toBe(true);
    rejected(doc(block('42')));
    rejected(doc(block('<script>')));
    rejected(doc({ ...block('019ab8c0-0000-7000-8000-0000000000bb'), content: [p('p0000000001', 'x')] }));
  });

  test(`document over ${DOC_TEXT_MAX_BYTES / 1000} KB of text is refused`, () => {
    // Кириллица: два байта на знак, предел считается в байтах UTF-8.
    const chunk = 'я'.repeat(5000);
    const fits = Array.from({ length: 20 }, (_, i) => p(`ptext${String(i).padStart(6, '0')}`, chunk));
    expect(safeParseSolutionDoc(doc(...fits)).success).toBe(true);
    rejected(doc(...fits, p('ptextover01', 'я')));
  });

  test(`document with ${DOC_IMAGES_MAX + 1} images is refused`, () => {
    const images = (n: number) => Array.from({ length: n }, (_, i) => img(`img${String(i).padStart(8, '0')}`));
    expect(safeParseSolutionDoc(doc(...images(DOC_IMAGES_MAX))).success).toBe(true);
    rejected(doc(...images(DOC_IMAGES_MAX + 1)));
    // Изображения внутри шагов и сворачиваемых блоков считаются вместе с верхним уровнем.
    const step = { type: 'step', attrs: { id: 'stepimg0001' }, content: [p('pstepimg001', 'x'), img('imgstep0001')] };
    rejected(doc(...images(DOC_IMAGES_MAX), step));
  });

  test('image caption over 300 chars is refused', () => {
    expect(safeParseSolutionDoc(doc(img('img00000001', { caption: 'Подпись' }))).success).toBe(true);
    expect(safeParseSolutionDoc(doc(img('img00000001', { caption: null }))).success).toBe(true);
    rejected(doc(img('img00000001', { caption: 'x'.repeat(301) })));
  });

  test('image alt loses direction overrides and invisible characters, NUL is refused (finding B5, decision 0218)', () => {
    const parsed = safeParseSolutionDoc(doc(img('img00000001', { alt: 'Окно\u202e скл\u200bада\u2066' })));
    expect(parsed.success && (parsed.data.blocks[0] as { attrs: { alt: string } }).attrs.alt).toBe('Окно склада');
    rejected(doc(img('img00000001', { alt: 'a\u0000b' })));
  });

  test('text with direction overrides or a NUL character is refused', () => {
    for (const bad of ['abc\u202edcba', 'x\u2066y', 'a\u0000b']) rejected(doc(p('p0000000001', bad)));
    rejected(doc({ type: 'codeBlock', attrs: { id: 'code0000001' }, content: [{ type: 'text', text: 'if (a\u202e) {}' }] }));
  });
});
