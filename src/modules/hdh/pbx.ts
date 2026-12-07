import 'server-only';
import { getEnv } from '@/env';

// Модуль hdh: клиент API АТС OnlinePBX (веха C6; ТЗ 19.11, CH-06, CH-51; план C6, решения 3 и 8; решение 0271).
// Интерфейс, настоящая реализация и заглушка (CLAUDE.md "внешний сервис"). Ключ API (key_id:key) только из
// окружения. Официальная документация API открывается только с ключом АТС (сверка 07.12.2026), поэтому методы
// обратной проверки звонка и звонка из портала не подтверждены: настоящая реализация отвечает "не поддерживается",
// пока их не сверят на тестовом внутреннем номере (ответы владельца 0271, пункты 2 и 3). Тогда события АТС
// принимаются только с адресов из настроек аккаунта АТС, а кнопка "Позвонить" не показывается.

export type OriginateResult = { ok: true } | { ok: false; reason: 'unsupported' | 'failed' };

export interface PbxApi {
  readonly enabled: boolean;
  /** Обратная проверка звонка по идентификатору АТС. null: АТС такой проверки не даёт (решение 0271, ответ 3). */
  confirmCall(domain: string, callId: string): Promise<boolean | null>;
  /** Звонок из обращения: АТС звонит на внутренний номер сотрудника, затем клиенту (CH-51). */
  originate(domain: string, input: { extension: string; number: string }): Promise<OriginateResult>;
  /** Поддерживает ли реализация звонок из портала (кнопка "Позвонить"). */
  readonly canOriginate: boolean;
}

type Config = { apiKey?: string | undefined; apiUrl: string };

/**
 * Настоящая реализация. Ключ задан: АТС считается подключённой, но проверка звонка и звонок из портала ждут сверки
 * методов (вопрос 31 к OnlinePBX). Адрес API закреплён в окружении (ONLINEPBX_API_URL).
 */
export function createOnlinePbx(cfg: Config): PbxApi {
  return {
    enabled: Boolean(cfg.apiKey),
    canOriginate: false,
    async confirmCall() {
      return null;
    },
    async originate() {
      return { ok: false, reason: 'unsupported' };
    },
  };
}

/** Заглушка АТС для тестов и стенда: известные звонки, запросы звонка из портала, отказ по требованию. */
export class MemoryPbx implements PbxApi {
  readonly enabled = true;
  /** Отвечает ли заглушка на обратную проверку (иначе null, как настоящая АТС без метода). */
  confirms = true;
  canOriginate = true;
  readonly known = new Set<string>();
  readonly originated: { domain: string; extension: string; number: string }[] = [];
  failOriginate = false;

  async confirmCall(_domain: string, callId: string): Promise<boolean | null> {
    return this.confirms ? this.known.has(callId) : null;
  }
  async originate(domain: string, input: { extension: string; number: string }): Promise<OriginateResult> {
    if (!this.canOriginate) return { ok: false, reason: 'unsupported' };
    if (this.failOriginate) return { ok: false, reason: 'failed' };
    this.originated.push({ domain, ...input });
    return { ok: true };
  }
}

const shared = globalThis as typeof globalThis & { __hubPbx?: PbxApi; __hubTestPbx?: PbxApi | null };

/** Клиент процесса по настройкам окружения. */
export function getPbx(): PbxApi {
  if (shared.__hubTestPbx) return shared.__hubTestPbx;
  if (!shared.__hubPbx) {
    const env = getEnv();
    shared.__hubPbx = createOnlinePbx({ apiKey: env.ONLINEPBX_API_KEY, apiUrl: env.ONLINEPBX_API_URL });
  }
  return shared.__hubPbx;
}

/** Подменяет клиент в тестах. null возвращает клиент по настройкам. */
export function setPbxForTests(api: PbxApi | null): void {
  shared.__hubTestPbx = api;
}
