import 'server-only';
import type { RateRule } from '@/modules/hdc/pref';

// Пределы частоты модуля идей (ТЗ 14.5; решения 0014 и 0672).
export const RATE_RULES = {
  /** Создание идеи: 5 в сутки на пользователя (раздел 14.5). */
  ideaCreatePerUser: { limit: 5, windowSec: 86_400 },
  /** Голос и его отзыв: 60 в минуту на пользователя (раздел 14.5). */
  ideaVotePerUser: { limit: 60, windowSec: 60 },
  /** Комментарий к идее: 20 в час на пользователя (план M7, решение 20, сверх ТЗ). */
  ideaCommentPerUser: { limit: 20, windowSec: 3600 },
  /** Похожие идеи при наборе и поиск по доске: 30 в минуту на пользователя (решение 20, как подсказка в 14.5). */
  ideaSearchPerUser: { limit: 30, windowSec: 60 },
  /** Правка своей идеи и показа организации: 30 в час на пользователя (решение 20). */
  ideaEditPerUser: { limit: 30, windowSec: 3600 },
  /** Подписка и отписка: 60 в час на пользователя (решение 20). */
  ideaFollowPerUser: { limit: 60, windowSec: 3600 },
} as const satisfies Record<string, RateRule>;
