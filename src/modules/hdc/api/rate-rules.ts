import 'server-only';
import type { RateRule } from '../pref';

// Пределы частоты модуля ядра (ТЗ 14.5; решения 0014 и 0672). Пределы загрузки файлов общие для обращений, идей и статей.
export const RATE_RULES = {
  /** Отчёты о нарушениях CSP с одного адреса (проверка main, S9): страница присылает несколько за раз. */
  cspReportPerIp: { limit: 60, windowSec: 600 },
  /** Выгрузка журнала аудита: 10 в час на администратора (аудит удобства 06.12.2026, А6). */
  auditExportPerUser: { limit: 10, windowSec: 3600 },
  /** Ссылки на загрузку файла: 30 в час на пользователя (план M2, задача 5). */
  uploadPresignPerUser: { limit: 30, windowSec: 3600 },
  /** Завершение загрузки: вдвое больше ссылок, браузер может повторить (вторая проверка M2). */
  uploadCompletePerUser: { limit: 60, windowSec: 3600 },
} as const satisfies Record<string, RateRule>;
