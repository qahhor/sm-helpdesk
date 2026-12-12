import { createTranslator } from 'next-intl';
import * as z from 'zod';
import type { Locale } from '@/i18n/locales';
import type { AccountPurpose } from './pref';
import en from '../../../messages/en.json';
import ru from '../../../messages/ru.json';
import uz from '../../../messages/uz.json';

// Модуль hdh: резюме разговора посетителя с чат-ботом для сотрудника (веха C4; CH-05, CH-44; план C4, решение 5).
// Пишет код, не модель: строки из messages/*.json (channels.site.summary) на языке обращения, как другие внутренние
// заметки системы. Текст посетителя вставляется без разметки; имя одной строкой, строки вопроса после первой с отступом.

const MESSAGES = { ru, uz, en } as const;

export type SummaryLine =
  | { kind: 'visitor'; name: string; phone: string }
  | { kind: 'page'; page: string }
  | { kind: 'widget'; name: string; purpose: AccountPurpose }
  | { kind: 'question'; text: string }
  | { kind: 'answered'; articles: string }
  | { kind: 'no_answer' }
  | { kind: 'options'; articles: string }
  | { kind: 'limited' }
  | { kind: 'rating'; helped: boolean }
  | { kind: 'reason' };

/**
 * Имя посетителя одной строкой: пробельные, управляющие и невидимые знаки (переводы строк, табуляция, U+2028,
 * знаки направления письма; соединители U+200C и U+200D остаются) схлопываются в один пробел. Иначе имя с
 * переводом строки дописывало бы в резюме для сотрудника строки, похожие на строки портала ("Причина передачи").
 */
export function cleanVisitorName(name: string): string {
  return name.replace(/(?:[\s\p{Cc}\p{Zl}\p{Zp}]|(?![\u200C\u200D])\p{Cf})+/gu, ' ').trim();
}

/** Имя посетителя на входе (POST /api/chat/visitor-session): очищается, затем от 1 до 100 знаков. */
export const visitorName = z
  .string()
  .max(1000)
  .transform(cleanVisitorName)
  .pipe(z.string().min(1).max(100));

/**
 * Многострочный текст посетителя в резюме: строки после первой идут с отступом в два пробела, пустые выпадают.
 * Иначе строка вопроса вида "Возможно: ..." или "Причина передачи: ..." выглядела бы как строка, собранная кодом.
 */
export function indentVisitorText(text: string): string {
  return text
    .split(/[\n\r\v\f\u0085\u2028\u2029]+/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n  ');
}

export function summaryText(locale: Locale, lines: SummaryLine[]): string {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.site.summary' });
  const out = [t('title')];
  for (const line of lines) {
    if (line.kind === 'visitor') out.push(t('visitor', { name: cleanVisitorName(line.name), phone: line.phone }));
    else if (line.kind === 'page') out.push(t('page', { page: line.page }));
    else if (line.kind === 'widget') out.push(t('widget', { name: line.name, purpose: t(`purpose.${line.purpose}`) }));
    else if (line.kind === 'question') out.push(t('question', { text: indentVisitorText(line.text) }));
    else if (line.kind === 'answered') out.push(t('answered', { articles: line.articles }));
    else if (line.kind === 'no_answer') out.push(t('noAnswer'));
    else if (line.kind === 'options') out.push(t('options', { articles: line.articles }));
    else if (line.kind === 'limited') out.push(t('limited'));
    else if (line.kind === 'rating') out.push(line.helped ? t('helped') : t('notHelped'));
    else out.push(t('reason'));
  }
  return out.join('\n');
}

/** Тема обращения посетителя без вопроса: "Чат на сайте: имя". */
export function visitorTitle(locale: Locale, name: string): string {
  return createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.site.summary' })('ticketTitle', { name });
}
