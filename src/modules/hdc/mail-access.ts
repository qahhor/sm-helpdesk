import 'server-only';

// Модуль hdc: повторная проверка доступа получателя перед отправкой письма (W15, строка A2.2; долг K2 B10). Письмо
// ждёт в очереди, и за это время получатель может потерять доступ к тому, о чём письмо (перенос статьи, смена роли).
// Очередь (hdn) своих правил доступа не имеет: правило даёт модуль, которому принадлежит объект, и подключает его файл
// src/wiring.ts, как справочник контактов. Шаблон без проверки отправляется как раньше.

/** Строка очереди с адресатом-пользователем: шаблон, получатель и данные письма. */
export type MailAccessInput = { template: string; userId: string; payload: Record<string, unknown>; ticketId?: string | null; messageId?: string | null };
/** Истина: получателю всё ещё можно отправить это письмо. */
export type MailAccessCheck = (input: MailAccessInput) => Promise<boolean>;

const shared = globalThis as typeof globalThis & { __hubMailAccess?: Map<string, MailAccessCheck> };

/** Подключает проверку шаблона. Вызывается один раз при запуске процесса из src/wiring.ts. */
export function registerMailAccessCheck(template: string, check: MailAccessCheck): void {
  (shared.__hubMailAccess ??= new Map()).set(template, check);
}

/** Можно ли сейчас отправить письмо получателю: проверка шаблона, если она подключена. */
export async function mailAccessAllowed(input: MailAccessInput): Promise<boolean> {
  const check = shared.__hubMailAccess?.get(input.template);
  return check ? check(input) : true;
}
