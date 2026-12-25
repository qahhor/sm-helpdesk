import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля известных проблем (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Машинный перевод проблемы или объявления на язык: один запрос в минуту (план HDP1, Б9): каждый вызов платный. */
  hdpTranslatePerTarget: { limit: 1, windowSec: 60 },
} as const satisfies Record<string, RateRule>;
