// Доли AI на экранах сотрудника одной записью (HDA2, У12; решение 0568): уверенность модели, сходство кандидата с
// решением, доля принятых предложений разбора показываются в процентах, целым числом. Значение вне 0..1 прижимается к
// границе, не число даёт пустую строку.

import { formatPercent } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';

export function aiPercent(value: number, locale: string): string {
  if (!Number.isFinite(value)) return '';
  const share = Math.min(1, Math.max(0, value));
  return formatPercent(share, locale as Locale, 0);
}
