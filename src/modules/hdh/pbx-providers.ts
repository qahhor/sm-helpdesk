import 'server-only';
import { getEnv } from '@/env';
import { createOnlinePbx, type PbxApi } from './pbx';
import { type PbxCallRecord, type PbxEvent, parsePbxBody, pbxBodyOf, pbxEventOfRecord } from './pbx-events';
import type { PbxProviderCode } from './pref';

// Модуль hdh: реестр провайдеров АТС (план EXT1-2, решение 4; решение 0340). Провайдер знает, как разобрать тело
// вебхука и запись журнала звонков в общий вид события (PbxEvent) и как создать клиент API с ключом аккаунта. Общая
// логика звонков (карточка, пропущенный, привязка к обращению) одна для всех провайдеров и живёт в core/calls.ts.
// Отказ от провайдера: выключить его АТС на экране "Каналы"; код провайдера остаётся, пока есть аккаунты с ним.

export type PbxProvider = {
  readonly code: PbxProviderCode;
  /** Тело запроса вебхука в объект (JSON или форма). null: не разобрать. */
  bodyOf(text: string, contentType: string | null): unknown;
  /** Событие вебхука в общий вид. null: событие, которое портал не разбирает (внутренний звонок и т. п.). */
  parse(raw: unknown, now: number): PbxEvent | null;
  /** Запись журнала звонков АТС в общий вид (сверка после сбоя). */
  eventOfRecord(record: PbxCallRecord, now: number): PbxEvent | null;
  /** Клиент API с ключом аккаунта. Ключа нет: клиент выключен (enabled false), сетевых запросов нет. */
  createApi(cfg: { apiKey: string | null }): PbxApi;
};

const onlinepbx: PbxProvider = {
  code: 'onlinepbx',
  bodyOf: pbxBodyOf,
  parse: parsePbxBody,
  eventOfRecord: pbxEventOfRecord,
  createApi: ({ apiKey }) => createOnlinePbx({ apiKey: apiKey ?? undefined, apiUrl: getEnv().ONLINEPBX_API_URL }),
};

const PROVIDERS: Record<PbxProviderCode, PbxProvider> = { onlinepbx };

/** Провайдер аккаунта АТС по config.provider; не задан: OnlinePBX (аккаунты до EXT1-2). Неизвестный код: null. */
export function pbxProviderOf(config: Record<string, unknown>): PbxProvider | null {
  const code = config.provider === undefined ? 'onlinepbx' : config.provider;
  return typeof code === 'string' && Object.hasOwn(PROVIDERS, code) ? PROVIDERS[code as PbxProviderCode] : null;
}
