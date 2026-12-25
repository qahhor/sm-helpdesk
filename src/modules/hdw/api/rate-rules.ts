import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля автоматизации (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Вебхук таск-менеджера Smartup с одного адреса (веха M8): таск-менеджер один и шлёт событие на каждую смену статуса. */
  trackerWebhookPerIp: { limit: 600, windowSec: 60 },
} as const satisfies Record<string, RateRule>;
