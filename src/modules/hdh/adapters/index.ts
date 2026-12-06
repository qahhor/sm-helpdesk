import 'server-only';
import type { ChannelAdapter } from '../adapter';
import type { AccountKind } from '../pref';
import { telegramAdapter } from './telegram';
import { testAdapter } from './test';

// Модуль hdh: адаптер по виду аккаунта (ТЗ 19.15). Заглушка test (C0) и Telegram (C1); WhatsApp и чат подключаются
// в C5 и C3 своими адаптерами. Вид без адаптера не принимает и не отправляет: вебхук отвечает 404, строка очереди
// пропускается.

const overrides = new Map<AccountKind, ChannelAdapter | null>();

export function adapterFor(kind: AccountKind): ChannelAdapter | null {
  if (overrides.has(kind)) return overrides.get(kind) ?? null;
  if (kind === 'test') return testAdapter;
  if (kind === 'telegram_bot') return telegramAdapter;
  return null;
}

/** Подмена адаптера в тестах. null возвращает настоящий. */
export function setChannelAdapterForTests(kind: AccountKind, adapter: ChannelAdapter | null): void {
  if (adapter) overrides.set(kind, adapter);
  else overrides.delete(kind);
}
