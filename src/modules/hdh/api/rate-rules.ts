import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля каналов связи (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Сообщения из канала: 30 в минуту на отправителя в аккаунте канала (веха C0, C-T9). Сверх предела: без обращения. */
  channelPerSender: { limit: 30, windowSec: 60 },
  /** Новые сессии чата на сайте: 3 в час с адреса (веха C4, C-T9; план C4, решение 2). */
  visitorSessionPerIp: { limit: 3, windowSec: 3600 },
  /** Новые сессии чата на сайте без адреса посетителя (прокси не передал заголовок): 30 в час на всех вместе (план MR4, решение 0500). */
  visitorSessionNoIp: { limit: 30, windowSec: 3600 },
  /** Новые обращения из канала: 10 в час на отправителя, как из почты (веха C0, C-T9). */
  channelTicketPerSender: { limit: 10, windowSec: 3600 },
  /** Ответ отправителю "канал выключен": не чаще раза в час на диалог (CH-20). */
  channelDisabledNotice: { limit: 1, windowSec: 3600 },
  /** Разбор события канала считает предел один раз: повтор задачи предел не расходует. */
  channelEventOnce: { limit: 1, windowSec: 86_400 },
} as const satisfies Record<string, RateRule>;
