import 'server-only';
import { getTelegramBot } from '../telegram';

// Обслуживание бота из команды консоли hub (решение 0018): сведения о боте (вебхук ставит кнопка "Подключить Telegram" или hub telegram:connect, веха C2).
// Отдельный файл: команда консоли не должна тянуть тексты писем и библиотеку переводов.

/** Включён ли бот и как его найти в Telegram. */
export async function telegramInfo(): Promise<{ enabled: false } | { enabled: true; username: string }> {
  const bot = getTelegramBot();
  if (!bot.enabled) return { enabled: false };
  return { enabled: true, username: (await bot.getMe()).username };
}
