import 'server-only';
import type { SendResult } from './adapter';
import { type TestSent, testChannelBox } from './adapters/test';

// Модуль hdh: заглушка канала в тестах (план C0, решение 2). Разрешает заглушку и задаёт её секрет, показывает
// отправленное, кладёт файлы для скачивания и задаёт ответы канала на следующие отправки.

export { setChannelAdapterForTests } from './adapters';
export { webhookKeyHash } from './core/accounts';
export { setTelegramBotFactoryForTests } from './core/telegram-bots';
export type { TestSent };

export const TEST_CHANNEL_SECRET = 'test-channel-secret-0123456789abcdef';

export function enableTestChannelForTests(on: boolean): void {
  const box = testChannelBox();
  box.allowed = on ? true : null;
  box.secret = on ? TEST_CHANNEL_SECRET : null;
  box.sent.length = 0;
  box.files.clear();
  box.results.length = 0;
}

export function testChannelSent(): readonly TestSent[] {
  return testChannelBox().sent;
}

export function putTestChannelFile(id: string, data: Uint8Array, mime: string | null): void {
  testChannelBox().files.set(id, { data, mime });
}

/** Ответы канала на следующие отправки по порядку: retry, blocked или error. */
export function scriptTestChannel(...results: SendResult[]): void {
  testChannelBox().results.push(...results);
}

// WhatsApp Cloud API в памяти (веха C5): клиент, подпись тела и разбор для тестов.
export { MemoryWhatsApp, setWhatsAppForTests, signatureOf, WhatsAppError } from './whatsapp';

// АТС в памяти (веха C6): обратная проверка звонка и звонок из обращения; журнал звонков для сверки после сбоя (C7).
export { MemoryPbx, setPbxForTests } from './pbx';

// Сервис расшифровки в памяти (веха C7): заданный текст и итог, отказ по требованию, счётчик вызовов.
export { MemoryTranscriber, setTranscriberForTests } from './transcriber';
