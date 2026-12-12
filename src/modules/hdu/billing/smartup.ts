import 'server-only';
import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { type McpCaller, McpToolError } from '@/modules/hdc/api/mcp-client';
import type { BillingLicence } from '../schema';
import { type BillingDirectory, type BillingInstance, type BillingInstanceSummary, BillingUnavailableError } from './types';

// Модуль hdu: биллинг Smartup через сервер MCP Smartup на smartup.online (план INT1, шаг INT1-2, решение 0433).
//
// Инструменты и маршруты взяты из каталога коннектора Smartup MCP (billing_catalog, проверено 12.12.2026): список
// установок /billing/bln/instance_list:table (billing_list) и карточка установки /billing/bln/instance_view:model
// (billing_read). Ответ списка: { columns: string[], rows: unknown[][], total }. Значения берутся по имени колонки,
// поэтому порядок колонок Smartup может менять.
//
// Денег нет: колонки monthly_amount и debt приходят в списке по умолчанию и отбрасываются здесь же, цена лицензии из
// карточки не читается. Всё, что пришло, считается недоверенным вводом: строки обрезаются, даты проверяются.

export { BillingUnavailableError } from './types';

const LIST_ROUTE = '/billing/bln/instance_list:table';
const VIEW_ROUTE = '/billing/bln/instance_view:model';
const SEARCH_LIMIT = 20;
const SEARCH_EXTRA = ['responsible_person_tin', 'url'];
const READ_EXTRA = ['responsible_person_id', 'responsible_person_tin', 'url', 'version_name', 'server_online', 'onboarding_manager_person_name', 'responsible_manager_name', 'state', 'activity_type_names'];
const TIN = /^[0-9]{9,14}$/;

/**
 * Строка лицензии в карточке установки: [идентификатор, название, вид, цена, состояние, количество]. Порядок проверен
 * по одной карточке 12.12.2026 (**предположение** для последнего поля: количество); цена (индекс 3) не читается.
 */
const LICENCE = { name: 1, kind: 2, state: 4, quantity: 5 } as const;
const LICENCES_MAX = 200;

const listShape = noProtoKeys(z.object({ columns: z.array(z.string().max(80)).max(80), rows: z.array(z.array(z.unknown()).max(80)).max(100) }));
const viewShape = noProtoKeys(z.object({ result: noProtoKeys(z.object({ licenses: z.array(z.array(z.unknown()).max(20)).max(500).optional() }).passthrough()) }));

export const text = (value: unknown, max: number): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, max);
  if (typeof value !== 'string') return null;
  // Управляющие знаки из данных Smartup не переносятся.
  const clean = value.replace(/\p{Cc}/gu, ' ').trim();
  return clean ? clean.slice(0, max) : null;
};
export const positive = (value: unknown): number | null => {
  const n = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
};
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : null);
export const flag = (value: unknown): boolean | null => (value === true || value === 'Y' || value === 1 ? true : value === false || value === 'N' || value === 0 ? false : null);
/** Дата 'ГГГГ-ММ-ДД' или 'ДД.ММ.ГГГГ' (с временем или без) в 'ГГГГ-ММ-ДД'. */
export function billingDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(value);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : ru ? [ru[3], ru[2], ru[1]] : [];
  if (!y || !m || !d) return null;
  const at = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return at.getUTCFullYear() === Number(y) && at.getUTCMonth() === Number(m) - 1 && at.getUTCDate() === Number(d) ? `${y}-${m}-${d}` : null;
}
const tin = (value: unknown): string | null => {
  const t = text(value, 20);
  return t && TIN.test(t) ? t : null;
};

export type Row = Record<string, unknown>;

/** Строки ответа списка Smartup (columns + rows) объектами по именам колонок; ответ не по договору: bad_response. */
export function rowsOf(raw: unknown): Row[] {
  const parsed = listShape.safeParse(raw);
  if (!parsed.success) throw new BillingUnavailableError('bad_response');
  const { columns, rows } = parsed.data;
  return rows.map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
}

function summaryOf(row: Row): BillingInstanceSummary | null {
  const instanceId = positive(row.instance_id);
  const name = text(row.name, 300);
  if (!instanceId || !name) return null;
  return {
    instanceId,
    name,
    code: text(row.instance_code, 100),
    stateName: text(row.state_name, 100),
    categoryName: text(row.category_name, 100),
    tin: tin(row.responsible_person_tin),
    url: text(row.url, 500),
    licenceEndOn: billingDate(row.last_licence_end_date),
  };
}

function licencesOf(raw: unknown): BillingLicence[] {
  const parsed = viewShape.safeParse(raw);
  if (!parsed.success) throw new BillingUnavailableError('bad_response');
  return (parsed.data.result.licenses ?? []).slice(0, LICENCES_MAX).flatMap((line) => {
    const name = text(line[LICENCE.name], 300);
    return name ? [{ name, kind: text(line[LICENCE.kind], 100), quantity: count(line[LICENCE.quantity]), state: text(line[LICENCE.state], 20) }] : [];
  });
}

export function createSmartupBilling(mcp: McpCaller): BillingDirectory {
  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    try {
      return await mcp.callTool(name, args);
    } catch (error) {
      throw new BillingUnavailableError(error instanceof McpToolError ? 'refused' : 'unavailable');
    }
  };

  return {
    enabled: true,

    async search(query) {
      const q = query.trim().slice(0, 100);
      if (q.length < 2) return [];
      const filters = TIN.test(q) ? [{ field: 'responsible_person_tin', op: '=', value: q }] : [{ field: 'name', op: 'search', value: q }];
      const rows = rowsOf(await call('billing_list', { route: LIST_ROUTE, filters, extra_columns: SEARCH_EXTRA, limit: SEARCH_LIMIT }));
      return rows.flatMap((row) => summaryOf(row) ?? []);
    },

    async read(instanceId) {
      const rows = rowsOf(await call('billing_list', { route: LIST_ROUTE, filters: [{ field: 'instance_id', op: '=', value: instanceId }], extra_columns: READ_EXTRA, limit: 1 }));
      const row = rows[0];
      const summary = row ? summaryOf(row) : null;
      if (!row || !summary || summary.instanceId !== instanceId) return null;
      const licences = licencesOf(await call('billing_read', { route: VIEW_ROUTE, params: { instance_id: instanceId } }));
      const instance: BillingInstance = {
        ...summary,
        stateCode: text(row.state, 20),
        versionName: text(row.version_name, 100),
        serverOnline: flag(row.server_online),
        clientPersonId: positive(row.responsible_person_id),
        salesManager: text(row.sales_manager_person_name, 200),
        onboardingManager: text(row.onboarding_manager_person_name, 200),
        responsibleManager: text(row.responsible_manager_name, 200),
        activityTypes: text(row.activity_type_names, 300),
        licences,
      };
      return instance;
    },
  };
}
