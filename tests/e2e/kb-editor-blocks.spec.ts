import { readdirSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { isAllowedHref } from '../../src/modules/hdk/doc-rules';
import { parseSolutionDoc, safeParseSolutionDoc, type SolutionDoc } from '../../src/modules/hdk/doc-schema';
import { fromEditorJson } from '../../src/ui/doc/editor/convert';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Полный набор блоков, команда "/" и вставка (веха K1, задача 1; KB-37, UX-W-13, KB-59, K-T5, K-T6; план K1, решения
// 16 и 17; решение 0201). Страница пробы /ru/dev/editor (HUB_SHOWCASE=1) с тем же редактором, что у статьи. Каждый итог
// редактора проверяется схемой документа здесь и сервером: кнопка "Сохранить" страницы пробы отдаёт документ серверу,
// который проверяет его той же схемой и рисует компонентами. Набор вредных вставок tests/fixtures/paste/harmful/*.html.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'редактор статьи работает на ноутбуке сотрудника');
});

type Json = Parameters<typeof fromEditorJson>[0];
type Win = { __solutionEditor: { getJSON(): unknown; commands: { clearContent(): void } }; __pwned?: unknown; __pastedImages?: number };

async function open(page: Page, path = '/ru/dev/editor') {
  await page.goto(path);
  await expect(page.locator('.doc-editor')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as unknown as { __solutionEditor?: unknown }).__solutionEditor));
}
/** Документ редактора: собирается здесь, в процессе теста, тем же преобразованием, что у страницы. */
async function editorDoc(page: Page): Promise<{ version: 1; blocks: unknown[] }> {
  const json = await page.evaluate(() => (window as unknown as Win).__solutionEditor.getJSON());
  return fromEditorJson(json as Json);
}
async function clear(page: Page) {
  await page.evaluate(() => (window as unknown as Win).__solutionEditor.commands.clearContent());
  await page.locator('.doc-editor').click();
}
async function paste(page: Page, html: string) {
  await page.evaluate((data) => {
    const target = document.querySelector('.doc-editor')!;
    const transfer = new DataTransfer();
    transfer.setData('text/html', data);
    transfer.setData('text/plain', data.replace(/<[^>]+>/g, ' '));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, html);
}
const fixture = (name: string) => readFileSync(`tests/fixtures/paste/${name}`, 'utf8');
const textOf = (node: unknown): string =>
  node && typeof node === 'object' ? ((node as { text?: string }).text ?? '') + ((node as { content?: unknown[] }).content ?? []).map(textOf).join('') : '';
/** Все ссылки документа. */
const hrefsOf = (value: unknown): string[] => [...JSON.stringify(value).matchAll(/"href":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
/** Глубина вложения списков. */
function listDepth(node: unknown, depth = 0): number {
  if (!node || typeof node !== 'object') return depth;
  const { type, content } = node as { type?: string; content?: unknown[] };
  const here = type === 'bulletList' || type === 'orderedList' ? depth + 1 : depth;
  return Math.max(here, ...(content ?? []).map((child) => listDepth(child, here)));
}

/** Сервер проверяет документ схемой (страница пробы, ?doc=): документ принят и нарисован компонентами. */
async function serverAccepts(page: Page) {
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page).toHaveURL(/\?doc=/);
  await expect(page.getByText('Документ сохранён и проверен схемой.')).toBeVisible();
  await expect(page.getByText('Документ не прошёл проверку схемы')).toHaveCount(0);
}

test('slash menu inserts each block with keyboard only', async ({ page }) => {
  await open(page);
  page.on('dialog', (dialog) => void dialog.accept('42'));
  const cases: [string, string, (doc: SolutionDoc) => boolean][] = [
    ['шаг', 'step', (d) => d.blocks.some((b) => b.type === 'step')],
    ['предупреждение', 'calloutWarning', (d) => d.blocks.some((b) => b.type === 'callout' && b.attrs.tone === 'warning')],
    ['совет', 'calloutInfo', (d) => d.blocks.some((b) => b.type === 'callout' && b.attrs.tone === 'info')],
    ['таблица', 'table', (d) => d.blocks.some((b) => b.type === 'table')],
    ['изображение', 'image', (d) => d.blocks.some((b) => b.type === 'image')],
    ['текст ошибки', 'codeBlock', (d) => d.blocks.some((b) => b.type === 'codeBlock')],
    ['сворачиваемый', 'details', (d) => d.blocks.some((b) => b.type === 'details')],
    ['ссылка на статью', 'articleLink', (d) => d.blocks.some((b) => b.type === 'articleLink' && b.attrs.articleNumber === 42)],
    ['подзаголовок', 'heading3', (d) => d.blocks.some((b) => b.type === 'heading' && b.attrs.level === 3)],
    ['нумерованный', 'orderedList', (d) => d.blocks.some((b) => b.type === 'orderedList')],
  ];
  for (const [query, key, check] of cases) {
    await clear(page);
    await page.keyboard.type(`/${query}`);
    const menu = page.getByRole('listbox', { name: 'Вставить блок' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('option').first()).toHaveAttribute('data-key', key);
    await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-key', key);
    await expect(page.locator('.doc-editor')).toHaveAttribute('aria-activedescendant', /option/);
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    const doc = parseSolutionDoc(await editorDoc(page));
    expect(check(doc), key).toBe(true);
    // Текст команды не остался в документе.
    expect(JSON.stringify(doc)).not.toContain(`/${query}`);
  }
  // Стрелки выбирают пункт, Escape закрывает список, текст остаётся.
  await clear(page);
  await page.keyboard.type('/');
  const menu = page.getByRole('listbox', { name: 'Вставить блок' });
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-key', 'calloutWarning');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-key', 'orderedList');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page.keyboard.type('видео');
  await expect(menu).toHaveCount(0);
  // Видео в списке есть: сайты утверждены (решение владельца 0220, пункт 3). Ссылка с сайта вне списка не вставляется.
  await clear(page);
  await page.keyboard.type('/видео');
  await expect(menu.getByRole('option').first()).toHaveAttribute('data-key', 'video');
  page.removeAllListeners('dialog');
  page.once('dialog', (dialog) => void dialog.accept('https://rutube.ru/video/abcdef123456/'));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Видео можно вставить только с разрешённого сайта')).toBeVisible();
  expect(parseSolutionDoc(await editorDoc(page)).blocks.some((b) => b.type === 'video')).toBe(false);
  await clear(page);
  await page.keyboard.type('/видео');
  page.once('dialog', (dialog) => void dialog.accept('https://vimeo.com/76979871'));
  await page.keyboard.press('Enter');
  expect(parseSolutionDoc(await editorDoc(page)).blocks.find((b) => b.type === 'video')?.attrs).toMatchObject({ provider: 'vimeo', videoId: '76979871' });
  page.on('dialog', (dialog) => void dialog.accept('42'));
  // Те же блоки есть в панели кнопок.
  const toolbar = page.getByRole('toolbar', { name: 'Оформление текста' });
  for (const label of ['Текст ошибки или код', 'Сворачиваемый блок', 'Ссылка на статью', 'Подпись изображения', 'Видео']) await expect(toolbar.getByRole('button', { name: label })).toBeVisible();
  // Документ с новыми блоками принимает сервер: блоки вставлены командой "/" в пустые абзацы подряд.
  await clear(page);
  await page.evaluate(() =>
    (window as unknown as { __solutionEditor: { commands: { setContent(json: unknown): void } } }).__solutionEditor.commands.setContent({
      type: 'doc',
      content: [{ type: 'paragraph' }, { type: 'paragraph' }, { type: 'paragraph' }],
    }),
  );
  for (const [index, query] of ['текст ошибки', 'сворачиваемый', 'ссылка на статью'].entries()) {
    await page.locator('.doc-editor > *').nth(index).click();
    await page.keyboard.type(`/${query}`);
    await page.keyboard.press('Enter');
    if (index === 0) await page.keyboard.type('ORA-20001');
  }
  expect(parseSolutionDoc(await editorDoc(page)).blocks.map((b) => b.type)).toEqual(['codeBlock', 'details', 'articleLink']);
  await serverAccepts(page);
  const preview = page.getByTestId('doc-preview');
  await expect(preview.locator('pre')).toHaveCount(1);
  await expect(preview.locator('details summary')).toHaveCount(1);
});

test('Word paste keeps structure', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('word-structure.html'));
  const doc = parseSolutionDoc(await editorDoc(page));
  expect(doc.blocks.map((b) => (b.type === 'heading' ? `h${b.attrs.level}` : b.type))).toEqual(['h2', 'paragraph', 'h2', 'orderedList', 'h3', 'bulletList', 'paragraph', 'codeBlock', 'table', 'paragraph']);
  expect(textOf(doc.blocks[0])).toBe('Проведение документа');
  const raw = JSON.stringify(doc);
  expect(raw).toContain('"type":"bold"');
  expect(raw).toContain('"type":"italic"');
  const code = doc.blocks[7]!;
  expect(code.type === 'codeBlock' && code.content?.[0]?.text).toBe('ORA-20001: Не хватает остатка\n  at sale.post');
  const ordered = doc.blocks[3]!;
  expect(ordered.type === 'orderedList' && ordered.content.map((item) => textOf(item.content[0]))).toEqual(['Откройте раздел Склад', 'Найдите документ', 'Нажмите Провести']);
  const table = doc.blocks[8]!;
  if (table.type !== 'table') throw new Error('нет таблицы');
  expect(table.content).toHaveLength(3);
  expect(table.content[1]!.content[0]!.attrs.rowspan).toBe(2);
  expect(table.content[2]!.content[0]!.attrs.colspan).toBe(2);
  for (const junk of ['mso', 'o:p', 'style', 'class', 'Courier', 'Calibri', ' ']) expect(raw).not.toContain(junk);
  await serverAccepts(page);
});

test('Google Docs paste still works', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('gdocs-mixed.html'));
  const doc = parseSolutionDoc(await editorDoc(page));
  expect(doc.blocks.map((b) => (b.type === 'heading' ? `h${b.attrs.level}` : b.type))).toEqual(['h2', 'paragraph', 'orderedList', 'h3', 'bulletList', 'table']);
  expect(JSON.stringify(doc)).toContain('"href":"https://smartup.uz/docs/reports"');
  for (const junk of ['docs-internal-guid', 'style', 'googleusercontent', '"image"']) expect(JSON.stringify(doc)).not.toContain(junk);
});

const HARMFUL = readdirSync('tests/fixtures/paste/harmful').filter((name) => name.endsWith('.html')).sort();

test('harmful paste set has at least 20 samples', () => {
  expect(HARMFUL.length).toBeGreaterThanOrEqual(20);
});

test('harmful paste set leaves no script running and no forbidden node', async ({ page }) => {
  const problems: string[] = [];
  let current = '';
  page.on('console', (message) => {
    if (message.type() !== 'error' || !/Content Security Policy|Refused to/i.test(message.text())) return;
    // Разбор вставки в отдельном документе наследует CSP страницы: браузер сообщает, что заблокировал обработчик,
    // стиль или <base> из вставки. Это и есть защита (__pwned ниже проверяет, что ничего не выполнилось). Любое другое
    // нарушение CSP (скрипт, рамка, запрос, рисунок с чужого адреса) остаётся ошибкой теста.
    if (/^(Executing inline event handler|Applying inline style|Setting the document's base URI to '[^']*') violates/.test(message.text())) return;
    problems.push(`${current}: ${message.text().slice(0, 120)}`);
  });
  page.on('pageerror', (error) => problems.push(`${current}: ${error.message}`));
  // Ни одного запроса к чужому сайту: ни браузер при вставке, ни сервер.
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol !== 'data:') foreign.push(request.url());
  });
  await open(page);
  for (const name of HARMFUL) {
    current = name;
    await clear(page);
    await page.evaluate(() => {
      delete (window as unknown as Win).__pastedImages;
    });
    await paste(page, fixture(`harmful/${name}`));
    // Схема документа (та же, что у сервера) принимает итог: вредное не вставлено, а не сломало документ.
    const value = await editorDoc(page);
    const checked = safeParseSolutionDoc(value);
    expect(checked.success, `${name}: ${checked.error?.message.slice(0, 300) ?? ''} ${JSON.stringify(value).slice(0, 600)}`).toBe(true);
    const parsed = checked.data!;
    const raw = JSON.stringify(parsed);
    for (const bad of ['<script', 'script>', 'onerror', 'onload', 'onclick', 'javascript', 'vbscript', 'data:', 'file:', 'evil.example', 'style', 'iframe', 'srcdoc', 'expression(', '‮', '⁦', '​', '﻿'])
      expect(raw, `${name}: ${bad}`).not.toContain(bad);
    for (const href of hrefsOf(parsed)) expect(isAllowedHref(href), `${name}: ${href}`).toBe(true);
    expect(await page.evaluate(() => (window as unknown as Win).__pwned), name).toBeUndefined();
    // Особые случаи набора.
    const notice = page.getByTestId('editor-notice');
    if (name.startsWith('16-')) {
      const table = parsed.blocks.find((b) => b.type === 'table');
      expect(table?.type === 'table' && [table.content.length, Math.max(...table.content.map((r) => r.content.length))]).toEqual([200, 20]);
    }
    if (name.startsWith('17-')) expect(Math.max(...parsed.blocks.map((b) => listDepth(b)))).toBeLessThanOrEqual(3);
    if (name.startsWith('18-')) {
      // 60 рисунков data: ушли в загрузку через карантин страницы, 61-й не вставлен: предел 60 изображений.
      expect(await page.evaluate(() => (window as unknown as Win).__pastedImages)).toBe(60);
      await expect(notice).toContainText('Изображений не вставлено: 1');
      expect(parsed.blocks.some((b) => b.type === 'image')).toBe(false);
    }
    if (name.startsWith('19-')) {
      await expect(notice).toContainText('Текст не вставлен');
      expect(raw).not.toContain('Длинный текст статьи');
    }
    if (name.startsWith('20-') || name.startsWith('21-')) {
      await expect(notice).toContainText('Изображений не вставлено');
      expect(await page.evaluate(() => (window as unknown as Win).__pastedImages)).toBeUndefined();
    }
    if (name.startsWith('15-')) expect(raw).toContain('Слово с невидимыми знаками и переносом');
    if (name.startsWith('22-')) expect(parsed.blocks.map((b) => b.type).filter((type) => !['paragraph', 'heading'].includes(type))).toEqual([]);
    // Чужой HTML с меткой копии редактора (data-pm-slice) проходит ту же очистку, что внешний (проверка K1-K2, F13).
    if (name.startsWith('26-')) {
      expect(parsed.blocks.map((b) => b.type).filter((type) => !['paragraph', 'heading'].includes(type))).toEqual([]);
      expect(raw).toContain('Поддельная копия редактора');
    }
    // Содержимое xmp, noembed, noframes и plaintext не становится текстом статьи (проверка K1-K2, F14).
    if (name.startsWith('27-')) {
      expect(raw).not.toContain('<img');
      expect(raw).toContain('после');
    }
    // Сервер принимает тот же документ (адрес страницы пробы до 64 КБ: большая таблица проверена схемой выше).
    if (JSON.stringify(value).length < 40_000) {
      await serverAccepts(page);
      await expect(page.getByTestId('doc-preview').locator('script, iframe, object, embed, svg, img[src^="http"], [style]')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as Win).__pwned), `${name}: страница после сохранения`).toBeUndefined();
      await open(page);
    }
  }
  expect(problems).toEqual([]);
  expect(foreign).toEqual([]);
});

test('cut and paste inside the editor keeps the reusable block, the article link and the video', async ({ page }) => {
  // Проверка K1-K2, F11: своя копия переносит узлы без текста; поддельная метка копии их не создаёт (набор 26-).
  await open(page);
  await page.evaluate(() =>
    (window as unknown as { __solutionEditor: { commands: { setContent(json: unknown): void } } }).__solutionEditor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Перед блоками' }] },
        { type: 'reusableBlock', attrs: { blockId: '019ab8c0-0000-7000-8000-0000000000bb' } },
        { type: 'articleLink', attrs: { articleNumber: 42 } },
        { type: 'video', attrs: { provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Видео' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'После блоков' }] },
      ],
    }),
  );
  const types = async () => ((await editorDoc(page)).blocks as { type: string }[]).map((b) => b.type);
  expect(await types()).toEqual(['paragraph', 'reusableBlock', 'articleLink', 'video', 'paragraph']);
  // Вырезать всё через буфер (событие cut), затем вставить то же содержимое (событие paste).
  const html = await page.evaluate(() => {
    const editor = (window as unknown as { __solutionEditor: { commands: { selectAll(): void; focus(): void } } }).__solutionEditor;
    editor.commands.focus();
    editor.commands.selectAll();
    const transfer = new DataTransfer();
    document.querySelector('.doc-editor')!.dispatchEvent(new ClipboardEvent('cut', { clipboardData: transfer, bubbles: true, cancelable: true }));
    return { html: transfer.getData('text/html'), text: transfer.getData('text/plain') };
  });
  expect(html.html).toContain('data-pm-slice');
  expect(await types()).not.toContain('reusableBlock');
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    transfer.setData('text/html', data.html);
    transfer.setData('text/plain', data.text);
    document.querySelector('.doc-editor')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, html);
  expect(await types()).toEqual(['paragraph', 'reusableBlock', 'articleLink', 'video', 'paragraph']);
  const after = await editorDoc(page);
  expect(JSON.stringify(after)).toContain('019ab8c0-0000-7000-8000-0000000000bb');
});

test('editor with the slash menu has no serious accessibility issues at 390, 768 and 1440', async ({ page }) => {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await clear(page);
    await page.keyboard.type('/');
    await expect(page.getByRole('listbox', { name: 'Вставить блок' })).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(
      axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
      `${width}`,
    ).toEqual([]);
  }
});

test('pasted data image lands in the media library and the document gets only its id', async ({ browser }) => {
  // Веха K1, задачи 1 и 4 (решения 0201, 0204): рисунок data: из вставки загружается в медиатеку пространства статьи
  // (карантин, антивирус), в документ встаёт { fileId: mediaId }; адреса и data: в документе нет.
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await dbRows(`delete from hdc_rate_limits where code like 'kb-upload-%'`);
  await page.goto('/ru/agent/solutions');
  await page.getByRole('link', { name: 'Новое решение' }).click();
  await page.getByLabel('Заголовок').fill(`Вставка рисунка ${Date.now()}`);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await page.locator('.doc-editor .node-step p').first().click();
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `rgb(${Date.now() % 256}, 40, 90)`;
    ctx.fillRect(0, 0, 120, 80);
    return canvas.toDataURL('image/png');
  });
  await paste(page, `<p>Снимок:</p><p><img src="${dataUrl}"></p>`);
  const image = page.locator('.doc-editor img[data-file-id]');
  await expect(image).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const fileId = (await image.getAttribute('data-file-id'))!;
  const [media] = await dbRows<{ scan_status: string; storage_key: string; space: string; used: boolean }>(
    `select m.scan_status, m.storage_key, s.code as space,
            exists (select 1 from hdk_media_usages u join hdk_articles a on a.article_id = u.article_id where u.media_id = m.media_id and a.number = $2) as used
       from hdk_media m join hdk_spaces s on s.space_id = m.space_id where m.media_id = $1`,
    [fileId, number],
  );
  expect(media).toMatchObject({ scan_status: 'clean', storage_key: `files/kb/media/${fileId}`, used: true });
  const [version] = await dbRows<{ doc: unknown }>(`select v.doc from hdk_article_versions v join hdk_articles a using (article_id) where a.number = $1 and v.state = 'draft'`, [number]);
  expect(JSON.stringify(version!.doc)).not.toContain('data:');
  await context.close();
});

test('video: no request to the video site until the reader clicks, then a sandboxed frame with the provider address', async ({ browser }) => {
  // Решение владельца 0220, пункт 3; решение 0209. Автор вставляет видео кнопкой "/", читатель статьи (предпросмотр:
  // та же отрисовка и та же политика, что у клиента) видит заставку. Запросы браузера к сайтам видео перехватываются:
  // до нажатия их нет ни одного, после нажатия рамка YouTube без cookie с адресом из кода поставщика.
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const videoRequests: string[] = [];
  await context.route(/youtube|youtu\.be|ytimg|googlevideo|vimeo/, (route) => {
    videoRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title><p>player</p>' });
  });
  const page = await context.newPage();
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(`Видео в статье ${Math.random().toString(36).slice(2, 8)}`);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await page.locator('.doc-editor').locator(':scope > p').first().click();
  page.once('dialog', (dialog) => void dialog.accept('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
  await page.keyboard.type('/видео');
  await page.keyboard.press('Enter');
  await expect(page.locator('.doc-editor [data-video]')).toHaveCount(1);
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const [row] = await dbRows<{ doc: { blocks: { type: string; attrs: Record<string, unknown> }[] } }>(
    `select doc from hdk_article_versions where article_id = (select article_id from hdk_articles where number = $1) and state = 'draft'`,
    [number],
  );
  // В документе только код поставщика и идентификатор, адреса нет.
  expect(row?.doc.blocks.find((block) => block.type === 'video')?.attrs).toMatchObject({ provider: 'youtube', videoId: 'dQw4w9WgXcQ' });
  expect(JSON.stringify(row?.doc)).not.toContain('youtube.com');

  const response = await page.goto(`/ru/agent/solutions/${number}/preview`);
  expect(response?.headers()['content-security-policy']).toContain('frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com;');
  await page.waitForLoadState('networkidle');
  const video = page.locator('[data-video="youtube"]');
  await expect(video.getByRole('button', { name: 'Смотреть видео' })).toBeVisible();
  await expect(page.locator('iframe, [data-video] img')).toHaveCount(0);
  expect(videoRequests).toEqual([]);

  await video.getByRole('button', { name: 'Смотреть видео' }).click();
  const frame = video.locator('iframe');
  await expect(frame).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
  await expect(frame).toHaveAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
  await expect.poll(() => videoRequests).toEqual(['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1']);
  // Политика пустила рамку: нарушений нет, кадр загрузился (ответ перехвата).
  await expect(page.frameLocator('[data-video="youtube"] iframe').getByText('player')).toBeVisible();
  expect(violations).toEqual([]);
  await context.close();
});
