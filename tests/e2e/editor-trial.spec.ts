import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { collectBlockIds, parseSolutionDoc, type SolutionDoc } from '../../src/modules/hdk/doc-schema';
import { fromEditorJson } from '../../src/ui/doc/editor/convert';

// Проба редактора решений (план M5, задача 1; ТЗ 18.4): пять проверок в настоящем браузере на странице
// /ru/dev/editor (открыта при HUB_SHOWCASE=1). Каждый итог редактора проверяется схемой документа.
// Снимки экрана для записи решения кладутся в test-results/editor-trial.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'редактор решений работает на ноутбуке сотрудника');
});

type Json = Parameters<typeof fromEditorJson>[0];

async function open(page: Page, path = '/ru/dev/editor') {
  await page.goto(path);
  await expect(page.locator('.doc-editor')).toBeVisible();
  await page.waitForFunction(() => Boolean((window as unknown as { __solutionEditor?: unknown }).__solutionEditor));
}
async function savedDoc(page: Page): Promise<SolutionDoc> {
  const json = await page.evaluate(() => (window as unknown as { __solutionEditor: { getJSON(): unknown } }).__solutionEditor.getJSON());
  return parseSolutionDoc(fromEditorJson(json as Json));
}
const topIds = (doc: SolutionDoc) => doc.blocks.map((b) => b.attrs.id);
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/editor-trial/${name}.png`, fullPage: true });

async function paste(page: Page, html: string) {
  await page.evaluate((data) => {
    const target = document.querySelector('.doc-editor')!;
    const transfer = new DataTransfer();
    transfer.setData('text/html', data);
    transfer.setData('text/plain', data.replace(/<[^>]+>/g, ' '));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, html);
}
async function clear(page: Page) {
  await page.evaluate(() => (window as unknown as { __solutionEditor: { commands: { clearContent(): void; focus(): void } } }).__solutionEditor.commands.clearContent());
  await page.locator('.doc-editor').click();
}
const fixture = (name: string) => readFileSync(`tests/fixtures/paste/${name}`, 'utf8');
/** Весь текст блока, включая вложенные. */
const textOf = (node: unknown): string =>
  node && typeof node === 'object'
    ? ((node as { text?: string }).text ?? '') + ((node as { content?: unknown[] }).content ?? []).map(textOf).join(node && (node as { type?: string }).type === 'listItem' ? ' ' : '')
    : '';

test('1. шаг с изображением: изображение встаёт внутрь шага', async ({ page }) => {
  // Редактор не нарушает политику CSP: стили ProseMirror подключены файлом (нарушение Chromium пишет ошибкой в консоль).
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  await open(page);
  await page.locator('.node-step').nth(1).getByText(/Проверьте остаток/).click();
  await page.keyboard.press('End');
  await page.getByRole('toolbar').getByRole('button', { name: 'Изображение' }).click();
  const doc = await savedDoc(page);
  const step = doc.blocks.find((b) => b.attrs.id === 'samplestep02');
  expect(step?.type).toBe('step');
  expect(step?.type === 'step' && step.content.map((c) => c.type)).toEqual(['paragraph', 'image']);
  await expect(page.locator('.node-step').nth(1).locator('img')).toBeVisible();
  expect(problems).toEqual([]);
  await shot(page, '1-step-image');
});

test('2. перетаскивание шагов мышью и перенос с клавиатуры сохраняют идентификаторы', async ({ page }) => {
  await open(page);
  const before = await savedDoc(page);
  const steps = page.locator('.node-step');
  await expect(steps.nth(1)).toHaveAttribute('data-step-number', '2');
  // Мышь: второй шаг за ручку на место первого.
  await steps.nth(1).locator('[data-drag-handle]').dragTo(steps.nth(0), { targetPosition: { x: 60, y: 4 } });
  let doc = await savedDoc(page);
  let ids = topIds(doc);
  expect(ids.indexOf('samplestep02')).toBeLessThan(ids.indexOf('samplestep01'));
  expect(collectBlockIds(doc).sort()).toEqual(collectBlockIds(before).sort());
  await expect(steps.nth(0)).toHaveAttribute('data-step-number', '1');
  await expect(steps.nth(0)).toContainText('Проверьте остаток');
  await shot(page, '2-drag');
  // Клавиатура: курсор в первом шаге, Alt+Shift+стрелка вниз возвращает порядок.
  await steps.nth(0).getByText(/Проверьте остаток/).click();
  await page.keyboard.press('Alt+Shift+ArrowDown');
  doc = await savedDoc(page);
  ids = topIds(doc);
  expect(ids.indexOf('samplestep01')).toBeLessThan(ids.indexOf('samplestep02'));
  // Кнопка панели делает то же.
  await page.getByRole('toolbar').getByRole('button', { name: 'Ещё', exact: true }).click();
  await page.getByRole('toolbar').getByRole('button', { name: /Переместить выше/ }).click();
  doc = await savedDoc(page);
  ids = topIds(doc);
  expect(ids.indexOf('samplestep02')).toBeLessThan(ids.indexOf('samplestep01'));
  expect(collectBlockIds(doc).sort()).toEqual(collectBlockIds(before).sort());
});

test('3а. вставка из Word: таблица остаётся таблицей, стили и служебная разметка уходят', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('word-table.html'));
  const doc = await savedDoc(page);
  expect(doc.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'table']);
  expect(textOf(doc.blocks[0])).toBe('Коды ошибок проведения');
  const table = doc.blocks[2]!;
  if (table.type !== 'table') throw new Error('нет таблицы');
  expect(table.content).toHaveLength(3);
  expect(table.content[0]!.content.map(textOf)).toEqual(['Код', 'Что сделать']);
  expect(table.content[2]!.content[0]!.attrs.colspan).toBe(2);
  const raw = JSON.stringify(doc);
  expect(raw).toContain('"type":"bold"');
  for (const junk of ['mso', 'o:p', 'style', 'class', 'color', 'Calibri', ' ']) expect(raw).not.toContain(junk);
  await shot(page, '3a-word-table');
});

test('3б. вставка из Word: нумерованный и маркированный списки становятся списками', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('word-numbered-list.html'));
  const doc = await savedDoc(page);
  expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'orderedList', 'paragraph', 'bulletList']);
  const ordered = doc.blocks[1]!;
  if (ordered.type !== 'orderedList') throw new Error('нет списка');
  expect(ordered.content).toHaveLength(3);
  expect(textOf(ordered.content[0]!.content[0])).toBe('Откройте раздел Склад');
  // Второй уровень Word (a.) вложен во второй пункт.
  expect(ordered.content[1]!.content[1]?.type).toBe('orderedList');
  expect(textOf(ordered.content[1]!.content[1])).toBe('номер есть в письме');
  const bullets = doc.blocks[3]!;
  expect(bullets.type === 'bulletList' && bullets.content.map((item) => textOf(item.content[0]))).toEqual(['права на склад', 'открытый период']);
  // Номера Word ("1.", "·") не остались в тексте.
  expect(JSON.stringify(doc)).not.toMatch(/"text":"(?:\d\.|·|a\.)/);
  await shot(page, '3b-word-lists');
});

test('3в. вставка из Word: заголовки по уровням, ссылки и изображения вне списка не проходят', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('word-mixed.html'));
  const doc = await savedDoc(page);
  expect(doc.blocks.map((b) => (b.type === 'heading' ? `h${b.attrs.level}` : b.type))).toEqual(['h2', 'h2', 'paragraph', 'h3', 'paragraph', 'paragraph']);
  expect(textOf(doc.blocks[0])).toBe('Остатки не сходятся');
  const raw = JSON.stringify(doc);
  expect(raw).toContain('"href":"https://smartup.uz/docs/stock"');
  for (const bad of ['http://old', 'javascript:', 'file:', 'alert', '"image"', 'underline', 'strike', 'onclick']) expect(raw).not.toContain(bad);
  // Текст ссылок, которые не прошли, остаётся текстом.
  expect(textOf(doc.blocks[4])).toContain('архив');
  expect(textOf(doc.blocks[2])).toContain('Подчёркнутый');
  await shot(page, '3c-word-mixed');
});

test('3г. вставка из Google Docs: заголовки, списки с вложенным уровнем, таблица и отметки; стили, цвет и рисунок уходят (UX-W-11)', async ({ page }) => {
  await open(page);
  await clear(page);
  await paste(page, fixture('gdocs-mixed.html'));
  const doc = await savedDoc(page);
  expect(doc.blocks.map((b) => (b.type === 'heading' ? `h${b.attrs.level}` : b.type))).toEqual(['h2', 'paragraph', 'orderedList', 'h3', 'bulletList', 'table']);
  expect(textOf(doc.blocks[0])).toBe('Отчёт не открывается');
  // Обёртка <b style="font-weight:normal"> не делает весь текст жирным: жирное только слово "жирный".
  const marks = (doc.blocks[1] as { content: { text: string; marks?: { type: string }[] }[] }).content;
  expect(marks.filter((n) => n.marks?.some((m) => m.type === 'bold')).map((n) => n.text)).toEqual(['жирный']);
  expect(marks.filter((n) => n.marks?.some((m) => m.type === 'italic')).map((n) => n.text)).toEqual(['курсив']);
  const ordered = doc.blocks[2]!;
  if (ordered.type !== 'orderedList') throw new Error('нет списка');
  expect(ordered.content.map((item) => textOf(item.content[0]))).toEqual(['Откройте раздел Отчёты', 'Нажмите Обновить']);
  // Вложенный список Google Docs лежит прямо в списке: он становится вторым уровнем пункта выше.
  expect(ordered.content[1]!.content[1]?.type).toBe('orderedList');
  expect(textOf(ordered.content[1]!.content[1])).toBe('подождите минуту');
  const table = doc.blocks[5]!;
  expect(table.type === 'table' && table.content.map((row) => row.content.map(textOf))).toEqual([
    ['Код', 'Что сделать'],
    ['R-17', 'Обновите отчёт'],
  ]);
  const raw = JSON.stringify(doc);
  expect(raw).toContain('"href":"https://smartup.uz/docs/reports"');
  for (const junk of ['docs-internal-guid', 'style', 'Arial', 'ff0000', 'googleusercontent', '"image"', 'underline', 'hardBreak']) expect(raw).not.toContain(junk);
  expect(textOf(doc.blocks[1])).toContain('подчёркнутый красный');
  await shot(page, '3d-gdocs-mixed');
});

test('4. копия блока внутри документа получает новые идентификаторы, оригинал свои сохраняет', async ({ page }) => {
  await open(page);
  const before = await savedDoc(page);
  // Копирование шага через буфер ProseMirror: событие copy с выделенным узлом, затем paste в конец документа.
  const html = await page.evaluate(() => {
    const editor = (window as unknown as { __solutionEditor: { state: { doc: { forEach(f: (n: { attrs: { id: string } }, o: number) => void): void } }; commands: { setNodeSelection(p: number): void } } }).__solutionEditor;
    let pos = -1;
    editor.state.doc.forEach((node, offset) => {
      if (node.attrs.id === 'samplestep01') pos = offset;
    });
    editor.commands.setNodeSelection(pos);
    const transfer = new DataTransfer();
    document.querySelector('.doc-editor')!.dispatchEvent(new ClipboardEvent('copy', { clipboardData: transfer, bubbles: true, cancelable: true }));
    return transfer.getData('text/html');
  });
  expect(html).toContain('data-id="samplestep01"');
  await page.evaluate(() => (window as unknown as { __solutionEditor: { commands: { focus(p: string): void } } }).__solutionEditor.commands.focus('end'));
  await paste(page, html);
  const doc = await savedDoc(page);
  const ids = collectBlockIds(doc);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of collectBlockIds(before)) expect(ids).toContain(id);
  expect(doc.blocks.filter((b) => b.type === 'step')).toHaveLength(3);
  expect(topIds(doc).indexOf('samplestep01')).toBe(topIds(before).indexOf('samplestep01'));
});

test('5. сохранение и загрузка: сервер проверяет документ схемой и рисует его компонентами', async ({ page }) => {
  await open(page);
  await page.locator('.doc-editor p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Текст после правки <b>не разметка</b>.');
  const before = await savedDoc(page);
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page).toHaveURL(/\?doc=/);
  await expect(page.getByRole('status').filter({ hasText: 'Документ сохранён' })).toBeVisible();
  const preview = page.getByTestId('doc-preview');
  // Разметка из текста показана как текст, а не как элемент.
  await expect(preview).toContainText('Текст после правки <b>не разметка</b>.');
  await expect(preview.locator('b')).toHaveCount(0);
  await expect(preview.locator('ol[data-steps] > li')).toHaveCount(2);
  await expect(preview.locator('aside[data-tone="warning"]')).toBeVisible();
  await expect(preview.locator('table th')).toHaveCount(2);
  await expect(preview.locator('li img')).toBeVisible();
  await open(page, page.url());
  expect(collectBlockIds(await savedDoc(page))).toEqual(collectBlockIds(before));
  await shot(page, '5-saved');
});

test('6. страница занята: щелчок и Enter, пришедшие подряд, правят абзац, по которому щёлкнули', async ({ page, context }) => {
  // Chromium сообщает редактору о новом месте курсора событием selectionchange отдельной задачей, а события ввода
  // обрабатывает раньше других задач. Пока страница занята, щелчок и клавиша ждут в очереди и приходят подряд: клавиша
  // обгоняет selectionchange своего щелчка. Без src/ui/doc/editor/pending-selection.ts ProseMirror в этот момент держал
  // прежнее выделение (у только что открытого редактора: начало документа), и Enter делил первый заголовок, а не абзац
  // под курсором. Так падал tests/e2e/kb-review.spec.ts в полном прогоне: там события подряд шлёт сам Playwright.
  await open(page);
  const before = await savedDoc(page);
  const paragraph = page.locator('.doc-editor > p').first();
  await paragraph.scrollIntoViewIfNeeded();
  const box = (await paragraph.boundingBox())!;
  // Правее текста: курсор встаёт в конец строки.
  const x = box.x + box.width - 8;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  // Долгая задача страницы начинается вместе с нажатием кнопки мыши: отпускание и Enter приходят, пока она идёт.
  await page.evaluate(() => {
    document.addEventListener(
      'mousedown',
      () => {
        const end = performance.now() + 400;
        while (performance.now() < end);
      },
      { capture: true, once: true },
    );
  });
  const sent = [
    cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }),
    cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }),
  ];
  // Человек нажимает клавишу не раньше чем через 150 мс после щелчка.
  await page.waitForTimeout(150);
  sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }));
  sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }));
  await Promise.all(sent);
  await page.keyboard.type('МЕТКА');
  const after = await savedDoc(page);
  // Новый абзац встал сразу после абзаца, по которому щёлкнули; заголовок перед ним не тронут.
  expect(after.blocks.map((block) => `${block.type}:${textOf(block)}`)).toEqual([
    `heading:${textOf(before.blocks[0])}`,
    `paragraph:${textOf(before.blocks[1])}`,
    'paragraph:МЕТКА',
    ...before.blocks.slice(2).map((block) => `${block.type}:${textOf(block)}`),
  ]);
});

test('7. набор текста не пересобирает настройки редактора на каждую отрисовку страницы', async ({ page }) => {
  // Страница решения отрисовывается заново на каждую правку документа (состояние автосохранения). Пока редактор собирал
  // расширения, content и editorProps на каждой отрисовке, useEditor видел новые объекты и на каждое нажатие звал
  // setOptions: новые свойства вида и updateState (решение 0222, пункт 4). Настройки редактора постоянны между
  // отрисовками, пока не сменились подписи.
  await open(page);
  await page.evaluate(() => {
    const target = window as unknown as { __solutionEditor: { setOptions(options: unknown): void }; __setOptionsCalls: number };
    const original = target.__solutionEditor.setOptions.bind(target.__solutionEditor);
    target.__setOptionsCalls = 0;
    target.__solutionEditor.setOptions = (options) => {
      target.__setOptionsCalls += 1;
      original(options);
    };
  });
  await page.locator('.doc-editor > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' набор', { delay: 30 });
  // Страница пробы отрисовалась на каждую правку, как страница решения.
  await expect.poll(async () => Number(await page.locator('[data-changes]').getAttribute('data-changes'))).toBeGreaterThanOrEqual(6);
  // Эффект useEditor идёт после отрисовки: ждём её конца двумя кадрами.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
  expect(await page.evaluate(() => (window as unknown as { __setOptionsCalls: number }).__setOptionsCalls)).toBe(0);
  expect(textOf((await savedDoc(page)).blocks[1])).toMatch(/ набор$/);
});

test('документ, не прошедший схему, не показывается', async ({ page }) => {
  const bad = Buffer.from(JSON.stringify({ version: 1, blocks: [{ type: 'script', attrs: { id: 'script00001' } }] })).toString('base64url');
  await open(page, `/ru/dev/editor?doc=${bad}`);
  await expect(page.getByRole('alert').filter({ hasText: 'не прошёл проверку' })).toBeVisible();
});

test('панель инструментов: подписи, клавиатура, без нарушений доступности', async ({ page }) => {
  await open(page);
  const toolbar = page.getByRole('toolbar', { name: 'Оформление текста' });
  const buttons = toolbar.getByRole('button');
  // План HDK3, А4: десять частых кнопок и "Ещё", за ней остальные.
  await expect(buttons).toHaveCount(11);
  await toolbar.getByRole('button', { name: 'Ещё', exact: true }).click();
  expect(await buttons.count()).toBeGreaterThanOrEqual(20);
  for (const label of await buttons.evaluateAll((list) => list.map((b) => b.getAttribute('aria-label') ?? b.textContent))) expect(label).toBeTruthy();
  // Одна остановка Tab, дальше стрелки.
  await expect(toolbar.locator('button[tabindex="0"]')).toHaveCount(1);
  // Двойной щелчок по самому слову "появляется", а не по середине абзаца: с оболочкой U2 (меню группы слева, решение
  // 0382) колонка редактора шире, и середина абзаца приходится на пустое место после текста.
  const word = await page.locator('.doc-editor p').first().evaluate((p) => {
    const text = p.firstChild as Text;
    const start = (text.textContent ?? '').indexOf('появляется');
    const range = document.createRange();
    range.setStart(text, start + 2);
    range.setEnd(text, start + 3);
    const box = range.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await page.mouse.dblclick(word.x, word.y);
  // Выделение слова двойным щелчком ProseMirror забирает из события selectionchange, а оно приходит отдельной
  // задачей после щелчка. Если фокус ушёл на панель раньше, редактор без фокуса это событие пропускает и
  // остаётся со старым курсором: "Жирный" ставит отметку для будущего ввода, кнопка нажата, а в документе
  // жирного нет. Человек так быстро не успевает, поэтому тест, как человек, ждёт, пока редактор увидит
  // выделенное слово, и только потом переходит на панель.
  const selected = () =>
    page.evaluate(() => {
      const { state } = (window as unknown as { __solutionEditor: { state: { selection: { from: number; to: number }; doc: { textBetween(a: number, b: number): string } } } }).__solutionEditor;
      return state.doc.textBetween(state.selection.from, state.selection.to);
    });
  // Chromium на Windows выделяет двойным щелчком слово с пробелом после него, на Linux только слово (план AU2, И3-5).
  await expect.poll(selected).toMatch(/^появляется ?$/);
  if ((await selected()).endsWith(' ')) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(selected).toBe('появляется');
  await buttons.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator(':focus')).toHaveAttribute('aria-label', 'Курсив');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true');
  // Жирным стало именно выделенное слово, а не отметка у курсора.
  expect(JSON.stringify(await savedDoc(page))).toContain('{"type":"text","text":"появляется","marks":[{"type":"bold"}]}');
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
});
