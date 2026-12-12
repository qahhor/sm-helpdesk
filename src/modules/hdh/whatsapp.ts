import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/env';

// Модуль hdh: клиент WhatsApp Cloud API (веха C5; ТЗ 19.8, CH-31; решение 0270, сверка с документацией Meta). Обычный
// fetch к Graph API версии WHATSAPP_GRAPH_VERSION, токен в заголовке Authorization. Секреты только из окружения:
// токен доступа, секрет приложения (подпись вебхука X-Hub-Signature-256) и проверочный код подтверждения адреса. Без
// токена и секрета канал выключен. Заглушка MemoryWhatsApp для тестов и стенда без Meta.

/** Версия Graph API (решение 0270, п. 1): последняя на 07.12.2026. */
export const WHATSAPP_GRAPH_VERSION = 'v27.0';
const TIMEOUT_MS = 10_000;

export type WaSendBody = Record<string, unknown>;
export type WaMedia = { url: string; mime: string | null; size: number | null };
export type WaTemplate = { name: string; language: string; category: string; status: string; body: string; variables: number };

export interface WhatsAppApi {
  readonly enabled: boolean;
  /** Подпись тела секретом приложения: "sha256=<hex>", сравнение за постоянное время. */
  checkSignature(body: string, header: string | null): boolean;
  /** Проверочный код подтверждения адреса вебхука. */
  checkVerifyToken(token: string | null): boolean;
  /** Отправка сообщения номером: идентификатор сообщения WhatsApp (wamid). */
  send(phoneNumberId: string, body: WaSendBody): Promise<{ messageId: string }>;
  media(mediaId: string): Promise<WaMedia | null>;
  download(url: string, maxBytes: number): Promise<Uint8Array | null>;
  templates(wabaId: string): Promise<WaTemplate[]>;
}

/** Ошибка Graph API: статус HTTP и код WhatsApp (131047: окно закрыто; 130429, 131056: слишком часто). */
export class WhatsAppError extends Error {
  readonly status: number | null;
  readonly code: number | null;

  constructor(what: string, status: number | null, code: number | null = null) {
    super(status === null ? `WhatsApp не ответил на ${what}` : `WhatsApp ответил ${status}${code ? ` (${code})` : ''} на ${what}`);
    this.name = 'WhatsAppError';
    this.status = status;
    this.code = code;
  }
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function signatureOf(body: string, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(body, 'utf8').digest('hex')}`;
}

type Config = { token?: string | undefined; appSecret?: string | undefined; verifyToken?: string | undefined; apiUrl: string };

export function createWhatsApp(cfg: Config): WhatsAppApi {
  const enabled = Boolean(cfg.token && cfg.appSecret);
  const base = `${cfg.apiUrl.replace(/\/$/, '')}/${WHATSAPP_GRAPH_VERSION}`;
  async function call(what: string, url: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(url, { ...init, headers: { authorization: `Bearer ${cfg.token}`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new WhatsAppError(what, null);
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { code?: unknown } } | null;
      throw new WhatsAppError(what, response.status, typeof body?.error?.code === 'number' ? body.error.code : null);
    }
    return response;
  }
  return {
    enabled,
    checkSignature(body, header) {
      return Boolean(cfg.appSecret && header && same(header, signatureOf(body, cfg.appSecret)));
    },
    checkVerifyToken(token) {
      return Boolean(cfg.verifyToken && token && same(token, cfg.verifyToken));
    },
    async send(phoneNumberId, body) {
      const response = await call('отправку', `${base}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...body }),
      });
      const json = (await response.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null;
      const id = json?.messages?.[0]?.id;
      if (typeof id !== 'string') throw new WhatsAppError('отправку', response.status);
      return { messageId: id };
    },
    async media(mediaId) {
      const response = await call('файл', `${base}/${encodeURIComponent(mediaId)}`).catch((error: unknown) => {
        if (error instanceof WhatsAppError && (error.status === 400 || error.status === 404)) return null;
        throw error;
      });
      if (!response) return null;
      const json = (await response.json()) as { url?: unknown; mime_type?: unknown; file_size?: unknown };
      return typeof json.url === 'string' ? { url: json.url, mime: typeof json.mime_type === 'string' ? json.mime_type : null, size: typeof json.file_size === 'number' ? json.file_size : null } : null;
    },
    async download(url, maxBytes) {
      const response = await call('загрузку файла', url);
      const data = new Uint8Array(await response.arrayBuffer());
      return data.byteLength > maxBytes ? null : data;
    },
    async templates(wabaId) {
      const out: WaTemplate[] = [];
      let next: string | null = `${base}/${encodeURIComponent(wabaId)}/message_templates?limit=100&fields=name,language,category,status,components`;
      for (let page = 0; next && page < 20; page++) {
        const json = (await (await call('шаблоны', next)).json()) as { data?: unknown[]; paging?: { next?: unknown } };
        for (const item of json.data ?? []) {
          const t = item as { name?: unknown; language?: unknown; category?: unknown; status?: unknown; components?: { type?: unknown; text?: unknown }[] };
          if (typeof t.name !== 'string' || typeof t.language !== 'string') continue;
          const body = t.components?.find((c) => c.type === 'BODY')?.text;
          const text = typeof body === 'string' ? body : '';
          out.push({ name: t.name, language: t.language, category: String(t.category ?? ''), status: String(t.status ?? ''), body: text, variables: new Set(text.match(/\{\{\d+\}\}/g) ?? []).size });
        }
        next = typeof json.paging?.next === 'string' ? json.paging.next : null;
      }
      return out;
    },
  };
}

/** Заглушка Cloud API (CLAUDE.md "внешний сервис: интерфейс, реализация и заглушка"): запоминает отправленное. */
export class MemoryWhatsApp implements WhatsAppApi {
  static readonly APP_SECRET = 'memory-whatsapp-app-secret';
  static readonly VERIFY_TOKEN = 'memory-whatsapp-verify-token';
  readonly enabled = true;
  readonly sent: { phoneNumberId: string; body: WaSendBody; messageId: string }[] = [];
  /** Следующие отправки отвечают этой ошибкой (окно закрыто, предел), потом снова успех. */
  failNext: WhatsAppError[] = [];
  files = new Map<string, { data: Uint8Array; mime: string }>();
  catalog: WaTemplate[] = [];
  private serial = 0;

  checkSignature(body: string, header: string | null): boolean {
    return header !== null && same(header, signatureOf(body, MemoryWhatsApp.APP_SECRET));
  }
  checkVerifyToken(token: string | null): boolean {
    return token !== null && same(token, MemoryWhatsApp.VERIFY_TOKEN);
  }
  async send(phoneNumberId: string, body: WaSendBody): Promise<{ messageId: string }> {
    const failure = this.failNext.shift();
    if (failure) throw failure;
    const messageId = `wamid.memory.${++this.serial}`;
    this.sent.push({ phoneNumberId, body, messageId });
    return { messageId };
  }
  async media(mediaId: string): Promise<WaMedia | null> {
    const file = this.files.get(mediaId);
    return file ? { url: `memory://${mediaId}`, mime: file.mime, size: file.data.byteLength } : null;
  }
  async download(url: string, maxBytes: number): Promise<Uint8Array | null> {
    const file = this.files.get(url.replace('memory://', ''));
    return file && file.data.byteLength <= maxBytes ? file.data : null;
  }
  async templates(): Promise<WaTemplate[]> {
    return [...this.catalog];
  }
}

const shared = globalThis as typeof globalThis & { __hubWhatsApp?: WhatsAppApi; __hubTestWhatsApp?: WhatsAppApi | null };

/** Заглушка тестов для всех номеров (setWhatsAppForTests), иначе null. */
export function whatsappOverride(): WhatsAppApi | null {
  return shared.__hubTestWhatsApp ?? null;
}

/** Клиент процесса по настройкам окружения: номер, подключённый до EXT1-2 (secret_ref WHATSAPP_ACCESS_TOKEN). */
export function getWhatsApp(): WhatsAppApi {
  if (shared.__hubTestWhatsApp) return shared.__hubTestWhatsApp;
  if (!shared.__hubWhatsApp) {
    const env = getEnv();
    shared.__hubWhatsApp = createWhatsApp({ token: env.WHATSAPP_ACCESS_TOKEN, appSecret: env.WHATSAPP_APP_SECRET, verifyToken: env.WHATSAPP_VERIFY_TOKEN, apiUrl: env.WHATSAPP_API_URL });
  }
  return shared.__hubWhatsApp;
}

/** Подменяет клиент в тестах. null возвращает клиент по настройкам. */
export function setWhatsAppForTests(api: WhatsAppApi | null): void {
  shared.__hubTestWhatsApp = api;
}
