import 'server-only';
import type { ChannelAdapter } from '../adapter';
import type { AccountKind } from '../pref';
import { telegramAdapter } from './telegram';
import { testAdapter } from './test';
import { whatsappAdapter } from './whatsapp';

// Модуль hdh: адаптер по виду аккаунта (ТЗ 19.15). Заглушка test (C0), Telegram (C1), WhatsApp (C5); чат на сайте
// работает через /api/chat/* без адаптера (C4). Вид без адаптера не принимает и не отправляет: вебхук отвечает 404, строка очереди
// пропускается.

const overrides = new Map<AccountKind, ChannelAdapter | null>();

export function adapterFor(kind: AccountKind): ChannelAdapter | null {
  if (overrides.has(kind)) return overrides.get(kind) ?? null;
  if (kind === 'test') return testAdapter;
  if (kind === 'telegram_bot') return telegramAdapter;
  if (kind === 'whatsapp_number') return whatsappAdapter;
  return null;
}

/** Подмена адаптера в тестах. null возвращает настоящий. */
export function setChannelAdapterForTests(kind: AccountKind, adapter: ChannelAdapter | null): void {
  if (adapter) overrides.set(kind, adapter);
  else overrides.delete(kind);
}
