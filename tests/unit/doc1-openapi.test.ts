import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeParseSolutionDoc, type Block } from '@/modules/hdk/doc-schema';
import { parseTransferInput } from '@/modules/hdk/transfer/input';
import { openApiArticles, readOpenApi, type OpenApiLabels } from '@/modules/hdk/transfer/openapi';
import { openApiLabels } from '@/modules/hdk/transfer/openapi-labels';

// DOC1-3 (решение 0490): API-справочник из OpenAPI в черновики из обычных блоков.

const sample = readFileSync(new URL('../fixtures/openapi/smartup-sample.yaml', import.meta.url));
const labels: OpenApiLabels = openApiLabels('ru');
const encode = (text: string) => new TextEncoder().encode(text);
const textOf = (blocks: readonly Block[]): string => JSON.stringify(blocks);
const headings = (blocks: readonly Block[]) =>
  blocks.flatMap((block) => (block.type === 'heading' ? [`h${block.attrs.level} ${(block.content as { text: string }[]).map((node) => node.text).join('')}`] : []));

describe('OpenAPI в черновики', () => {
  const articles = openApiArticles(readOpenApi(sample, 'api.yaml'), 'api.yaml', labels);

  it('обзор, статья на группу и "Прочие методы" для методов без группы', () => {
    expect(articles.map((article) => article.title)).toEqual(['Smartup API (образец): обзор', 'Заказы', 'Клиенты', labels.other]);
    expect(articles.map((article) => article.sourceKey)).toEqual(['api.yaml#overview', 'api.yaml#1', 'api.yaml#2', 'api.yaml#3']);
  });

  it('каждый документ проходит схему', () => {
    for (const article of articles) expect(safeParseSolutionDoc(article.document).success, article.title).toBe(true);
  });

  it('метод: заголовок, параметры, пример запроса и ответа, пометка "устарел"', () => {
    const orders = articles[1]!.document.blocks;
    expect(headings(orders)).toEqual([
      'h2 POST /orders', `h3 ${labels.request}`, `h3 ${labels.responses}`,
      'h2 GET /orders/{id}', `h3 ${labels.parameters}`, `h3 ${labels.responses}`,
      `h2 DELETE /orders/{id} (${labels.deprecated})`, `h3 ${labels.parameters}`, `h3 ${labels.responses}`,
    ]);
    const codes = orders.filter((block) => block.type === 'codeBlock');
    expect(codes[0]).toMatchObject({ attrs: { language: 'json', title: 'POST /orders' } });
    // Пример по схеме: $ref и allOf раскрыты, массив строк образцом.
    expect(codes[0]!.content![0]!.text).toContain('"lines": [');
    expect(codes[1]).toMatchObject({ attrs: { language: 'json', title: '201 application/json' } });
    expect(codes[1]!.content![0]!.text).toContain('"created_on": "2026-01-01T09:00:00Z"');
    // Параметр пути из общего списка пути обязателен, тип массива подписан.
    const text = textOf(orders);
    expect(text).toContain('array<string>');
    expect(text).toContain(labels.places.path);
  });

  it('ключи в примерах скрыты, автор предупреждён', () => {
    const text = textOf(articles[1]!.document.blocks);
    expect(text).not.toContain('sk-live-123');
    expect(text).toContain('\\"api_key\\": \\"***\\"');
    expect(articles[1]!.warnings).toContain('openapi_secret_masked');
  });

  it('цикл ссылок в схеме обрывается', () => {
    const clients = textOf(articles[2]!.document.blocks);
    expect(clients).toContain('\\"parent\\": null');
  });

  it('обзор: версия, сервер и способ входа без значений', () => {
    const overview = textOf(articles[0]!.document.blocks);
    expect(overview).toContain('https://api.example.test/v1');
    expect(overview).toContain('1.4');
    expect(overview).toContain('bearer');
  });

  it('не OpenAPI 3 и неверный файл отклоняются', () => {
    expect(() => readOpenApi(encode('{"swagger": "2.0", "paths": {}}'), 'a.json')).toThrow('openapi_invalid');
    expect(() => readOpenApi(encode('openapi: 3.0.0\n'), 'a.yaml')).toThrow('openapi_invalid');
    expect(() => readOpenApi(encode('{'), 'a.json')).toThrow('openapi_invalid');
  });

  it('внешняя ссылка не загружается, автор предупреждён', () => {
    const spec = readOpenApi(encode(JSON.stringify({ openapi: '3.1.0', info: { title: 'X' }, paths: { '/a': { get: { responses: { '200': { $ref: 'https://evil.test/r.json' } } } } } })), 'x.json');
    const [article] = openApiArticles(spec, 'x.json', labels);
    expect(article!.warnings).toContain('openapi_external_ref');
    expect(safeParseSolutionDoc(article!.document).success).toBe(true);
  });

  it('больше 25 методов в группе: статья делится на части', () => {
    const paths = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`/m${i}`, { get: { tags: ['Т'], responses: { '200': { description: 'OK' } } } }]));
    const parts = openApiArticles(readOpenApi(encode(JSON.stringify({ openapi: '3.0.0', info: { title: 'X' }, paths })), 'x.json'), 'x.json', labels);
    expect(parts.map((article) => article.title)).toEqual(['Т (1)', 'Т (2)']);
  });

  it('импорт файла .yaml идёт через общий разбор импорта', async () => {
    const parsed = await parseTransferInput({ filename: 'api.yaml', bytes: sample, locale: 'ru' });
    expect(parsed.map((article) => article.title)).toEqual(articles.map((article) => article.title));
  });
});
