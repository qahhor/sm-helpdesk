import { createHash } from 'node:crypto';
import { createTranslator } from 'next-intl';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import type { Difference, Reason } from '../api-diff';
import { type Block, type CodeLanguage, FORBIDDEN_TEXT_CHARS, type PaneBlock, type SolutionDoc, stripInvisible } from '../doc-schema';
import { SUMMARY_MAX, TITLE_MAX } from '../pref';
import { summaryIssue } from '../summary';
import { bodyExample, clean, isObject, type Json, type JsonObject, maskSecrets, type Operation, openApiReader, sampleOf, SECRET_KEY, str, typeLabel } from './openapi';
import { openApiLabels } from './openapi-labels';

// База вида "Документация API" (план HDK3, часть В, вариант Б): страница справочника на каждый метод спецификации, обзор
// и "Что изменилось". Страница собирается только из обычных блоков документа, поэтому поиск, ответ Теза, печать, копия
// для читателей и права работают как у любой статьи. Идентификаторы блоков зависят только от метода и места блока:
// повторная загрузка того же файла даёт те же страницы, и неизменённый метод новой версии статьи не получает.

const MESSAGES = { ru, uz, en } as const;
const labelsOf = (locale: Locale) => createTranslator({ locale, messages: MESSAGES[locale], namespace: 'agent.kb.apiDocs.page' });
const reasonLabels = (locale: Locale) => createTranslator({ locale, messages: MESSAGES[locale], namespace: 'agent.metrics.p1.versionsDiff' });

/** Постоянный ключ страницы: метод и путь без имён параметров; у обзора и списка изменений свои. */
export const OVERVIEW_KEY = '#overview';
export const CHANGES_KEY = '#changes';
export const operationKey = (operation: string): string => operation.replace(/\{[^/{}]+\}/g, '{}');

export type ApiPage = {
  key: string;
  /** "GET /orders/{id}"; у обзора и списка изменений null. */
  operation: string | null;
  /** Название раздела из первой группы метода; без группы null. */
  section: string | null;
  title: string;
  summary: string;
  doc: SolutionDoc;
};

/** Полей в таблице тела, вложенность и строк: длиннее читатель смотрит в примере. */
const FIELD_DEPTH = 4;
const FIELD_ROWS = 100;

/** Постоянные идентификаторы блоков страницы: по ключу страницы и порядку. */
function idsFor(key: string): () => string {
  let index = 0;
  return () => createHash('sha256').update(`${key}:${index++}`).digest('base64url').slice(0, 16);
}

/** Примеры и значения по умолчанию у поля, чьё имя похоже на ключ или пароль: { token: { example: "..." } }. */
function maskSchemaExamples(value: Json, secret = false): Json {
  if (Array.isArray(value)) return value.map((item) => maskSchemaExamples(item, secret));
  if (!isObject(value)) return value;
  // У параметра имя стоит в поле name: { name: "X-Api-Key", example: "..." }.
  const hidden = secret || SECRET_KEY.test(str(value.name));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hidden && ['example', 'examples', 'default', 'const', 'enum'].includes(key) ? '***' : maskSchemaExamples(item, hidden || SECRET_KEY.test(key))]));
}

/** Спецификация для хранения: без значений ключей и паролей и без знаков, которых не принимает база. */
export function storedSpec(spec: JsonObject): JsonObject {
  const forbidden = new RegExp(FORBIDDEN_TEXT_CHARS.source, 'gu');
  const scrub = (value: Json): Json => {
    if (typeof value === 'string') return stripInvisible(value).replaceAll('\u0000', '').replace(forbidden, '');
    if (Array.isArray(value)) return value.map(scrub);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replaceAll('\u0000', ''), scrub(item)])) : value;
  };
  return scrub(maskSchemaExamples(maskSecrets(spec, () => {}))) as JsonObject;
}

const firstSentence = (text: string) => text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+(?=\p{Lu})/u)[0] ?? '';

function summaryOf(candidates: readonly string[]): string {
  for (const candidate of candidates) {
    const text = clean(candidate.replace(/\s+/g, ' '), SUMMARY_MAX).trim();
    if (text && summaryIssue(text) === null) return text;
  }
  return '';
}

export type SampleRequest = { method: string; url: string; headers: [string, string][]; json?: Json; text?: string };
export type RequestSample = { name: string; language: CodeLanguage; code: string };

const shell = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
/** Значение JSON записью Python: True, False, None, остальное как в JSON. */
function python(value: Json, indent: string): string {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value !== 'object') return JSON.stringify(value);
  const inner = `${indent}    `;
  if (Array.isArray(value)) return value.length === 0 ? '[]' : `[\n${value.map((item) => `${inner}${python(item, inner)},`).join('\n')}\n${indent}]`;
  const entries = Object.entries(value);
  return entries.length === 0 ? '{}' : `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${python(item, inner)},`).join('\n')}\n${indent}}`;
}

/** Примеры запроса на трёх языках. Ключ доступа всегда заглушка: настоящего ключа в справочнике нет. */
export function requestSamples({ method, url, headers, json, text }: SampleRequest): RequestSample[] {
  const verb = method.toUpperCase();
  const body = json !== undefined ? JSON.stringify(json, null, 2) : text;
  const curl = [`curl -X ${verb} ${shell(url)}`, ...headers.map(([name, value]) => `  -H ${shell(`${name}: ${value}`)}`), ...(body !== undefined ? [`  --data-raw ${shell(body)}`] : [])].join(' \\\n');
  const jsBody = json !== undefined ? `JSON.stringify(${JSON.stringify(json, null, 2).replaceAll('\n', '\n  ')})` : body !== undefined ? JSON.stringify(body) : null;
  const js = [
    `const response = await fetch(${JSON.stringify(url)}, {`,
    `  method: ${JSON.stringify(verb)},`,
    ...(headers.length > 0 ? ['  headers: {', ...headers.map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)},`), '  },'] : []),
    ...(jsBody ? [`  body: ${jsBody},`] : []),
    '});',
    'const data = await response.text();',
  ].join('\n');
  const py = [
    'import requests',
    '',
    'response = requests.request(',
    `    ${JSON.stringify(verb)},`,
    `    ${JSON.stringify(url)},`,
    ...(headers.length > 0 ? ['    headers={', ...headers.map(([name, value]) => `        ${JSON.stringify(name)}: ${JSON.stringify(value)},`), '    },'] : []),
    ...(json !== undefined ? [`    json=${python(json, '    ')},`] : body !== undefined ? [`    data=${JSON.stringify(body)},`] : []),
    ')',
    'print(response.status_code, response.text)',
  ].join('\n');
  return [
    { name: 'curl', language: 'bash', code: curl },
    { name: 'JavaScript', language: 'javascript', code: js },
    { name: 'Python', language: 'python', code: py },
  ];
}

/** Страницы справочника по порядку файла: обзор, затем методы. Язык подписей: язык спецификации. */
export function apiPages(spec: JsonObject, locale: Locale): ApiPage[] {
  const t = labelsOf(locale);
  const labels = openApiLabels(locale);
  const info = isObject(spec.info) ? spec.info : {};
  const base = openApiReader(spec, labels, idsFor(OVERVIEW_KEY));
  const overview = base.overviewBlocks();
  const pages: ApiPage[] = [
    {
      key: OVERVIEW_KEY, operation: null, section: null,
      title: clean(str(info.title), TITLE_MAX) || t('overview'),
      summary: summaryOf([firstSentence(str(info.description)), t('overviewSummary')]),
      doc: { version: 1, blocks: overview.length > 0 ? overview : [base.paragraph(t('overviewSummary'))] },
    },
  ];
  for (const [group, operations] of base.groups)
    for (const operation of operations) pages.push(methodPage(spec, operation, group === labels.other ? null : group, locale));
  return pages;
}

function serverUrl(spec: JsonObject): string {
  const server = Array.isArray(spec.servers) ? spec.servers.filter(isObject).find((item) => str(item.url)) : undefined;
  const url = str(server?.url).trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(url) ? url : `https://{host}${url.startsWith('/') ? url : ''}`;
}

function methodPage(spec: JsonObject, operation: Operation, section: string | null, locale: Locale): ApiPage {
  const { method, path, op } = operation;
  const name = `${method.toUpperCase()} ${path}`;
  const key = operationKey(name);
  const t = labelsOf(locale);
  const labels = openApiLabels(locale);
  const reader = openApiReader(spec, labels, idsFor(key));
  const { resolve, paragraph, paragraphs, heading, table, code, id } = reader;
  const blocks: Block[] = [paragraph(name, true)];
  if (op.deprecated === true) blocks.push({ type: 'callout', attrs: { ...id(), tone: 'warning' }, content: [paragraph(t('deprecated')) as Extract<Block, { type: 'paragraph' }>] });
  blocks.push(...paragraphs(str(op.description)));

  const params = reader.parametersOf(operation);
  if (params.length > 0) blocks.push(heading(labels.parameters, 2), reader.parameterTable(params));

  /** Поля схемы строками: "lines[].price", тип, обязательность, описание. Цикл ссылок и глубина обрываются. */
  const fieldRows = (schemaNode: Json | undefined): string[][] => {
    const rows: string[][] = [];
    const walk = (node: Json | undefined, prefix: string, depth: number, seen: ReadonlySet<string>) => {
      const { node: schema, seen: chain } = resolve(node, seen);
      if (!schema || depth > FIELD_DEPTH) return;
      for (const part of Array.isArray(schema.allOf) ? schema.allOf : []) walk(part, prefix, depth, chain);
      if (schema.items !== undefined) walk(schema.items, `${prefix}[]`, depth, chain);
      const required = Array.isArray(schema.required) ? schema.required : [];
      for (const [field, value] of isObject(schema.properties) ? Object.entries(schema.properties) : []) {
        if (rows.length >= FIELD_ROWS) return;
        const { node: child } = resolve(value, chain);
        const title = prefix ? `${prefix}.${field}` : field;
        rows.push([title, typeLabel(value, resolve), required.includes(field) ? labels.yes : labels.no, str(child?.description).replace(/\s+/g, ' ')]);
        walk(value, title, depth + 1, chain);
      }
    };
    walk(schemaNode, '', 1, new Set());
    return rows;
  };
  const fieldTable = (rows: string[][]) => table([t('field'), labels.type, labels.required, labels.description], rows);

  const { node: body } = resolve(op.requestBody);
  const [mediaType, media] = body && isObject(body.content) ? (Object.entries(body.content)[0] ?? []) : [];
  const example = isObject(media) ? bodyExample(media, resolve) : undefined;
  const isJson = /json/i.test(mediaType ?? '');
  if (mediaType && isObject(media)) {
    blocks.push(heading(t('body'), 2), paragraph(mediaType, true), ...paragraphs(str(body!.description)));
    const rows = fieldRows(media.schema);
    if (rows.length > 0) blocks.push(fieldTable(rows));
  }

  const query = params.filter((param) => param.in === 'query' && param.required === true)
    .map((param) => { const value = param.example ?? sampleOf(param.schema, resolve); return `${encodeURIComponent(str(param.name))}=${encodeURIComponent(typeof value === 'object' ? JSON.stringify(value) : String(value))}`; });
  const headers: [string, string][] = [...authHeaders(spec, op, resolve), ...(example !== undefined && mediaType ? [['Content-Type', mediaType] as [string, string]] : [])];
  const samples = requestSamples({
    method,
    url: `${serverUrl(spec)}${path}${query.length > 0 ? `?${query.join('&')}` : ''}`,
    headers,
    ...(example === undefined ? {} : isJson ? { json: maskSecrets(example, () => {}) } : { text: typeof example === 'string' ? example : JSON.stringify(maskSecrets(example, () => {})) }),
  });
  blocks.push(heading(t('examples'), 2), {
    type: 'tabs', attrs: id(),
    content: samples.map((sample) => ({
      type: 'tab' as const, attrs: id(),
      content: [
        { type: 'tabTitle' as const, content: [{ type: 'text' as const, text: sample.name }] },
        { type: 'codeBlock' as const, attrs: { ...id(), language: sample.language }, content: [{ type: 'text' as const, text: clean(sample.code, 20_000) }] } satisfies PaneBlock,
      ],
    })),
  });

  if (isObject(op.responses) && Object.keys(op.responses).length > 0) {
    const rows: string[][] = [];
    const bodies: Block[] = [];
    let shown = 0;
    for (const [status, raw] of Object.entries(op.responses)) {
      const { node: response } = resolve(raw);
      rows.push([status, str(response?.description).replace(/\s+/g, ' ')]);
      const [type, content] = response && isObject(response.content) ? (Object.entries(response.content)[0] ?? []) : [];
      if (!/^2\d\d$/.test(status) || !type || !isObject(content) || shown >= 2) continue;
      shown++;
      const fields = fieldRows(content.schema);
      const answer = bodyExample(content, resolve);
      if (fields.length > 0 || answer !== undefined) bodies.push(heading(t('responseBody', { status }), 3));
      if (fields.length > 0) bodies.push(fieldTable(fields));
      if (answer !== undefined) bodies.push(code(answer, type, `${status} ${type}`));
    }
    blocks.push(heading(t('responses'), 2), table([labels.code, labels.description], rows), ...bodies);
  }
  const title = clean(str(op.summary).replace(/\s+/g, ' ').replace(/\.$/, ''), TITLE_MAX) || clean(name, TITLE_MAX);
  return { key, operation: name, section, title, summary: summaryOf([str(op.summary), firstSentence(str(op.description)), t('methodSummary', { operation: name })]) || clean(name, SUMMARY_MAX), doc: { version: 1, blocks } };
}

/** Заголовки входа первого способа метода (или общего): только имя и заглушка. */
function authHeaders(spec: JsonObject, op: JsonObject, resolve: ReturnType<typeof openApiReader>['resolve']): [string, string][] {
  const security = Array.isArray(op.security) ? op.security : Array.isArray(spec.security) ? spec.security : [];
  const first = security.find(isObject);
  const schemes = isObject(spec.components) && isObject(spec.components.securitySchemes) ? spec.components.securitySchemes : {};
  return Object.keys(first ?? {}).flatMap((name): [string, string][] => {
    const { node } = resolve(Object.hasOwn(schemes, name) ? schemes[name] : undefined);
    if (!node) return [];
    if (node.type === 'apiKey' && node.in === 'header' && str(node.name)) return [[str(node.name), '<API_KEY>']];
    if (node.type === 'http' && str(node.scheme).toLowerCase() === 'basic') return [['Authorization', 'Basic <BASE64>']];
    return node.type === 'http' || node.type === 'oauth2' || node.type === 'openIdConnect' ? [['Authorization', 'Bearer <TOKEN>']] : [];
  });
}

export type ApiVersionChanges = { version: string; publishedOn: Date | null; changes: Difference[] };
/** Строк в одной версии и версий на странице. */
const CHANGE_ROWS = 60;
const CHANGE_VERSIONS = 20;

/** Причина изменения словами: "Теперь обязательно в запросе (org)". */
export function reasonText(reason: Reason, locale: Locale): string {
  const t = reasonLabels(locale);
  const text = t(`r_${reason.code}` as 'r_added');
  const path = reason.path?.replace(/^\$\.?/, '');
  const detail = [path, reason.before !== undefined && reason.after !== undefined ? `${reason.before} -> ${reason.after}` : ''].filter(Boolean).join(', ');
  return detail ? `${text} (${detail})` : text;
}

/** Изменения, важные читателю: без правок одних описаний, несовместимые первыми. */
export const readerChanges = (changes: readonly Difference[]) =>
  changes.filter((change) => change.risk !== 'docs').sort((a, b) => Number(b.risk === 'breaking') - Number(a.risk === 'breaking'));

/** Одна строка изменения: "Несовместимо. DELETE /orders/{id}: метод удалён." */
export function changeText(change: Difference, locale: Locale): string {
  const t = reasonLabels(locale);
  const reasons = change.reasons.filter((reason) => reason.risk !== 'docs').slice(0, 4).map((reason) => reasonText(reason, locale)).join('; ');
  return `${change.risk === 'breaking' ? `${t('risk_breaking')}. ` : ''}${change.key}: ${reasons}.`;
}

/** Страница "Что изменилось в API": версии от новой к старой. Показывать нечего: null. */
export function changesPage(versions: readonly ApiVersionChanges[], locale: Locale): ApiPage | null {
  const t = labelsOf(locale);
  const reader = openApiReader({ paths: {} }, openApiLabels(locale), idsFor(CHANGES_KEY));
  const blocks: Block[] = [];
  for (const version of versions.slice(0, CHANGE_VERSIONS)) {
    const changes = readerChanges(version.changes);
    if (changes.length === 0) continue;
    blocks.push(reader.heading(t('versionHeading', { version: version.version }), 2));
    if (version.publishedOn) blocks.push(reader.paragraph(t('versionDate', { date: formatDate(version.publishedOn, locale) })));
    blocks.push({ type: 'bulletList', attrs: reader.id(), content: changes.slice(0, CHANGE_ROWS).map((change) => ({ type: 'listItem' as const, content: [reader.paragraph(changeText(change, locale)) as Extract<Block, { type: 'paragraph' }>] })) } as Block);
    if (changes.length > CHANGE_ROWS) blocks.push(reader.paragraph(t('more', { count: changes.length - CHANGE_ROWS })));
  }
  if (blocks.length === 0) return null;
  return { key: CHANGES_KEY, operation: null, section: null, title: t('changes'), summary: t('changesSummary'), doc: { version: 1, blocks } };
}
