import { randomUUID } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { CODE_TEXT_MAX, CODE_TITLE_MAX, FORBIDDEN_TEXT_CHARS, stripInvisible, TEXT_NODE_MAX, type Block, type CodeLanguage, type SolutionDoc } from '../doc-schema';
import type { ParsedTransferArticle } from './input';
import { TransferError } from './errors';

// DOC1-3 (план docs/archive/plans/DOC1.md, решение 0490): API-справочник из спецификации OpenAPI 3.0 и 3.1 в черновики статей.
// Статья собирается только из обычных блоков схемы документа (заголовок, абзац, таблица, код): новых видов блоков нет,
// отрисовка, поиск, перевод, ответ AI и выгрузка работают как для любой статьи. Публикует человек после согласования.
//
// Без сети: $ref раскрывается только внутри файла (#/...), внешние ссылки не загружаются; циклы обрываются. Пределы:
// файл 5 МБ (как Markdown), до 200 методов, до 25 методов в статье (дальше статья "Группа (2)"), пример до 4000 знаков.
// Значения примеров у полей с именами ключей и паролей заменяются на "***": спецификация могла быть выгружена со
// стенда вместе с настоящими ключами.

export const OPENAPI_SOURCE_MAX = 5 * 1024 * 1024;
export const OPENAPI_OPERATIONS_MAX = 200;
export const OPENAPI_OPERATIONS_PER_ARTICLE = 25;
const EXAMPLE_MAX = 4000;
const SAMPLE_DEPTH = 4;
const TITLE_MAX = 200;
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
export const PARAMETER_PLACES = ['path', 'query', 'header', 'cookie'] as const;
export const SECRET_KEY = /(?:token|password|passwd|secret|api[_-]?key|authorization|access[_-]?key|private[_-]?key|client[_-]?secret)/i;

/** Подписи статьи на языке импорта (messages, пространство agent.kb.imports.openapi). */
export type OpenApiLabels = {
  overview: string;
  version: string;
  servers: string;
  auth: string;
  other: string;
  deprecated: string;
  parameters: string;
  request: string;
  responses: string;
  name: string;
  place: string;
  type: string;
  required: string;
  description: string;
  code: string;
  yes: string;
  no: string;
  places: Record<(typeof PARAMETER_PLACES)[number], string>;
};

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Operation = { method: (typeof METHODS)[number]; path: string; op: JsonObject; shared: Json[] };

export const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value);
export const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Текст без запрещённых и невидимых знаков, обрезанный до предела. */
export function clean(value: string, max: number): string {
  return stripInvisible(value).replace(new RegExp(FORBIDDEN_TEXT_CHARS.source, 'g'), '').replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

/** Разбор файла: JSON или YAML. Не OpenAPI 3: ошибка openapi_invalid. */
export function readOpenApi(bytes: Uint8Array, filename: string): JsonObject {
  if (bytes.length > OPENAPI_SOURCE_MAX) throw new TransferError('input_size_limit');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TransferError('openapi_invalid');
  }
  let spec: unknown;
  try {
    // YAML: псевдонимы ограничены (защита от "бомбы псевдонимов"), повтор ключей не ошибка.
    spec = /\.json$/i.test(filename) ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50, uniqueKeys: false });
  } catch {
    throw new TransferError('openapi_invalid');
  }
  if (!isObject(spec) || !/^3\.[01](?:\.\d+)?$/.test(str(spec.openapi)) || !isObject(spec.paths)) throw new TransferError('openapi_invalid');
  return spec;
}

/** Узел по ссылке #/a/b внутри файла (JSON Pointer); внешняя или неверная ссылка: undefined. */
function pointer(spec: JsonObject, ref: string): Json | undefined {
  if (!ref.startsWith('#/')) return undefined;
  let node: Json | undefined = spec;
  for (const raw of ref.slice(2).split('/')) {
    const key = decodeURIComponent(raw).replaceAll('~1', '/').replaceAll('~0', '~');
    if (!isObject(node) || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node;
}

function makeResolver(spec: JsonObject, warn: (code: string) => void) {
  /** Объект с раскрытой ссылкой верхнего уровня; seen ловит цикл ссылок. */
  return function resolve(node: Json | undefined, seen: ReadonlySet<string> = new Set()): { node: JsonObject | null; seen: ReadonlySet<string> } {
    let current = node;
    let chain = seen;
    for (let hops = 0; isObject(current) && typeof current.$ref === 'string'; hops++) {
      const ref = current.$ref;
      if (chain.has(ref) || hops > 20) return { node: null, seen: chain };
      const target = pointer(spec, ref);
      if (target === undefined) {
        warn('openapi_external_ref');
        return { node: null, seen: chain };
      }
      chain = new Set([...chain, ref]);
      current = target;
    }
    return { node: isObject(current) ? current : null, seen: chain };
  };
}

/** Пример по схеме: example, enum, затем образец по типу; глубина до SAMPLE_DEPTH, цикл ссылок обрывается. */
export function sampleOf(schemaNode: Json | undefined, resolve: ReturnType<typeof makeResolver>, depth = 0, seen: ReadonlySet<string> = new Set()): Json {
  const { node: schema, seen: chain } = resolve(schemaNode, seen);
  if (!schema || depth > SAMPLE_DEPTH) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0]!;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0]!;
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.allOf)) {
    const merged: JsonObject = {};
    for (const part of schema.allOf) {
      const value = sampleOf(part, resolve, depth, chain);
      if (isObject(value)) Object.assign(merged, value);
    }
    return merged;
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const options = schema[key];
    if (Array.isArray(options) && options.length > 0) return sampleOf(options[0], resolve, depth, chain);
  }
  const type = Array.isArray(schema.type) ? str(schema.type.find((item) => item !== 'null')) : str(schema.type);
  if (type === 'object' || (!type && isObject(schema.properties))) {
    const out: JsonObject = {};
    if (isObject(schema.properties)) for (const [key, value] of Object.entries(schema.properties).slice(0, 50)) out[key] = sampleOf(value, resolve, depth + 1, chain);
    return out;
  }
  if (type === 'array') return [sampleOf(schema.items, resolve, depth + 1, chain)];
  if (type === 'integer' || type === 'number') return 0;
  if (type === 'boolean') return true;
  if (type === 'string') {
    const format = str(schema.format);
    if (format === 'date-time') return '2026-01-01T09:00:00Z';
    if (format === 'date') return '2026-01-01';
    if (format === 'uuid') return '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    if (format === 'email') return 'user@example.com';
    return 'string';
  }
  return null;
}

/** Значения под ключами секретов заменяются на "***" (по всему примеру). */
export function maskSecrets(value: Json, onMasked: () => void): Json {
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, onMasked));
  if (!isObject(value)) return value;
  const out: JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key) && item !== null && !isObject(item) && !Array.isArray(item)) {
      out[key] = '***';
      onMasked();
    } else out[key] = maskSecrets(item, onMasked);
  }
  return out;
}

/** Тип параметра для таблицы: string, integer, array<string>, Order (по имени ссылки). */
export function typeLabel(schemaNode: Json | undefined, resolve: ReturnType<typeof makeResolver>): string {
  if (isObject(schemaNode) && typeof schemaNode.$ref === 'string') return schemaNode.$ref.split('/').pop() ?? '';
  const { node } = resolve(schemaNode);
  if (!node) return '';
  const type = Array.isArray(node.type) ? node.type.filter((item) => item !== 'null').map(str).join(' | ') : str(node.type);
  if (type === 'array') return `array<${typeLabel(node.items, resolve) || 'any'}>`;
  const format = str(node.format);
  return format ? `${type || 'string'} (${format})` : type;
}

/** Язык блока кода по типу содержимого. */
function languageOf(mediaType: string): CodeLanguage {
  if (/json/i.test(mediaType)) return 'json';
  if (/xml/i.test(mediaType)) return 'xml';
  if (/yaml/i.test(mediaType)) return 'yaml';
  return 'text';
}

/** Пример тела для типа содержимого: example, первый из examples, иначе образец по схеме. */
export function bodyExample(media: JsonObject, resolve: ReturnType<typeof makeResolver>): Json | undefined {
  if (media.example !== undefined) return media.example;
  if (isObject(media.examples)) {
    for (const entry of Object.values(media.examples)) {
      const { node } = resolve(entry);
      if (node && node.value !== undefined) return node.value;
    }
  }
  if (media.schema !== undefined) return sampleOf(media.schema, resolve);
  return undefined;
}

/**
 * Блоки и порядок методов спецификации. Общее для импорта в статьи (openApiArticles) и базы вида "Документация API"
 * (api-pages.ts): nextId задаёт идентификаторы блоков, у базы они постоянные.
 */
export function openApiReader(spec: JsonObject, labels: OpenApiLabels, nextId: () => string = randomUUID) {
  const warnings = new Set<string>();
  const warn = (code: string) => warnings.add(code);
  const resolve = makeResolver(spec, warn);
  const id = () => ({ id: nextId() });
  const text = (value: string, max = TEXT_NODE_MAX) => {
    const cleaned = clean(value, max);
    return cleaned ? [{ type: 'text' as const, text: cleaned }] : undefined;
  };
  const paragraph = (value: string, code = false): Block => {
    const cleaned = clean(value, TEXT_NODE_MAX);
    return { type: 'paragraph', attrs: id(), ...(cleaned ? { content: [{ type: 'text' as const, text: cleaned, ...(code ? { marks: [{ type: 'code' as const }] } : {}) }] } : {}) };
  };
  const paragraphs = (value: string): Block[] => value.split(/\n\s*\n/).map((part) => part.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).slice(0, 5).map((part) => paragraph(part));
  const heading = (value: string, level: 2 | 3): Block => ({ type: 'heading', attrs: { ...id(), level }, content: text(value, TITLE_MAX) ?? [{ type: 'text', text: '-' }] });
  const cellOf = (value: string, header: boolean) => ({
    type: header ? ('tableHeader' as const) : ('tableCell' as const),
    attrs: { colspan: 1, rowspan: 1 },
    content: [{ type: 'paragraph' as const, attrs: id(), ...(text(value) ? { content: text(value) } : {}) }],
  });
  const table = (head: string[], rows: string[][]): Block => ({
    type: 'table',
    attrs: id(),
    content: [head, ...rows.slice(0, 199)].map((row, index) => ({ type: 'tableRow' as const, content: row.map((value) => cellOf(value, index === 0)) })),
  });
  const code = (value: Json, mediaType: string, title: string): Block => {
    let body = typeof value === 'string' ? value : JSON.stringify(maskSecrets(value, () => warn('openapi_secret_masked')), null, 2);
    if (body.length > EXAMPLE_MAX) {
      body = body.slice(0, EXAMPLE_MAX);
      warn('openapi_example_truncated');
    }
    const cleaned = clean(body, CODE_TEXT_MAX);
    const caption = clean(title, CODE_TITLE_MAX);
    return { type: 'codeBlock', attrs: { ...id(), language: languageOf(mediaType), ...(caption ? { title: caption } : {}) }, ...(cleaned ? { content: [{ type: 'text' as const, text: cleaned }] } : {}) };
  };

  // Методы по группам в порядке файла; группы из spec.tags первыми, в их порядке.
  const operations: Operation[] = [];
  for (const [path, item] of Object.entries(spec.paths as JsonObject)) {
    const { node: pathItem } = resolve(item);
    if (!pathItem) continue;
    const shared = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
    for (const method of METHODS) if (isObject(pathItem[method])) operations.push({ method, path, op: pathItem[method] as JsonObject, shared });
  }
  if (operations.length > OPENAPI_OPERATIONS_MAX) warn('openapi_operation_limit');
  const tagInfo = new Map<string, string>();
  if (Array.isArray(spec.tags)) for (const tag of spec.tags) if (isObject(tag) && str(tag.name)) tagInfo.set(str(tag.name), str(tag.description));
  const groups = new Map<string, Operation[]>([...tagInfo.keys()].map((name) => [name, []]));
  for (const operation of operations.slice(0, OPENAPI_OPERATIONS_MAX)) {
    const tag = Array.isArray(operation.op.tags) && str(operation.op.tags[0]) ? str(operation.op.tags[0]) : labels.other;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag)!.push(operation);
  }

  /** Параметры метода: общие параметры пути, их перекрывают свои с тем же именем и местом. */
  const parametersOf = ({ op, shared }: Operation): JsonObject[] => {
    const params = new Map<string, JsonObject>();
    for (const raw of [...shared, ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
      const { node } = resolve(raw);
      if (node && str(node.name)) params.set(`${str(node.in)}:${str(node.name)}`, node);
    }
    return [...params.values()];
  };
  const parameterTable = (params: readonly JsonObject[]): Block =>
    table([labels.name, labels.place, labels.type, labels.required, labels.description], params.map((param) => {
      const place = str(param.in) as (typeof PARAMETER_PLACES)[number];
      return [str(param.name), labels.places[place] ?? place, typeLabel(param.schema, resolve), param.required === true || place === 'path' ? labels.yes : labels.no, str(param.description).replace(/\s+/g, ' ')];
    }));

  /** Обзор: описание, версия, адреса серверов и способы входа (только названия и виды, без значений). */
  const overviewBlocks = (): Block[] => {
    const info = isObject(spec.info) ? spec.info : {};
    const overview: Block[] = [...paragraphs(str(info.description))];
    if (str(info.version)) overview.push(paragraph(`${labels.version}: ${str(info.version)}`));
    const servers = Array.isArray(spec.servers) ? spec.servers.filter(isObject).map((server) => str(server.url)).filter(Boolean) : [];
    if (servers.length > 0) overview.push(heading(labels.servers, 2), ...servers.slice(0, 20).map((url) => paragraph(url, true)));
    const schemes = isObject(spec.components) && isObject(spec.components.securitySchemes) ? Object.entries(spec.components.securitySchemes) : [];
    if (schemes.length > 0) {
      overview.push(heading(labels.auth, 2));
      overview.push(table([labels.name, labels.type, labels.description], schemes.slice(0, 50).map(([name, raw]) => {
        const { node } = resolve(raw);
        return [name, [str(node?.type), str(node?.scheme), str(node?.in)].filter(Boolean).join(', '), str(node?.description).replace(/\s+/g, ' ')];
      })));
    }
    return overview;
  };

  return { groups, tagInfo, warnings, resolve, id, paragraph, paragraphs, heading, table, code, parametersOf, parameterTable, overviewBlocks };
}

/** Статьи API-справочника из спецификации. sourceKey статьи: имя файла и группа, по нему повтор импорта находит статью. */
export function openApiArticles(spec: JsonObject, sourceKey: string, labels: OpenApiLabels): ParsedTransferArticle[] {
  const { groups, tagInfo, warnings, resolve, paragraph, paragraphs, heading, table, code, parametersOf, parameterTable, overviewBlocks } = openApiReader(spec, labels);
  const operationBlocks = (operation: Operation): Block[] => {
    const { method, path, op } = operation;
    const blocks: Block[] = [heading(`${method.toUpperCase()} ${path}${op.deprecated === true ? ` (${labels.deprecated})` : ''}`, 2)];
    const summary = clean(str(op.summary), TEXT_NODE_MAX);
    if (summary) blocks.push(paragraph(summary));
    blocks.push(...paragraphs(str(op.description)));
    const params = parametersOf(operation);
    if (params.length > 0) blocks.push(heading(labels.parameters, 3), parameterTable(params));
    const { node: body } = resolve(op.requestBody);
    if (body && isObject(body.content)) {
      const [mediaType, media] = Object.entries(body.content)[0] ?? [];
      const example = isObject(media) ? bodyExample(media, resolve) : undefined;
      if (mediaType && example !== undefined) {
        blocks.push(heading(labels.request, 3));
        blocks.push(...paragraphs(str(body.description)));
        blocks.push(code(example, mediaType, `${method.toUpperCase()} ${path}`));
      }
    }
    if (isObject(op.responses) && Object.keys(op.responses).length > 0) {
      blocks.push(heading(labels.responses, 3));
      const rows: string[][] = [];
      const examples: Block[] = [];
      for (const [status, raw] of Object.entries(op.responses)) {
        const { node: response } = resolve(raw);
        rows.push([status, str(response?.description).replace(/\s+/g, ' ')]);
        if (!/^2\d\d$/.test(status) || !response || !isObject(response.content) || examples.length >= 2) continue;
        const [mediaType, media] = Object.entries(response.content)[0] ?? [];
        const example = isObject(media) ? bodyExample(media, resolve) : undefined;
        if (mediaType && example !== undefined) examples.push(code(example, mediaType, `${status} ${mediaType}`));
      }
      blocks.push(table([labels.code, labels.description], rows), ...examples);
    }
    return blocks;
  };

  const info = isObject(spec.info) ? spec.info : {};
  const apiTitle = clean(str(info.title), TITLE_MAX) || sourceKey;
  const articles: ParsedTransferArticle[] = [];
  const overview = overviewBlocks();
  if (overview.length > 0) articles.push({ title: clean(`${apiTitle}: ${labels.overview}`, TITLE_MAX), sourceKey: `${sourceKey}#overview`, document: { version: 1, blocks: overview }, images: {}, warnings: [] });

  let index = 0;
  for (const [tag, list] of groups) {
    if (list.length === 0) continue;
    index++;
    const parts = Math.ceil(list.length / OPENAPI_OPERATIONS_PER_ARTICLE);
    for (let part = 0; part < parts; part++) {
      const intro = part === 0 ? paragraphs(tagInfo.get(tag) ?? '') : [];
      const blocks = [...intro, ...list.slice(part * OPENAPI_OPERATIONS_PER_ARTICLE, (part + 1) * OPENAPI_OPERATIONS_PER_ARTICLE).flatMap(operationBlocks)];
      const document: SolutionDoc = { version: 1, blocks };
      const title = clean(parts > 1 ? `${tag} (${part + 1})` : tag, TITLE_MAX) || `${apiTitle} ${index}`;
      articles.push({ title, sourceKey: `${sourceKey}#${index}${parts > 1 ? `-${part + 1}` : ''}`, document, images: {}, warnings: [] });
    }
  }
  // Предупреждения файла видны в отчёте у каждой статьи этого файла.
  for (const article of articles) article.warnings = [...warnings];
  return articles;
}
