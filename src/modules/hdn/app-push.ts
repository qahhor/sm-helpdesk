import 'server-only';
import { createHmac } from 'node:crypto';
import { getEnv } from '@/env';
import { guardedPostJson, LOOPBACK_HOSTS } from '@/security/outbound';

// Модуль hdn: событие push в приложении Smartup через сервер Smartup (план MOB1, решение 0410). Портал не ходит в
// FCM и APNs: он отправляет подписанное событие на адрес сервера Smartup организации, а тот шлёт push своим
// приложениям. Внешний сервис по правилам CLAUDE.md: интерфейс, настоящая реализация и заглушка (src/modules/hdn/testing.ts).
//
// Подпись: заголовок X-Hub-Signature вида t=<время в секундах>,v1=<HMAC-SHA256 от "<время>.<тело>" секретом сервера,
// шестнадцатеричная запись>. Время входит в подпись: перехваченное событие нельзя повторить позже с новым временем.
// Тело без текста ответа сотрудника и внутренних заметок: номер, тема до 60 знаков, что произошло, ссылка.

export const APP_PUSH_SIGNATURE_HEADER = 'x-hub-signature';
export const APP_PUSH_TIMEOUT_MS = 10_000;

/** Тело события. id: ключ повтора, у повторной отправки той же строки очереди тот же. */
export type AppPushEvent = {
  id: string;
  event: 'ticket.notice';
  server: string;
  subject: string;
  kind: string;
  ticket: { number: number; title: string };
  /** Готовый текст уведомления на языке человека: заголовок и строка о событии. */
  text: { title: string; body: string };
  locale: string;
  unread: number;
  url: string;
  sentAt: string;
};

/** Итог отправки: принято; у человека нет устройства (404, 410); повторить позже; отказ. */
export type AppPushResult = { kind: 'sent' } | { kind: 'no_device' } | { kind: 'retry'; status: number | null } | { kind: 'rejected'; status: number };

export interface AppPushSender {
  send(input: { url: string; secret: string; event: AppPushEvent; now: Date }): Promise<AppPushResult>;
}

/** Значение заголовка подписи для тела body в момент unixSeconds. */
export function appPushSignature(secret: string, unixSeconds: number, body: string): string {
  return `t=${unixSeconds},v1=${createHmac('sha256', secret).update(`${unixSeconds}.${body}`).digest('hex')}`;
}

/** Код ответа сервера Smartup в итог отправки. */
export function appPushOutcome(status: number): AppPushResult {
  if (status >= 200 && status < 300) return { kind: 'sent' };
  if (status === 404 || status === 410) return { kind: 'no_device' };
  if (status === 408 || status === 429 || status >= 500) return { kind: 'retry', status };
  return { kind: 'rejected', status };
}

type Post = typeof guardedPostJson;

/**
 * Настоящая отправка: POST JSON общим защищённым запросом портала (только https, без переадресаций и внутренних
 * адресов, 10 секунд на всё). Нет ответа: повтор.
 */
export function createHttpAppPushSender(hubUrl: string, post: Post = guardedPostJson): AppPushSender {
  const allowLoopback = LOOPBACK_HOSTS.has(new URL(hubUrl).hostname);
  return {
    async send({ url, secret, event, now }) {
      const body = JSON.stringify(event);
      const headers = { [APP_PUSH_SIGNATURE_HEADER]: appPushSignature(secret, Math.floor(now.getTime() / 1000), body), 'x-hub-event': event.event, 'idempotency-key': event.id };
      try {
        const result = await post({ allowLoopback }, url, { body, headers, timeoutMs: APP_PUSH_TIMEOUT_MS });
        return appPushOutcome(result.status);
      } catch {
        return { kind: 'retry', status: null };
      }
    },
  };
}

/** Заглушка в памяти: принимает всё и запоминает события. */
export class MemoryAppPushSender implements AppPushSender {
  readonly sent: { url: string; secret: string; event: AppPushEvent }[] = [];
  private next: AppPushResult | null = null;

  async send(input: { url: string; secret: string; event: AppPushEvent; now: Date }): Promise<AppPushResult> {
    const result = this.next ?? { kind: 'sent' };
    this.next = null;
    if (result.kind === 'sent') this.sent.push({ url: input.url, secret: input.secret, event: input.event });
    return result;
  }

  /** Следующая отправка вернёт этот итог. */
  answerNext(result: AppPushResult): void {
    this.next = result;
  }
}

const shared = globalThis as typeof globalThis & { __hubAppPush?: AppPushSender; __hubTestAppPush?: AppPushSender | null };

/** Отправитель процесса. */
export function getAppPushSender(): AppPushSender {
  if (shared.__hubTestAppPush) return shared.__hubTestAppPush;
  shared.__hubAppPush ??= createHttpAppPushSender(getEnv().HUB_URL);
  return shared.__hubAppPush;
}

/** Подменяет отправителя в тестах. null возвращает настоящего. */
export function setAppPushSenderForTests(sender: AppPushSender | null): void {
  shared.__hubTestAppPush = sender;
}
