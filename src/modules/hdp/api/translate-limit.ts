import 'server-only';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { HdpError } from '../error';

/**
 * Предел на "Перевести" (план HDP1, часть А, Б9): один запрос перевода проблемы или объявления на язык в минуту.
 * Повторное нажатие не ставит второй платный вызов модели, пока первый ещё в очереди.
 */
export async function translationLimit(kind: 'problem' | 'announcement', id: string, locale: string): Promise<void> {
  const limit = await consumeRateLimit(rateKey(`hdp-translate:${kind}`, `${id}:${locale}`), RATE_RULES.hdpTranslatePerTarget);
  if (!limit.allowed) throw new HdpError('rate_limited', { retryAfterSec: limit.retryAfterSec });
}
