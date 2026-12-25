import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeParseSolutionDoc, type Block } from '@/modules/hdk/doc-schema';
import { summaryIssue } from '@/modules/hdk/summary';
import { apiPages, changesPage, operationKey, requestSamples, storedSpec } from '@/modules/hdk/transfer/api-pages';
import { readOpenApi } from '@/modules/hdk/transfer/openapi';

// План HDK3, В2 и В3: страница справочника на каждый метод из обычных блоков документа.

const spec = readOpenApi(readFileSync(new URL('../fixtures/openapi/smartup-sample.yaml', import.meta.url)), 'api.yaml');
const pages = apiPages(spec, 'ru');
const page = (key: string) => pages.find((item) => item.key === key)!;
const text = (blocks: readonly Block[]) => JSON.stringify(blocks);
const h2 = (blocks: readonly Block[]) => blocks.flatMap((block) => (block.type === 'heading' ? [(block.content as { text: string }[])[0]!.text] : []));

describe('страницы справочника API', () => {
  it('обзор и по странице на метод, раздел из группы, ключ не зависит от имени параметра пути', () => {
    expect(pages[0]).toMatchObject({ key: '#overview', operation: null, section: null });
    expect(pages.some((item) => item.operation === 'POST /orders' && item.section === 'Заказы')).toBe(true);
    expect(operationKey('GET /orders/{id}')).toBe(operationKey('GET /orders/{orderId}'));
    expect(new Set(pages.map((item) => item.key)).size).toBe(pages.length);
  });

  it('каждая страница проходит схему документа и правило поля "Коротко"', () => {
    for (const item of pages) {
      expect(safeParseSolutionDoc(item.doc).success, item.title).toBe(true);
      expect(item.summary.trim(), item.title).not.toBe('');
      expect(summaryIssue(item.summary), item.title).toBeNull();
      expect(item.title.length).toBeLessThanOrEqual(200);
    }
  });

  it('метод: адрес, поля тела с типами, примеры запроса вкладками, ответы', () => {
    const doc = page(operationKey('POST /orders')).doc;
    expect(h2(doc.blocks)).toEqual(['Тело запроса', 'Примеры запроса', 'Ответы', 'Тело ответа 201']);
    const tabs = doc.blocks.find((block) => block.type === 'tabs')!;
    expect(tabs.type === 'tabs' && tabs.content.map((tab) => tab.content[0].content?.[0]?.text)).toEqual(['curl', 'JavaScript', 'Python']);
    expect(text(doc.blocks)).toContain('POST /orders');
    expect(text(doc.blocks)).toContain('lines[]');
  });

  it('повторный разбор даёт те же блоки с теми же идентификаторами, ключи из файла не попадают никуда', () => {
    expect(apiPages(spec, 'ru')).toEqual(pages);
    expect(text(pages.flatMap((item) => item.doc.blocks))).not.toContain('sk-live-123');
    expect(JSON.stringify(storedSpec(spec))).not.toContain('sk-live-123');
    // Имя поля с секретом в схеме это описание поля, а не секрет.
    expect(JSON.stringify(storedSpec(spec))).toContain('api_key');
  });
});

it('ключ в примере поля схемы и параметра скрыт, описание поля остаётся', () => {
  const raw = readOpenApi(new TextEncoder().encode(JSON.stringify({ openapi: '3.1.0', info: {}, paths: { '/a': { get: {
    parameters: [{ name: 'X-Api-Key', in: 'header', example: 'sk-1', schema: { type: 'string', default: 'sk-2' } }, { name: 'q', in: 'query', required: true, example: 'слово' }],
    requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { token: { type: 'string', description: 'Ключ доступа', example: 'sk-3', examples: ['sk-4'] }, name: { type: 'string', example: 'Анна' } } } } } },
    responses: {} } } } })), 'a.json');
  const stored = JSON.stringify(storedSpec(raw));
  expect(stored).not.toMatch(/sk-\d/);
  for (const kept of ['Ключ доступа', 'Анна', 'слово']) expect(stored).toContain(kept);
});

describe('примеры запроса', () => {
  const request = { method: 'post', url: "https://api.example.com/orders/{id}?name=it's", headers: [['Authorization', 'Bearer <TOKEN>']] as [string, string][], json: { note: "it's $HOME", ok: true, none: null } };
  it('кавычка в значении не разрывает команду оболочки', () => {
    const [curl] = requestSamples(request);
    expect(curl!.code).toContain(`"it'\\''s $HOME"`);
    expect(curl!.code.startsWith('curl -X POST ')).toBe(true);
  });
  it('JavaScript разбирается, в Python значения записаны по его правилам', () => {
    const [, js, python] = requestSamples(request);
    expect(() => new Function(`return async () => { ${js!.code} }`)).not.toThrow();
    expect(python!.code).toContain('True');
    expect(python!.code).toContain('None');
  });
});

describe('что изменилось', () => {
  it('несовместимые изменения первыми и с пометкой, правки описаний не показаны', () => {
    const doc = changesPage([{ version: '2.0', publishedOn: null, changes: [
      { key: 'GET /b', change: 'added', risk: 'compatible', reasons: [{ code: 'added', risk: 'compatible' }] },
      { key: 'GET /a', oldKey: 'GET /a', change: 'removed', risk: 'breaking', reasons: [{ code: 'removed', risk: 'breaking' }] },
      { key: 'GET /c', oldKey: 'GET /c', change: 'changed', risk: 'docs', reasons: [{ code: 'docs', risk: 'docs' }] },
      { key: 'POST /d', oldKey: 'POST /d', change: 'changed', risk: 'breaking', reasons: [{ code: 'inputRequired', risk: 'breaking', path: '$.org' }] },
    ] }], 'ru')!.doc;
    expect(safeParseSolutionDoc(doc).success).toBe(true);
    const body = text(doc.blocks);
    expect(body.indexOf('GET /a')).toBeLessThan(body.indexOf('GET /b'));
    expect(body).toContain('Несовместимо');
    expect(body).toContain('org');
    expect(body).not.toContain('GET /c');
  });
  it('изменений нет: страницы нет', () => expect(changesPage([{ version: '1.0', publishedOn: null, changes: [] }], 'en')).toBeNull());
});
