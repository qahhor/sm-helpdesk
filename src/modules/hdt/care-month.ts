import * as z from 'zod';
import { CARE_REASONS } from './client-care';

// RET1, R07. Только сверка в памяти. Входной справочник содержит пары server_id/external_company_id
// клиентских организаций, разрешённых сервером. Клиент формы его не передаёт.
type Package = {
  portfolio: Uint8Array;
  links: Uint8Array;
  clients: { has(pair: string): boolean };
  period?: string;
  renewals?: Uint8Array;
  control: { rows: number; links: number; paidOpen: number; paidClose: number; renewals?: number };
};
const headers = {
  portfolio: ['payer_key', 'paid_open', 'paid_close', 'reason_code', 'hub_scope'],
  links: ['payer_key', 'server_id', 'external_company_id'],
  renewals: ['payer_key', 'due_on', 'result'],
};
const MAX_ROWS = 50_000;
export const MAX_MONTH_BYTES = 10 * 1024 * 1024;
const invalid = (file: keyof typeof headers | 'package', row: number, field: string) => ({
  status: 'rejected' as const,
  percent: null,
  error: { file, row, field },
});
const payer = /^[a-zA-Z0-9_-]{1,64}$/;
const states = new Set(['1', '0', 'unknown']);
const scopes = new Set(['outside', 'unresolved', 'linked']);
const uuid = z.uuid();
const renewalDate = z.iso.date();

// Ни одно поле схемы не допускает перевода строки. Отвергаем незакрытые кавычки,
// мусор после кавычки и лишние столбцы, не выводя значения из файла.
export function splitCareCsv(line: string, count: number) {
  const fields: string[] = [];
  const token = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
  for (let i = 0; i < count; i++) {
    const part = token.exec(line);
    if (!part) return null;
    fields.push(part[1] !== undefined ? part[1].replaceAll('""', '"') : part[2]!);
    if (part[0].endsWith(',') !== i < count - 1) return null;
  }
  return fields;
}

function csv(file: keyof typeof headers, bytes: Uint8Array) {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return invalid(file, 0, 'encoding');
  }
  const header = headers[file];
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/, MAX_ROWS + 2);
  if (lines.length > MAX_ROWS + 1) return invalid(file, 0, 'size');
  const rows: string[][] = [];
  for (const [index, line] of lines.entries()) {
    const fields = splitCareCsv(line, header.length);
    if (!fields) return invalid(file, index + 1, 'csv');
    if (index === 0) {
      if (header.some((key, i) => key !== fields[i])) return invalid(file, 1, 'header');
    } else rows.push(fields);
  }
  return { status: 'parsed' as const, rows };
}

type Renewal = { dueOn: string; result: string };
type Payer = { row: number; scope: string; open: string; close: string; reason: string; renewal?: Renewal };
export type MonthLink = { pair: string; key: string; payer: Payer };

/** Внутренние строки отделены от безопасной для предпросмотра сводки. */
export function previewCareMonth(input: Package, matchedRows?: MonthLink[], losses?: Omit<MonthLink, 'pair'>[]) {
  const { portfolio, links, control, clients } = input;
  if (portfolio.byteLength + links.byteLength + (input.renewals?.byteLength ?? 0) > MAX_MONTH_BYTES)
    return invalid('package', 0, 'size');
  const p = csv('portfolio', portfolio);
  if (p.status === 'rejected') return p;
  const l = csv('links', links);
  if (l.status === 'rejected') return l;
  const r = input.renewals && csv('renewals', input.renewals);
  if (r?.status === 'rejected') return r;
  if (!!r !== (control.renewals !== undefined)) return invalid('package', 0, 'renewals');
  if (p.rows.length + l.rows.length + (r?.rows.length ?? 0) > MAX_ROWS) return invalid('package', 0, 'size');
  if (!p.rows.length) return invalid('portfolio', 0, 'rows');
  const payers = new Map<string, Payer>();
  const reasons: Record<string, number> = {};
  let paidOpen = 0,
    paidClose = 0,
    unknown = 0,
    lost = 0,
    linkedOpen = 0,
    linked = 0,
    outside = 0,
    unresolved = 0;
  for (const [index, fields] of p.rows.entries()) {
    const row = index + 2;
    const [key, open, close, reason, scope] = fields as [string, string, string, string, string];
    if (!payer.test(key) || payers.has(key)) return invalid('portfolio', row, 'payer_key');
    if (!states.has(open)) return invalid('portfolio', row, 'paid_open');
    if (!states.has(close)) return invalid('portfolio', row, 'paid_close');
    if (!scopes.has(scope)) return invalid('portfolio', row, 'hub_scope');
    const left = open === '1' && close === '0';
    if ((left || reason) && !CARE_REASONS.some((code) => code === reason))
      return invalid('portfolio', row, 'reason_code');
    payers.set(key, { row, scope, open, close, reason });
    if (open === '1') paidOpen++;
    if (close === '1') paidClose++;
    if (open === 'unknown' || close === 'unknown') unknown++;
    if (left) {
      lost++;
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
    if (scope === 'linked') {
      linked++;
      if (open === '1') linkedOpen++;
    } else if (scope === 'outside') outside++;
    else unresolved++;
  }
  let renewed = 0,
    notRenewed = 0,
    pending = 0;
  for (const [index, fields] of (r?.rows ?? []).entries()) {
    const [key, dueOn, result] = fields as [string, string, string];
    const item = payers.get(key);
    if (!item || item.renewal) return invalid('renewals', index + 2, 'payer_key');
    if (!renewalDate.safeParse(dueOn).success || dueOn.slice(0, 7) !== input.period)
      return invalid('renewals', index + 2, 'due_on');
    if (result === 'renewed') renewed++;
    else if (result === 'not_renewed') notRenewed++;
    else if (result === 'pending') pending++;
    else return invalid('renewals', index + 2, 'result');
    item.renewal = { dueOn, result };
  }
  const seen = new Set<string>();
  const matched = new Set<string>();
  for (const [index, fields] of l.rows.entries()) {
    const row = index + 2;
    const [key, server, company] = fields as [string, string, string];
    const item = payers.get(key);
    if (item?.scope !== 'linked') return invalid('links', row, 'payer_key');
    if (!uuid.safeParse(server).success) return invalid('links', row, 'server_id');
    const pair = server.toLowerCase() + '/' + company;
    if (!company || seen.has(pair) || !clients.has(pair)) return invalid('links', row, 'external_company_id');
    matched.add(key);
    seen.add(pair);
    matchedRows?.push({ pair, key, payer: item });
  }
  for (const [key, { row, scope }] of payers) {
    if (scope === 'linked' && !matched.has(key)) return invalid('portfolio', row, 'hub_scope');
    const item = payers.get(key)!;
    if (item.open === '1' && item.close === '0') losses?.push({ key, payer: item });
  }
  const actual = {
    rows: payers.size,
    links: seen.size,
    paidOpen,
    paidClose,
    ...(r ? { renewals: r.rows.length } : {}),
  };
  const differences = (Object.keys(actual) as (keyof typeof actual)[]).filter((k) => actual[k] !== control[k]);
  const complete = !unknown && !differences.length;
  return {
    status: complete ? ('final' as const) : ('preliminary' as const),
    ...actual,
    renewal: r ? { due: r.rows.length, renewed, notRenewed, pending, complete: complete && !pending } : null,
    retained: [...payers.values()].filter((x) => x.open === '1' && x.close === '1').length,
    added: [...payers.values()].filter((x) => x.open === '0' && x.close === '1').length,
    lost,
    reasons,
    unknown,
    linked,
    linkedOpen,
    outside,
    unresolved,
    differences,
    percent: complete && paidOpen ? (100 * lost) / paidOpen : null,
  };
}

export type CareTotals = Exclude<ReturnType<typeof previewCareMonth>, { status: 'rejected' }>;
