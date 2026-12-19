import 'server-only';
import { getEnv } from '@/env';
import type { PbxCallRecord } from './pbx-events';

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
  originate(domain: string, input: { extension: string; number: string; requestId?: string }): Promise<OriginateResult>;
  /** Поддерживает ли реализация звонок из портала (кнопка "Позвонить"). */
  readonly canOriginate: boolean;
  /** Только подтверждённая связь идентификаторов. По номеру искать нельзя. */
  callForOrder?(domain: string, requestId: string, extension: string): Promise<string | null>;
  /**
   * Свежая ссылка на запись звонка по идентификатору АТС (веха C7, план C7, решение 4). unsupported: метода нет
   * (вопрос 31 к OnlinePBX без ответа), тогда портал выдаёт ссылку, сохранённую из события call-end.
   */
  recordingLink(domain: string, callId: string): Promise<RecordingLinkResult>;
  /**
   * Запись потоком для передачи в сервис расшифровки (ответ владельца 0272, п. 3). Портал её не сохраняет: поток
   * уходит прямо в Transcriber и закрывается. unsupported: способ получения записи у АТС ещё не сверен.
   */
  openRecording(url: string): Promise<RecordingStreamResult>;
  /**
   * Журнал звонков АТС за окно (веха C7, поток Д, пункт 2; решение 0277): звонки, которые шли в окне, в полях
   * события АТС. Портал сверяет его после сбоя. unsupported: метод не сверен с OnlinePBX (вопрос 31).
   */
  callHistory(domain: string, window: { from: Date; to: Date }): Promise<CallHistoryResult>;
}

export type RecordingLinkResult = { ok: true; url: string } | { ok: false; reason: 'unsupported' | 'failed' };
export type CallHistoryResult = { ok: true; calls: PbxCallRecord[] } | { ok: false; reason: 'unsupported' | 'failed' };
export type RecordingStreamResult = { ok: true; body: ReadableStream<Uint8Array>; contentType: string } | { ok: false; reason: 'unsupported' | 'failed' };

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
    // Записи (веха C7): методы не сверены с OnlinePBX (вопрос 31), сетевых запросов нет.
    async recordingLink() {
      return { ok: false, reason: 'unsupported' };
    },
    async openRecording() {
      return { ok: false, reason: 'unsupported' };
    },
    // Журнал звонков (веха C7, поток Д): метод истории звонков не сверен с OnlinePBX (вопрос 31), сетевых запросов нет.
    async callHistory() {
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
  loseNextResponse = false;
  private orders = new Map<string, { domain: string; extension: string; number: string; calls: Set<string> }>();
  recordOrderEvent(requestId: string, externalCallId: string) {
    const order = this.orders.get(requestId);
    if (!order || !externalCallId) throw new Error('Неизвестный учебный заказ звонка');
    order.calls.add(externalCallId);
  }
  async callForOrder(domain: string, requestId: string, extension: string) {
    const order = this.orders.get(requestId);
    return order && order.domain === domain && order.extension === extension && order.calls.size === 1
      ? [...order.calls][0]!
      : null;
  }

  async confirmCall(_domain: string, callId: string): Promise<boolean | null> {
    // Звонок из журнала АТС она тоже знает.
    return this.confirms ? this.known.has(callId) || this.history.some((c) => c.uuid === callId) : null;
  }
  async originate(domain: string, input: { extension: string; number: string; requestId?: string }): Promise<OriginateResult> {
    if (!this.canOriginate) return { ok: false, reason: 'unsupported' };
    if (this.failOriginate) return { ok: false, reason: 'failed' };
    if (input.requestId) {
      const prior = this.orders.get(input.requestId);
      if (prior)
        return prior.domain === domain && prior.extension === input.extension && prior.number === input.number
          ? { ok: true }
          : { ok: false, reason: 'failed' };
      this.orders.set(input.requestId, { domain, ...input, calls: new Set() });
    }
    this.originated.push({ domain, ...input });
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new Error('Учебная потеря ответа АТС');
    }
    return { ok: true };
  }

  // --- Записи (веха C7) ---
  /** Свежие ссылки по идентификатору звонка АТС; пусто: метода нет, как у настоящей АТС до сверки. */
  readonly links = new Map<string, string>();
  linkSupported = false;
  /** Записи по ссылке: байты, тип и обрыв потока после стольких байт (сбой посреди передачи). */
  readonly recordings = new Map<string, { bytes: Uint8Array; contentType: string; breakAfter?: number }>();
  /** Открытые и закрытые потоки записей: тест проверяет, что портал закрывает каждый. */
  opened = 0;
  closed = 0;

  async recordingLink(_domain: string, callId: string): Promise<RecordingLinkResult> {
    if (!this.linkSupported) return { ok: false, reason: 'unsupported' };
    const url = this.links.get(callId);
    return url ? { ok: true, url } : { ok: false, reason: 'failed' };
  }

  async openRecording(url: string): Promise<RecordingStreamResult> {
    const found = this.recordings.get(url);
    if (!found) return { ok: false, reason: 'failed' };
    this.opened += 1;
    let offset = 0;
    let finished = false;
    const done = () => {
      if (!finished) {
        finished = true;
        this.closed += 1;
      }
    };
    const chunk = 1024;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (found.breakAfter !== undefined && offset >= found.breakAfter) {
          done();
          controller.error(new Error('АТС оборвала передачу записи'));
          return;
        }
        if (offset >= found.bytes.byteLength) {
          done();
          controller.close();
          return;
        }
        const end = Math.min(found.bytes.byteLength, offset + chunk, found.breakAfter ?? Number.MAX_SAFE_INTEGER);
        controller.enqueue(found.bytes.slice(offset, end));
        offset = end;
      },
      cancel: () => done(),
    });
    return { ok: true, body, contentType: found.contentType };
  }

  // --- Журнал звонков (веха C7, поток Д) ---
  /** Звонки АТС; в ответ идут те, что шли в окне (начало не позже конца окна, завершение не раньше начала). */
  readonly history: PbxCallRecord[] = [];
  /** Запросы журнала: тест проверяет окно сверки. */
  readonly historyRequests: { domain: string; from: Date; to: Date }[] = [];
  /** АТС отвечает ошибкой. */
  historyFails = false;
  /** Отдавать весь журнал без отбора по окну (АТС, которая окно не учитывает). */
  ignoreWindow = false;

  async callHistory(domain: string, window: { from: Date; to: Date }): Promise<CallHistoryResult> {
    this.historyRequests.push({ domain, from: window.from, to: window.to });
    if (this.historyFails) return { ok: false, reason: 'failed' };
    const from = window.from.getTime() / 1000;
    const to = window.to.getTime() / 1000;
    return { ok: true, calls: this.history.filter((c) => this.ignoreWindow || (c.date <= to && c.date + c.call_duration >= from)) };
  }
}

const shared = globalThis as typeof globalThis & { __hubPbx?: PbxApi; __hubTestPbx?: PbxApi | null };

/**
 * Подмена клиента для всех АТС: заглушка тестов (setPbxForTests) или стенда (HUB_TEST_PBX=1). Нет подмены: null,
 * клиент создаётся на аккаунт с его ключом (core/pbx-client.ts).
 */
export function pbxOverride(): PbxApi | null {
  if (shared.__hubTestPbx) return shared.__hubTestPbx;
  return getEnv().HUB_TEST_PBX === '1' ? getPbx() : null;
}

/** Клиент процесса по настройкам окружения (ключ ONLINEPBX_API_KEY): то, что не зависит от аккаунта (поток записи). */
export function getPbx(): PbxApi {
  if (shared.__hubTestPbx) return shared.__hubTestPbx;
  if (!shared.__hubPbx) {
    const env = getEnv();
    if (env.HUB_TEST_PBX === '1') {
      // Заглушка стенда (веха CA, браузерный SC7): обратной проверки нет, события только с адресов аккаунта АТС.
      const stub = new MemoryPbx();
      stub.confirms = false;
      shared.__hubPbx = stub;
    } else shared.__hubPbx = createOnlinePbx({ apiKey: env.ONLINEPBX_API_KEY, apiUrl: env.ONLINEPBX_API_URL });
  }
  return shared.__hubPbx;
}

/** Подменяет клиент в тестах. null возвращает клиент по настройкам. */
export function setPbxForTests(api: PbxApi | null): void {
  shared.__hubTestPbx = api;
}
