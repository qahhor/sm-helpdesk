import { readFileSync } from 'node:fs';
import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { parseSolutionDoc, type SolutionDoc } from '@/modules/hdk/doc-schema';
import { solutionTemplate } from '@/modules/hdk/template';
import { DocTabs } from '@/ui/doc/DocTabs';
import { DocView, type DocViewLabels } from '@/ui/doc/DocView';
import everyBlock from '../fixtures/doc/every-block.json';

// Отрисовка документа решения на сервере компонентами, без HTML (план M5, задача 1, проверка 5; ТЗ 18.10).
// Строка разметки здесь появляется только в тесте, чтобы проверить итог: сама отрисовка отдаёт дерево React.

const labels: DocViewLabels = { warning: 'Внимание', info: 'Заметка', step: (n) => `Шаг ${n}` };
const doc = parseSolutionDoc(structuredClone(everyBlock));
// Адрес файла решения строит страница: клиенту /help/a/{ref}/files/{id}, сотруднику свой адрес (решение 16).
const imageSrc = (fileId: string) => `/ru/help/a/12-ostatki/files/${fileId}`;
const html = renderToStaticMarkup(<DocView doc={doc} labels={labels} imageSrc={imageSrc} />);

test('каждый вид блока рисуется своим элементом', () => {
  // Читаемый якорь из текста заголовка, прежний b-{id} внутри заголовка (план IMP2, решение 7).
  expect(html).toMatch(/<h2 id="chto-vidit-polzovatel"[^>]*><span id="b-h2what00001"><\/span>/);
  expect(html).toMatch(/<h3 id="pochemu-tak-proiskhodit"[^>]*><span id="b-h3why000001"><\/span>/);
  expect(html).toMatch(/<ul[^>]*data-block="ulwhy000001"/);
  expect(html).toMatch(/<ol[^>]*data-block="olwhy000001"[^>]*start="3"/);
  expect(html).toMatch(/<ol[^>]*data-block="olnested001"/);
  expect(html).toMatch(/<aside[^>]*data-tone="warning"[^>]*>.*Внимание/);
  expect(html).toMatch(/<aside[^>]*data-tone="info"[^>]*>.*Заметка/);
  expect(html).toMatch(/<table[^>]*data-block="table000001"/);
  expect(html).toContain('<th');
  expect(html).toContain('<td');
  expect(html).toContain('<code>ORA-20001</code>');
  expect(html).toContain('<strong>не сбой</strong>');
  expect(html).toContain('<em>проверка остатка</em>');
  expect(html).toContain('<br/>');
});

test('шаги идут нумерованным списком, изображение внутри шага', () => {
  const steps = html.match(/<ol[^>]*data-steps[^>]*>(.*?)<\/ol>/)?.[1] ?? '';
  expect(steps.match(/<li/g)).toHaveLength(2);
  expect(steps).toMatch(/<li[^>]*data-block="step0000001".*<img[^>]*src="\/ru\/help\/a\/12-ostatki\/files\/019ab8c0-0000-7000-8000-000000000001"[^>]*alt="Раздел Остатки"/);
  expect(steps).toContain('Шаг 1');
  expect(steps).toContain('Шаг 2');
});

test('внешняя ссылка открывается без доступа к странице портала, внутренняя как обычная', () => {
  expect(html).toMatch(/<a href="https:\/\/smartup\.uz\/docs" rel="noopener noreferrer nofollow" target="_blank">документации<\/a>/);
  expect(html).toContain('<a href="/help/a/12-ostatki">соседнем решении</a>');
});

test('текст документа выводится как текст: разметка в нём экранируется', () => {
  const hostile: SolutionDoc = parseSolutionDoc({
    version: 1,
    blocks: [{ type: 'paragraph', attrs: { id: 'p0000000001' }, content: [{ type: 'text', text: '<script>alert(1)</script><img src=x onerror=alert(1)>' }] }],
  });
  const out = renderToStaticMarkup(<DocView doc={hostile} labels={labels} />);
  expect(out).not.toContain('<script');
  expect(out).not.toContain('<img');
  expect(out).toContain('&lt;script&gt;');
});

test('без адреса файла изображение показывается заглушкой с подписью, без img', () => {
  const out = renderToStaticMarkup(<DocView doc={doc} labels={labels} />);
  expect(out).not.toContain('<img');
  expect(out).toMatch(/<div[^>]*data-block="img00000001"[^>]*role="img"[^>]*aria-label="Раздел Остатки"/);
  // Адрес, который страница не смогла построить (файл недоступен), тоже даёт заглушку.
  expect(renderToStaticMarkup(<DocView doc={doc} labels={labels} imageSrc={() => null} />)).not.toContain('<img');
});

/** Обходит дерево элементов, вызывая компоненты-функции, и собирает все свойства. */
function collectProps(node: ReactNode, into: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) node.forEach((child) => collectProps(child, into));
  else if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    into.push(props);
    // Клиентские вкладки (EXT1-4b) с хуками вне React не вызываются: их содержимое приходит готовыми панелями.
    if (node.type === DocTabs) collectProps(props.panels as ReactNode, into);
    else if (typeof node.type === 'function') collectProps((node.type as (p: unknown) => ReactNode)(props), into);
    else collectProps(props.children as ReactNode, into);
  }
  return into;
}

test('в дереве отрисовки нет ни одной вставки HTML строкой', () => {
  const props = collectProps(DocView({ doc, labels, imageSrc }));
  expect(props.length).toBeGreaterThan(50);
  for (const p of props) expect(p).not.toHaveProperty('dangerouslySetInnerHTML');
});

test('отрисовка не тянет редактор и не собирает HTML', () => {
  const source = readFileSync('src/ui/doc/DocView.tsx', 'utf8');
  expect(source).not.toMatch(/@tiptap|prosemirror|generateHTML|innerHTML|dangerouslySetInnerHTML|use client/);
});

test('пустые разделы клиенту не показываются: заголовок без содержимого до следующего заголовка того же уровня или конца', () => {
  const heading = (id: string, level: 2 | 3, text: string) => ({ type: 'heading', attrs: { id, level }, content: [{ type: 'text', text }] });
  const paragraph = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
  const sections = parseSolutionDoc({
    version: doc.version,
    blocks: [
      heading('hempty000001', 2, 'Пустой раздел'),
      heading('hfull0000001', 2, 'Причина'),
      paragraph('pfull0000001', 'Не задан склад.'),
      heading('hparent00001', 2, 'Решение'),
      heading('hchildempty1', 3, 'Пустой подраздел'),
      heading('hchildfull01', 3, 'Подраздел с текстом'),
      paragraph('pchild000001', 'Откройте настройки.'),
      heading('hlastempty01', 2, 'Если не помогло'),
    ],
  });
  const all = renderToStaticMarkup(<DocView doc={sections} labels={labels} />);
  expect(all).toContain('Пустой раздел');
  const shown = renderToStaticMarkup(<DocView doc={sections} labels={labels} hideEmptySections />);
  expect(shown).not.toContain('Пустой раздел');
  expect(shown).not.toContain('Пустой подраздел');
  expect(shown).not.toContain('Если не помогло');
  // Раздел, у которого есть подраздел с текстом, остаётся вместе с ним.
  for (const text of ['Причина', 'Не задан склад.', 'Решение', 'Подраздел с текстом', 'Откройте настройки.']) expect(shown).toContain(text);
});

// Проверка интерфейса, второй проход (F5): заготовка кладёт под заголовки пустой абзац и пустой шаг, и раздел с ними
// считался заполненным.
test('заготовка решения без правок не даёт клиенту ни одного заголовка, заполненный раздел остаётся', () => {
  let n = 0;
  const template = solutionTemplate({ what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' }, () => `tpl${String(++n).padStart(8, '0')}`);
  const untouched = renderToStaticMarkup(<DocView doc={parseSolutionDoc(template)} labels={labels} hideEmptySections />);
  expect(untouched).not.toContain('<h2');
  // Сотрудник заполнил только первый раздел: пробелы и перенос строки текстом не считаются.
  const blocks = structuredClone(template.blocks) as { type: string; content?: unknown[] }[];
  blocks[1]!.content = [{ type: 'text', text: 'Накладная не проводится.' }];
  blocks[3]!.content = [{ type: 'text', text: '  ' }, { type: 'hardBreak' }];
  const partly = renderToStaticMarkup(<DocView doc={parseSolutionDoc({ version: 1, blocks })} labels={labels} hideEmptySections />);
  expect(partly).toContain('Что видит пользователь');
  expect(partly).toContain('Накладная не проводится.');
  expect(partly).not.toContain('Почему так происходит');
  expect(partly).not.toContain('Что сделать');
  // Сотруднику в предпросмотре заготовка видна целиком.
  expect(renderToStaticMarkup(<DocView doc={parseSolutionDoc(template)} labels={labels} />)).toContain('Что сделать');
});

// Веха K1, задача 1: новые блоки KB-37 (план K1, решения 2 и 17).
const k1Labels: DocViewLabels = {
  ...labels,
  articleUnavailable: 'Статья недоступна',
  video: 'Смотреть на сайте',
  reusable: 'Повторно используемый блок',
  reusableOpen: 'Открыть блок',
};
const articleLinks = (number: number) => (number === 42 ? { title: 'Остатки по складам', href: '/ru/help/a/42-ostatki' } : null);

test('every new block renders by its component without dangerouslySetInnerHTML', () => {
  const out = renderToStaticMarkup(<DocView doc={doc} labels={k1Labels} imageSrc={imageSrc} articleLinks={articleLinks} />);
  expect(out).toMatch(/<pre[^>]*data-block="code0000001"[^>]*><code>ORA-20001: Не хватает остатка\n {2}at sale.post<\/code><\/pre>/);
  expect(out).toMatch(/<details[^>]*data-block="details0001"[^>]*><summary[^>]*>Если склад не задан<\/summary>/);
  // Шаги внутри сворачиваемого блока нумеруются своим списком.
  expect(out).toMatch(/<details[^>]*>[\s\S]*<ol[^>]*data-steps[^>]*>[\s\S]*Откройте настройки склада[\s\S]*<\/details>/);
  expect(out).toMatch(/<figure[^>]*data-block="img00000002"[^>]*>[\s\S]*<figcaption[^>]*>Остатки по складам<\/figcaption><\/figure>/);
  expect(out).toMatch(/<a[^>]*data-block="alink000001"[^>]*href="\/ru\/help\/a\/42-ostatki"[^>]*>Остатки по складам<\/a>/);
  // Повторно используемый блок без подстановки (предпросмотр сотрудника) показывается заставкой без содержимого.
  expect(out).toMatch(/data-block="reuse0000001"[^>]*>[\s\S]*Повторно используемый блок/);
  for (const p of collectProps(DocView({ doc, labels: k1Labels, imageSrc, articleLinks }))) expect(p).not.toHaveProperty('dangerouslySetInnerHTML');
});

test('video renders a placeholder and no iframe until clicked', () => {
  const withVideo = {
    version: 1,
    blocks: [
      { type: 'video', attrs: { id: 'video000001', provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Как провести документ' } },
      { type: 'video', attrs: { id: 'video000002', provider: 'vimeo', videoId: '76979871', title: '' } },
    ],
  } as SolutionDoc;
  // Страница статьи (решение 0209): заставка с названием и кнопкой "Смотреть видео", кадр только после нажатия.
  const article = renderToStaticMarkup(<DocView doc={withVideo} labels={{ ...k1Labels, videoPlay: 'Смотреть видео' }} videoFrames />);
  // Ни одного обращения браузера к сайту видео при открытии страницы: ни кадра, ни картинки, ни скрипта поставщика.
  expect(article).not.toMatch(/<iframe|<object|<embed|<img|<script|<video|<link/);
  expect(article).not.toMatch(/youtube-nocookie|player\.vimeo|i\.ytimg|vimeocdn/);
  expect(article).toMatch(/<div[^>]*data-block="video000001"[^>]*data-video="youtube"/);
  expect(article).toMatch(/<button[^>]*type="button"[^>]*>Смотреть видео<\/button>/);
  expect(article).toContain('Как провести документ');
  expect(article).toMatch(/<a[^>]*href="https:\/\/vimeo\.com\/76979871"[^>]*rel="noopener noreferrer nofollow"/);
  // Страница без кадра в политике (предпросмотр сравнения, виджет, ответ модели): только ссылка на страницу поставщика.
  const out = renderToStaticMarkup(<DocView doc={withVideo} labels={k1Labels} />);
  expect(out).not.toMatch(/<iframe|<object|<embed|<img|<script|<video|<button/);
  expect(out).toMatch(/<a[^>]*href="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ"[^>]*rel="noopener noreferrer nofollow"[^>]*>/);
  expect(out).toContain('Как провести документ');
  expect(out).toContain('Смотреть на сайте');
});

test('articleLink to an invisible article shows no title', () => {
  const out = renderToStaticMarkup(<DocView doc={doc} labels={k1Labels} articleLinks={() => null} />);
  expect(out).toMatch(/<p[^>]*data-block="alink000001"[^>]*>Статья недоступна<\/p>/);
  expect(out).not.toContain('Остатки по складам</a>');
  // Без карты видимых статей (страница её не передала) ссылка тоже недоступна.
  expect(renderToStaticMarkup(<DocView doc={doc} labels={k1Labels} />)).toMatch(/data-block="alink000001"[^>]*>Статья недоступна/);
});

test('collapsed blocks are expanded in print', () => {
  // Веха K3, задача Г3: страница печати раскрывает свёрнутые блоки, браузер не печатает содержимое закрытого details.
  expect(html).toMatch(/<details(?![^>]*\bopen\b)[^>]*data-block="details0001"/);
  const printed = renderToStaticMarkup(<DocView doc={doc} labels={labels} imageSrc={imageSrc} expandDetails />);
  expect(printed).toMatch(/<details[^>]*\bopen=""[^>]*data-block="details0001"|<details[^>]*data-block="details0001"[^>]*\bopen=""/);
});

// EXT1-4b (решение 0345): вкладки по образцу WAI-ARIA Tabs, текст всех вкладок на странице; в печати подряд.
test('tabs render a tablist with every panel in the page, only the first visible', () => {
  expect(html).toMatch(/<div[^>]*data-block="tabs0000001"[^>]*data-tabs=""/);
  expect(html).toMatch(/<div role="tablist"/);
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)<\/button>/g)];
  expect(tabs.map((m) => m[1])).toEqual(['Windows', 'Android']);
  expect(tabs[0]![0]).toMatch(/aria-selected="true"[^>]*tabindex="0"/);
  expect(tabs[1]![0]).toMatch(/aria-selected="false"[^>]*tabindex="-1"/);
  expect(html).toMatch(/<div role="tabpanel" id="tabs0000001-panel-0" aria-labelledby="tabs0000001-tab-0" tabindex="0"[^>]*>.*Откройте меню Пуск\./);
  expect(html).toMatch(/<div role="tabpanel" id="tabs0000001-panel-1" aria-labelledby="tabs0000001-tab-1" hidden=""[^>]*>.*Откройте приложение Smartup\./);
  const printed = renderToStaticMarkup(<DocView doc={doc} labels={labels} imageSrc={imageSrc} expandDetails />);
  expect(printed).not.toContain('role="tablist"');
  expect(printed).toMatch(/Windows<\/p>.*Откройте меню Пуск\..*Android<\/p>.*Откройте приложение Smartup\./);
});

test('columns stack on a phone and sit side by side from tablet width', () => {
  expect(html).toMatch(/<div data-block="cols0000001" data-columns="2" class="grid grid-cols-1 gap-4 tablet:grid-cols-2">/);
  expect(html.indexOf('Было: отчёт строился вручную.')).toBeLessThan(html.indexOf('Стало: отчёт строится сам.'));
});

// DOC1-1 (решение 0490): у кода с языком или подписью шапка: подпись, название языка из подписей, кнопка "Скопировать".
const codeLabels = {
  copy: 'Скопировать код',
  copied: 'Скопировано',
  languages: { text: 'Текст', bash: 'Bash', http: 'HTTP', json: 'JSON', xml: 'XML', yaml: 'YAML', sql: 'SQL', javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', php: 'PHP', csharp: 'C#', java: 'Java', bsl: '1С' },
};

test('код с языком и подписью рисуется с шапкой и кнопкой копирования', () => {
  const titled = parseSolutionDoc({ version: 1, blocks: [{ type: 'codeBlock', attrs: { id: 'code0000009', language: 'json', title: 'order.json' }, content: [{ type: 'text', text: '{"id": 1}' }] }] });
  const out = renderToStaticMarkup(<DocView doc={titled} labels={{ ...labels, code: codeLabels }} />);
  expect(out).toMatch(/<div[^>]*data-block="code0000009"[^>]*data-language="json"/);
  expect(out).toContain('order.json');
  expect(out).toContain('JSON');
  expect(out).toMatch(/<button[^>]*data-code-copy=""/);
  expect(out).toContain('Скопировать код');
  expect(out).toMatch(/<pre[^>]*><code>\{&quot;id&quot;: 1\}<\/code><\/pre>/);
});

test('код без подписей кнопки копирования рисуется как раньше, язык подписью без названия не показывается', () => {
  const plain = parseSolutionDoc({ version: 1, blocks: [{ type: 'codeBlock', attrs: { id: 'code0000009', language: 'sql' }, content: [{ type: 'text', text: 'select 1' }] }] });
  const out = renderToStaticMarkup(<DocView doc={plain} labels={labels} />);
  expect(out).toMatch(/<pre[^>]*data-block="code0000009"[^>]*><code>select 1<\/code><\/pre>/);
  expect(out).not.toContain('<button');
});
