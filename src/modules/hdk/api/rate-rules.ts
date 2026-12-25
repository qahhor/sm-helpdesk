import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля базы знаний (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Выгрузка статьи или раздела базы знаний (K7, решение 0253): 30 в час на пользователя, каждая занимает очередь export. */
  kbExportPerUser: { limit: 30, windowSec: 3600 },
  /** "Помогло" или "Не помогло" на странице решения (план M5, задача 4): один голос в сутки на решение и пользователя. */
  kbFeedbackOnce: { limit: 1, windowSec: 86_400 },
  /** Те же кнопки: 30 нажатий в час на пользователя по всем решениям. */
  kbFeedbackPerUser: { limit: 30, windowSec: 3600 },
  /** Оценка статьи посетителем без входа, POST /api/kb/feedback (веха K3, задача В1): 20 в час с адреса. */
  kbFeedbackPerIp: { limit: 20, windowSec: 3600 },
  /** Комментарий клиента к статье (веха K3, задача В2; K-T9): 5 в час на пользователя. */
  kbCommentPerUser: { limit: 5, windowSec: 3600 },
  /** Подсказка решений на форме обращения: 30 запросов в минуту на пользователя (ТЗ 14.5; волна 7, T6, решение 0159). */
  kbSuggestPerUser: { limit: 30, windowSec: 60 },
  /** Та же подсказка: 600 в час на организацию, чтобы предел не обходился числом пользователей. */
  kbSuggestPerOrg: { limit: 600, windowSec: 3600 },
} as const satisfies Record<string, RateRule>;
