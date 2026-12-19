import * as z from 'zod';
import { MAX_MONTH_BYTES, splitCareCsv } from './care-month';
import { HdtError } from './error';

export const feedKinds = ['usage', 'schedule', 'amounts'] as const;
export type FeedKind = (typeof feedKinds)[number];
export const headers = {
  usage: 'server_id,external_company_id,plan_key,seats,is_paid,last_login_on,observed_from,coverage',
  schedule: 'server_id,external_company_id,due_on,status',
  amounts: 'payer_key,currency,amount',
};
export type FeedRow = {
  key: string;
  seats?: number | null;
  paid?: boolean;
  plan?: string;
  login?: string | null;
  from?: string | null;
  full?: boolean;
  due?: string;
  status?: 'planned' | 'renewed' | 'cancelled';
  currency?: string;
  amount?: string;
};
export const activityKinds = ['licences_drop', 'no_login_14d'] as const;
export const dayMs = 86_400_000;
export const localDay = (date: Date) => new Date(+date + 5 * 3600_000).toISOString().slice(0, 10);
export const shiftDay = (date: string, n: number) => new Date(Date.parse(date) + n * dayMs).toISOString().slice(0, 10);
const endOfDay = (date: string) => Date.parse(date + 'T00:00:00+05:00') + dayMs;
const timestamp = z.iso.datetime({ offset: true });
const code = /^[a-zA-Z0-9_-]{1,64}$/;
const date = z.iso.date();
const id = z.uuid();
export class FeedIssue extends Error {
  constructor(readonly line: number, readonly field: string) { super('invalid_input'); }
}
function invalid(line: number, field: string): never { throw new FeedIssue(line, field); }

/** Ключи плательщиков и пары сервера с организацией заменяются до записи в БД. */
export function parseFeed(kind: FeedKind, day: string, bytes: Uint8Array, expected: number): FeedRow[] {
  if (!date.safeParse(day).success || !bytes.length || bytes.length > MAX_MONTH_BYTES) throw new HdtError('invalid_input');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return invalid(0, 'encoding'); }
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/, 50_002);
  if (lines.length > 50_001 || lines.length !== expected + 1 || expected < 1) invalid(0, 'rows');
  const header = headers[kind].split(',');
  const first = splitCareCsv(lines[0]!, header.length);
  if (!first || first.some((v, i) => v !== header[i])) invalid(1, 'header');
  const seen = new Set<string>();
  return lines.slice(1).map((line, i): FeedRow => {
    const n = i + 2;
    const fields = splitCareCsv(line, header.length) ?? invalid(n, 'csv');
    const [a = '', b = '', c = '', d = '', paid, login, from, coverage] = fields;
    const key = kind === 'amounts' ? a : a.toLowerCase() + '/' + b;
    const unique = kind === 'amounts' ? a + '/' + b : key;
    if (seen.has(unique)) invalid(n, 'duplicate');
    seen.add(unique);
    if (kind === 'amounts') {
      if (!code.test(a)) invalid(n, 'payer_key');
      if (!/^[A-Z]{3}$/.test(b)) invalid(n, 'currency');
      if (!/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/.test(c)) invalid(n, 'amount');
      return { key, currency: b, amount: c };
    }
    if (!id.safeParse(a).success || !code.test(b)) invalid(n, 'organization');
    if (kind === 'schedule') {
      if (!date.safeParse(c).success) invalid(n, 'due_on');
      if (d !== 'planned' && d !== 'renewed' && d !== 'cancelled') return invalid(n, 'status');
      return { key, due: c, status: d };
    }
    if (!code.test(c)) invalid(n, 'plan_key');
    if (d && !/^(0|[1-9]\d{0,8})$/.test(d)) invalid(n, 'seats');
    if (paid !== '0' && paid !== '1') invalid(n, 'is_paid');
    if (coverage !== 'full' && coverage !== 'partial') invalid(n, 'coverage');
    for (const value of [login, from]) {
      if (value && (!timestamp.safeParse(value).success || !Number.isFinite(Date.parse(value)) ||
        Date.parse(value) >= endOfDay(day))) invalid(n, 'time');
    }
    return { key, plan: c, seats: d ? Number(d) : null, paid: paid === '1', full: coverage === 'full',
      login: login || null, from: from || null };
  });
}

export function compareUsage(day: string, row?: FeedRow, prior?: FeedRow) {
  const eligible = row?.paid && row.full;
  const drop = eligible && prior?.paid && prior.full && prior.plan === row.plan && prior.seats && row.seats != null
    ? (row.seats * 5 <= prior.seats * 4 ? 'yes' : 'no') : 'unknown';
  const start = endOfDay(day) - 14 * dayMs;
  const quiet = eligible && row?.from && Date.parse(row.from) <= start
    ? (!row.login || Date.parse(row.login) < start ? 'yes' : 'no') : 'unknown';
  const signals = activityKinds.filter((_, index) => (index ? quiet : drop) === 'yes');
  return { drop, quiet, signals };
}

export function dueStep(days: number, status?: string) {
  if (status !== 'planned' || days > 30 || days < 0) return null;
  return days <= 7 ? 7 : days <= 14 ? 14 : 30;
}

/** Единица тестового файла - стоимость договора в валюте с точностью до сотых. */
export function moneyByCurrency(rows: FeedRow[]) {
  const cents = new Map<string, bigint>();
  for (const { currency, amount } of rows) {
    if (!currency || !amount) continue;
    const [units, fraction = ''] = amount.split('.');
    const minor = BigInt(units!) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
    cents.set(currency, (cents.get(currency) ?? BigInt(0)) + minor);
  }
  return Object.fromEntries([...cents].map(([currency, value]) => [currency,
    (String(value / BigInt(100)) + '.' + String(value % BigInt(100)).padStart(2, '0')) as Intl.StringNumericLiteral]));
}

// Гипотеза для сортировки. Баллы не означают вероятность ухода.
const weights: Record<string, number> = {
  leaving: 50, licences_drop: 25, no_login_14d: 25, competitor: 20, nps_detractor: 20, problem: 15,
  reopened: 15, low_ratings: 15, sla_breaches: 10, volume_spike: 10, other: 5,
};
export function riskAdvice(kinds: readonly string[], complete: boolean) {
  const active = new Set(kinds);
  const deductions = [...active].filter((k) => Object.hasOwn(weights, k))
    .map((kind) => ({ kind, points: weights[kind]! }));
  const score = complete ? Math.max(0, 100 - deductions.reduce((sum, item) => sum + item.points, 0)) : null;
  const action = active.has('leaving') || active.has('competitor') ? 'exit'
    : active.has('no_login_14d') ? 'access' : active.has('licences_drop') ? 'licences'
    : active.has('reopened') || active.has('problem') ? 'repeatIssue' : 'serviceCall';
  return { score, deductions, action };
}
