import { env } from '@/env';
import { type FunctionDef, functionValue } from '@/modules/hdc/api';
import { FUNCTION_GROUPS, FUNCTIONS } from '@/settings-registry';
import type { StatusTone } from '@/ui/components/StatusLabel';

// Данные экрана "Функции" (план HDC2, 1.2; решение 0658): состояние функций, зависимости и настройки сервера.

export const FUNCTIONS_PATH = '/agent/settings/functions';
export const VIEWS = ['portal', 'orgs'] as const;
export type FunctionsView = (typeof VIEWS)[number];

export type FunctionRow = {
  def: FunctionDef;
  value: boolean | string;
  /** Функция сейчас работает: включена сама и включено то, без чего она не действует. */
  active: boolean;
  /** Ключ выключенной функции, из-за которой эта не действует. */
  blockedBy: string | null;
};

/** Включено ли значение: у режима выключенным считается off. */
const isOn = (value: boolean | string): boolean => (typeof value === 'boolean' ? value : value !== 'off');

/** forced: функции, которые включены независимо от настройки (второй фактор на рабочем адресе). */
export function functionRows(values: ReadonlyMap<string, unknown>, forced: ReadonlySet<string>): { group: string; rows: FunctionRow[] }[] {
  const state = new Map(FUNCTIONS.map((def) => [def.key, forced.has(def.key) ? true : functionValue(def, values.get(def.code))]));
  const row = (def: FunctionDef): FunctionRow => {
    const value = state.get(def.key) ?? false;
    const blockedBy = def.needs && isOn(value) && !isOn(state.get(def.needs) ?? false) ? def.needs : null;
    return { def, value, active: isOn(value) && blockedBy === null, blockedBy };
  };
  return FUNCTION_GROUPS.map((group) => ({ group, rows: FUNCTIONS.filter((def) => def.group === group).map(row) }));
}

export type ServerState = 'connected' | 'stub' | 'none' | 'postgres' | 'typesense';
export const SERVER_TONE: Record<ServerState, StatusTone> = { connected: 'green', stub: 'orange', none: 'gray', postgres: 'blue', typesense: 'green' };

/** Состояние внешних сервисов по окружению сервера: без адресов, ключей и имён. */
export function serverStates(): { key: string; state: ServerState }[] {
  const has = (value: unknown): ServerState => (value ? 'connected' : 'none');
  return [
    { key: 'search', state: env.SEARCH_PROVIDER === 'typesense' ? 'typesense' : env.SEARCH_PROVIDER === 'postgres' ? 'postgres' : 'stub' },
    { key: 'mail', state: env.MAIL_TRANSPORT === 'resend' ? 'connected' : env.MAIL_TRANSPORT === 'none' ? 'none' : 'stub' },
    { key: 'replies', state: has(env.REPLY_DOMAIN) },
    { key: 'files', state: env.FILE_STORAGE === 'r2' ? 'connected' : 'stub' },
    { key: 'antivirus', state: env.CLAMAV_HOST ? 'connected' : 'stub' },
    { key: 'vectors', state: env.EMBEDDINGS === 'tei' ? 'connected' : 'stub' },
    { key: 'telegram', state: has(env.TELEGRAM_BOT_TOKEN) },
    { key: 'botCheck', state: has(env.TURNSTILE_SITE_KEY) },
    { key: 'verifix', state: has(env.VERIFIX_CLIENT_ID) },
  ];
}
